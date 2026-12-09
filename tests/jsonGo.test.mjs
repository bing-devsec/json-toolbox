import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { build } from 'esbuild';

import { goConversionCases } from './fixtures/jsonGoCases.mjs';
import { goQualityGoals } from './fixtures/jsonGoQuality.mjs';

const bundled = await build({
    stdin: { contents: `
        export * from './src/components/utils/convert/jsonConvert';
        export { parseJsonInput } from './src/components/utils/jsonEngine/service';
        export { prepareHighPrecisionConversion } from './src/components/utils/jsonEngine/numberLiteral';
    `, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'esm', write: false,
});
const api = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const options = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: true };
const convert = (input) => api.convertToGo(api.parseJsonInput(input, options).data);
const outputFor = (id) => convert(goConversionCases.find((sample) => sample.id === id).input);

test('a repeated tagged branch and interchangeable terminal children share a recursive type', () => {
    const leaf = (n) => ({ tag: 'constant', n });
    const branch = (first, second) => ({ tag: 'pair', first, second });
    for (const input of [branch(branch(leaf(1), leaf(2)), leaf(0)), branch(leaf(0), branch(leaf(1), leaf(2)))]) {
        const output = convert(JSON.stringify(input));
        assert.equal((output.match(/struct \{/g) || []).length, 1);
        for (const [name, key] of [['First','first'], ['Second','second']]) {
            assert.ok(output.includes(`${name} *Root \`json:"${key},omitempty"\``));
        }
        assert.match(output, /N \*int `json:"n,omitempty"`/);
    }
});

test('different role tags or an unrelated sibling do not establish interchangeable terminal children', () => {
    const member = (n) => ({ role: 'member', n });
    const owner = (n) => ({ role: 'owner', n });
    const nested = { role: 'group', nested: member(1), contact: owner(2) };
    const output = convert(JSON.stringify({ role: 'group', nested, contact: owner(3) }));
    assert.doesNotMatch(output, /Contact \*Root/);
    const fixed = convert(JSON.stringify({ primary: member(1), backup: member(2) }));
    assert.doesNotMatch(fixed, /Primary \*Root|Backup \*Root/);
});

test('Go receives number literals without treating precision sentinels as strings', () => {
    assert.match(outputFor('29'), /ID int64/);
    assert.match(outputFor('30'), /ID uint64/);
    for (const id of ['31', '32', '33']) assert.match(outputFor(id), /Value float64/);
    assert.match(outputFor('34'), /import "encoding\/json"/);
    assert.match(outputFor('34'), /Value json\.Number/);
    assert.match(outputFor('56'), /type Root = json\.Number/);
    assert.match(outputFor('52'), /\[\]json\.RawMessage/);
    for (const literal of ['1000000000000000100', '-1000000000000000100', '1.0000000000000001e18']) {
        assert.match(convert(`[${literal},0.5]`), /\[\]json\.Number/);
        assert.match(convert(`[${literal},"x"]`), /\[\]json\.RawMessage/);
    }
    assert.match(convert('[1000000000000000128,0.5]'), /\[\]json\.Number/);
    assert.match(convert('[9007199254740992,0.5]'), /\[\]float64/);
    assert.equal(convert('-0'), 'type Root float64');
    assert.equal(convert('[-0,1]'), 'type Root []float64');
    assert.match(convert('[-0,9007199254740993]'), /type Root \[\]json\.Number/);
});

test('deep arrays and dictionaries convert through the normal parser without consuming the JS call stack', () => {
    const levels = 3000;
    const arrays = '['.repeat(levels) + '1' + ']'.repeat(levels);
    assert.equal(convert(arrays), 'type Root ' + '[]'.repeat(levels) + 'int');
    const nested = '{"0":['.repeat(levels / 2) + '"value"' + ']}'.repeat(levels / 2);
    assert.equal(convert(nested), 'type Root ' + 'map[string][]'.repeat(levels / 2) + 'string');
    assert.throws(() => convert('{"x":]'), SyntaxError);
});

test('recursive trees share one definition and directly recursive objects use pointers', () => {
    const tree = outputFor('03');
    assert.equal((tree.match(/struct \{/g) || []).length, 1);
    assert.match(tree, /Children \[\]Root/);
    assert.match(outputFor('26'), /Node \*Node/);
    assert.equal((outputFor('62').match(/struct \{/g) || []).length, 1);
});

test('optional and nullable fields preserve present zero values and explicit null', () => {
    assert.match(outputFor('05'), /Name \*string `json:"name,omitempty"`/);
    assert.match(outputFor('08'), /Name \*string `json:"name"`/);
    assert.match(outputFor('07'), /Values \[\]\*int/);
    assert.match(outputFor('47'), /Value json\.RawMessage `json:"value,omitempty"`/);
    assert.match(outputFor('48'), /Enabled \*bool `json:"enabled,omitempty"`/);
    assert.match(outputFor('48'), /Values \*\[\]any `json:"values,omitempty"`/);
});

test('schema names are scoped to their position and dictionary evidence is conservative', () => {
    const branches = outputFor('61');
    assert.match(branches, /Zip int/);
    assert.match(branches, /Zip string/);
    assert.doesNotMatch(branches, /Zip any/);
    assert.match(branches, /type Root struct/);
    assert.match(outputFor('14'), /type Root map\[string\]/);
    assert.match(outputFor('66'), /type Root map\[string\]/);
    for (const id of ['28', '63']) {
        const output = outputFor(id);
        for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'ID', 'Name']) assert.match(output, new RegExp(`    ${name} \\*`));
    }
});

test('special record keys preserve ordinary field types and legitimate user strings', () => {
    for (const id of ['21', '22', '23', '24', '44', '45', '46', '53', '69', '73']) {
        const output = outputFor(id);
        assert.match(output, /type Root struct/, id);
        assert.match(output, /\bID int(?:64)? /, id);
    }
    for (const key of ['🎉', 'k,v', 'a"b', 'q\\r', 'a\nb']) {
        const output = convert(JSON.stringify({ id: 1, [key]: 'value' }));
        assert.match(output, /\bstring `json:"-"`/, key);
    }
    assert.match(outputFor('69'), /\bint `json:"-"`/);
    assert.match(outputFor('70'), /type Root struct/);
    const collisions = outputFor('60');
    assert.match(collisions, /UserID3 int/);
    assert.match(collisions, /UserID2 int/);
    assert.match(outputFor('58'), /__HPN_START_7f3a9c__123__HPN_END_7f3a9c__/);
    assert.match(outputFor('59'), /Payload string/);
});

test('empty keys preserve named record fields and dictionary inference', () => {
    assert.match(outputFor('43'), /type Root struct/);
    const mixed = outputFor('72');
    assert.match(mixed, /Big int64 /);
    assert.match(mixed, /Sci float64 /);
    assert.match(mixed, /Items \[\]Items /);
    assert.match(mixed, /ArrWithNull \[\]\*ArrWithNull /);
    for (const input of ['{"":1}', '{"0":2,"":1,"1":3}', '{"🎉":1,"🎈":2}', '{"0":2,"🎉":1,"1":3}']) {
        assert.match(convert(input), /^type Root map\[string\]int$/);
    }
    assert.match(convert('{"":1,"id":2,"a,b":3}'), /type Root struct/);
    assert.match(convert('{"doc,value":1,"a,b":true}'), /type Root struct/);
});

test('other converters retain their existing number and encoding path', async () => {
    const parsed = api.parseJsonInput('{"id":9223372036854775807,"text":"\\u4e2d\\u6587","enabled":true}', options).data;
    const prepared = api.prepareHighPrecisionConversion(parsed);
    const unwrapped = prepared.data;
    assert.match(prepared.restoreOutput(await api.convertToYAML(unwrapped)), /id: 9223372036854775807/);
    assert.match(prepared.restoreOutput(await api.convertToTOML(unwrapped)), /id = 9223372036854775807/);
    assert.match(prepared.restoreOutput(await api.convertToXML(unwrapped)), /<text>中文<\/text>/);
    assert.match(api.convertToTypeScript({ id: 1, name: 'Alice', enabled: true }), /id: number/);
    assert.deepEqual(JSON.parse(api.cookieToJSON('session=test; theme=dark')), { session: 'test', theme: 'dark' });
});

test(`generated Go compiles, passes vet, and preserves all ${goConversionCases.length} JSON samples`, { timeout: 180000 }, async (t) => {
    const version = spawnSync('go', ['version'], { encoding: 'utf8' });
    if (version.error?.code === 'ENOENT') {
        if (process.env.npm_lifecycle_event === 'score:go') assert.fail('Go is required to measure model quality.');
        t.skip('Go toolchain is unavailable; run this integration check where Go is installed.');
        return;
    }
    assert.equal(version.status, 0, version.stderr);
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'json-go-regression-'));
    t.after(() => rm(temporary, { recursive: true, force: true }));
    const validator = await readFile(new URL('./fixtures/jsonGoValidator.go.txt', import.meta.url), 'utf8');
    const env = { ...process.env, GOCACHE: path.join(os.tmpdir(), 'json-go-audit-cache'), GOPATH: path.join(os.tmpdir(), 'json-go-audit-path'), GO111MODULE: 'off', GOTOOLCHAIN: 'local' };
    const run = (command, args, cwd) => new Promise((resolve, reject) => {
        const process = spawn(command, args, { cwd, env });
        let stdout = '', stderr = '';
        const timer = setTimeout(() => { process.kill('SIGKILL'); reject(new Error(`Timed out: ${command}`)); }, 30000);
        process.stdout.on('data', (data) => stdout += data);
        process.stderr.on('data', (data) => stderr += data);
        process.on('error', (error) => { clearTimeout(timer); reject(error); });
        process.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    });
    const scores = new Map();
    let next = 0;
    const worker = async () => {
        while (next < goConversionCases.length) {
            const sample = goConversionCases[next++];
            const goals = goQualityGoals(sample.id);
            assert.ok(goals?.length, `Missing quality criteria for case ${sample.id}`);
            const reference = sample.standard ?? sample.input;
            const probes = goals.map(({ label, checks, variant, variantText }) => {
                assert.ok(label && checks?.length, `Missing type check for ${sample.id}: ${label}`);
                const input = typeof variant === 'function' ? variant(JSON.parse(reference)) : variant;
                return {
                    checks: checks.map(([path, expected]) => ({
                        path, ...(typeof expected === 'string' ? { kind: expected } : expected),
                    })),
                    variant: variantText ?? JSON.stringify(input),
                };
            });
            const dir = path.join(temporary, sample.id);
            await mkdir(dir);
            await Promise.all([
                writeFile(path.join(dir, 'input.json'), reference),
                writeFile(path.join(dir, 'quality.json'), JSON.stringify(probes)),
                writeFile(path.join(dir, 'generated.go'), `package main\n\n${convert(sample.input)}\n`),
                writeFile(path.join(dir, 'validator.go'), validator),
            ]);
            const message = `${sample.id}: ${sample.name}`;
            const compilation = await run('go', ['build', '-o', 'validate', 'generated.go', 'validator.go'], dir);
            assert.equal(compilation.code, 0, `${message}\n${compilation.stderr}`);
            const vet = await run('go', ['vet', 'generated.go'], dir);
            assert.equal(vet.code, 0, `${message}\n${vet.stderr}`);
            const execution = await run(path.join(dir, 'validate'), [], dir);
            assert.equal(execution.code, 0, `${message}\n${execution.stderr}`);
            const validation = JSON.parse(execution.stdout);
            assert.deepEqual(validation.roundTripDifferences, [], `${message}\n${JSON.stringify(validation.roundTripDifferences)}`);
            assert.equal(validation.qualityIssues.length, goals.length);
            const missed = goals.flatMap(({ label }, i) => validation.qualityIssues[i].length
                ? [`${label} (${validation.qualityIssues[i].join(', ')})`] : []);
            scores.set(sample.id, { fraction: (goals.length - missed.length) / goals.length, missed });
        }
    };
    await Promise.all([worker(), worker(), worker()]);
    assert.equal(scores.size, goConversionCases.length);
    const total = [...scores.values()].reduce((sum, score) => sum + score.fraction, 0);
    t.diagnostic(`Go 模型质量 v1 · ${scores.size} 个用例等权平均 ${(100 * total / scores.size).toFixed(2)}/100`);
    for (const { id, name } of goConversionCases) {
        const { fraction, missed } = scores.get(id);
        if (missed.length || process.env.npm_lifecycle_event === 'score:go') {
            t.diagnostic(`${id} ${name} · ${(100 * fraction).toFixed(2)}/100${missed.length ? ' · ' + missed.join(' / ') : ''}`);
        }
    }
    await t.test('Go reads the exact integer from both numeric and heterogeneous arrays', async () => {
        const input = '{"numbers":[1000000000000000100,0.5],"mixed":[1000000000000000100,"x"]}';
        const generated = `package main\n${convert(input)}
func main() {
    var root Root
    if err := json.Unmarshal([]byte(${JSON.stringify(input)}), &root); err != nil { panic(err) }
    n, err := root.Numbers[0].Int64()
    if err != nil || n != 1000000000000000100 { panic("numeric array lost precision") }
    if err := json.Unmarshal(root.Mixed[0], &n); err != nil || n != 1000000000000000100 { panic("mixed array lost precision") }
}`;
        await writeFile(path.join(temporary, 'precision.go'), generated);
        const execution = await run('go', ['run', 'precision.go'], temporary);
        assert.equal(execution.code, 0, execution.stderr);
    });
    await t.test('Go reads and edits records with empty keys and conflicting field names', async () => {
        const input = '{"rows":[{"":9007199254740993,"id":1,"emptyKey":"named","marshalJSON":true,"unmarshalJSON":7},{"id":2,"":null},{"id":3},{"":false},{}]}';
        const generated = `package main
import "fmt"
${convert(input)}
func main() {
    var root Root
    if err := json.Unmarshal([]byte(${JSON.stringify(input)}), &root); err != nil { panic(err) }
    rows := root.Rows
    if rows[0].EmptyKey == nil || *rows[0].EmptyKey != "named" { panic("named field was lost") }
    if string(rows[0].EmptyKey2) != "9007199254740993" { panic("empty key lost precision") }
    if string(rows[1].EmptyKey2) != "null" || rows[2].EmptyKey2 != nil { panic("null and absent keys merged") }
    *rows[0].ID = 17
    rows[0].EmptyKey2 = json.RawMessage("9007199254740995")
    output, err := json.Marshal(root)
    if err != nil { panic(err) }
    fmt.Print(string(output))
}`;
        await writeFile(path.join(temporary, 'emptykey.go'), generated);
        const execution = await run('go', ['run', 'emptykey.go'], temporary);
        assert.equal(execution.code, 0, execution.stderr);
        const parseExact = (text) => JSON.parse(text, (key, value, context) =>
            key === '' && typeof value === 'number' ? BigInt(context.source) : value);
        const expected = parseExact(input);
        expected.rows[0].id = 17;
        expected.rows[0][''] = 9007199254740995n;
        assert.deepEqual(parseExact(execution.stdout), expected);
    });
    await t.test('Go can edit typed values under special keys in a nested record array', async () => {
        const original = { rows: [
            {
                ID: 10, id: 20, 'doc,value': { enabled: true }, '🎉': false, '-': 'dash',
                'a,b': 1, 'a_b': 2, 'a"b': 3, 'a\\b': 4, 'a\nb': 5, 'a\x00b': 6,
                'a`b': 7, 'maybe,value': null, 'array,field': [], 'marshalJSON': 'named',
                'bom\uFEFFkey': 'bom', 'line\u2028break': 'separator', '\u{E0001}': 'format character',
            },
            { ID: 30, id: 40, 'doc,value': { enabled: false }, '🎉': true, 'maybe,value': 0 },
            { ID: 50, id: 60, 'doc,value': { enabled: true } },
        ] };
        const input = JSON.stringify(original);
        const generated = `package main
import (
    "fmt"
    "os"
)
${convert(input)}
func main() {
    var root Root
    if err := json.Unmarshal([]byte(os.Args[1]), &root); err != nil { panic(err) }
    root.Rows[0].DocValue.Enabled = false
    output, err := json.Marshal(root)
    if err != nil { panic(err) }
    fmt.Print(string(output))
}`;
        await writeFile(path.join(temporary, 'specialkeys.go'), generated);
        const execution = await run('go', ['run', 'specialkeys.go', input], temporary);
        assert.equal(execution.code, 0, execution.stderr);
        original.rows[0]['doc,value'].enabled = false;
        assert.deepEqual(JSON.parse(execution.stdout), original);
    });
});

test('ancestor inference keeps concrete kinds regardless of nullable sample order', () => {
    const parent = { x: 1, kids: [{ x: 'inner', kids: [] }] };
    const nullableParent = { x: null, kids: [] };
    for (const samples of [[parent, nullableParent], [nullableParent, parent]]) {
        const result = convert(JSON.stringify(samples));
        assert.match(result, /type Item struct \{\n    X \*int `json:"x"`\n    Kids \[\]Kids/);
        assert.match(result, /type Kids struct \{\n    X string/);
    }
});

test('one recursive-looking child does not pollute its parent with unrelated sibling fields', () => {
    const result = convert('{"kids":[{"kids":[]},{"status":true}]}');
    const parent = result.match(/type Root struct \{([^}]*)\}/)?.[1];
    assert.ok(parent);
    assert.match(parent, /Kids \[\]Kids/);
    assert.doesNotMatch(parent, /Status|omitempty/);
    assert.match(result, /Status \*bool `json:"status,omitempty"`/);
});

test('small keyed trees infer a recursive dictionary only with matching node identities and shapes', () => {
    const node = (code, parts = {}) => ({ code, parts });
    const fixed = (tree) => assert.doesNotMatch(convert(JSON.stringify(tree)), /map\[string\]/);
    const keyed = node('root', { one: node('one'), two: node('two') });
    assert.match(convert(JSON.stringify(keyed)), /Parts map\[string\]Root `json:"parts"`/);
    fixed(node('root', { only: node('only') }));
    fixed(node('root', { source: node('one'), target: node('two') }));
    fixed(node('root', { one: node('one'), two: { code: 'two', enabled: true } }));
    fixed({ parts: { source: node('source'), target: node('target') } });
});
