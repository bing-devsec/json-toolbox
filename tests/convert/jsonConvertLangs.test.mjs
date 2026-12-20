import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { goConversionCases } from '../fixtures/jsonGoCases.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const bundled = await build({
    stdin: {
        contents: `
            export * from './src/utils/convert/jsonConvert';
            export { parseJsonInput } from './src/utils/jsonEngine/service';
        `,
        resolveDir: repoRoot,
        loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
});

const api = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const parseOptions = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: true };

const convert = (lang, input) => {
    const raw = typeof input === 'string' ? input : JSON.stringify(input);
    const parsed = api.parseJsonInput(raw, parseOptions).data;
    if (lang === 'java') return api.convertToJava(parsed);
    if (lang === 'python') return api.convertToPython(parsed);
    if (lang === 'cpp') return api.convertToCpp(parsed);
    throw new Error(`Unknown lang: ${lang}`);
};

const caseInput = (id) => goConversionCases.find((sample) => sample.id === id).input;

const runProcess = (command, args, cwd, timeoutMs = 30000) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`Timed out: ${command} ${args.join(' ')}`));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
});

test('Java converter handles primitives, nested static classes, precision numbers, collections, and annotations', () => {
    const basic = convert('java', caseInput('01'));
    assert.match(basic, /public class Root \{/);
    assert.match(basic, /private int id;/);
    assert.match(basic, /private String name;/);
    assert.match(basic, /private boolean enabled;/);
    assert.match(basic, /private double price;/);
    assert.match(basic, /private Profile profile;/);
    assert.match(basic, /public static class Profile \{/);
    assert.doesNotMatch(basic, /JsonProperty/);

    const initialisms = convert('java', caseInput('02'));
    assert.match(initialisms, /import com\.fasterxml\.jackson\.annotation\.JsonProperty;/);
    assert.match(initialisms, /@JsonProperty\("user_id"\)\s+private int userId;/);
    assert.match(initialisms, /@JsonProperty\("apiURL"\)\s+private String apiUrl;/);
    assert.match(initialisms, /@JsonProperty\("HTTP_status"\)\s+private int httpStatus;/);

    const i64 = convert('java', caseInput('29'));
    assert.match(i64, /private long id;/);

    const u64 = convert('java', caseInput('30'));
    assert.match(u64, /import java\.math\.BigInteger;/);
    assert.match(u64, /private BigInteger id;/);

    const dec = convert('java', caseInput('34'));
    assert.match(dec, /import java\.math\.BigDecimal;/);
    assert.match(dec, /private BigDecimal value;/);

    const opt = convert('java', caseInput('05'));
    assert.match(opt, /private String name;/);
    assert.match(opt, /private Boolean enabled;/);

    const nullableArray = convert('java', caseInput('07'));
    assert.match(nullableArray, /import java\.util\.List;/);
    assert.match(nullableArray, /private List<Integer> values;/);

    const dict = convert('java', caseInput('14'));
    assert.match(dict, /import java\.util\.Map;/);
    assert.match(dict, /\/\/ Root JSON type: Map<String, RootValue>/);
    assert.match(dict, /public class RootValue \{/);

    const rootStr = convert('java', '"hello"');
    assert.equal(rootStr, '// Root JSON type: String');

    const keywords = convert('java', { class: 'Admin', default: 1, getClass: true });
    assert.match(keywords, /@JsonProperty\("class"\)\s+private String classValue;/);
    assert.match(keywords, /public String getClassValue\(\)/);
    assert.doesNotMatch(keywords, /getClass\(\)/);
    assert.match(keywords, /@JsonProperty\("default"\)\s+private int defaultValue;/);
});

test('Python converter enforces required-before-optional dataclass fields, PEP 604/585 types, and imports on demand', () => {
    const basic = convert('python', caseInput('01'));
    assert.match(basic, /^from __future__ import annotations\n\nfrom dataclasses import dataclass\n/);
    assert.doesNotMatch(basic, /typing|Decimal|field/);
    assert.match(basic, /class Profile:\n    age: int\n    city: str/);
    assert.match(basic, /class Root:\n    id: int\n    name: str\n    enabled: bool\n    price: float\n    profile: Profile/);

    const opt = convert('python', [{ id: 1, opt: 'a', class: 'k1' }, { req: true, id: 2, class: 'k2' }]);
    const reqIdx = opt.indexOf('id: int');
    const classIdx = opt.indexOf('class_: str = field(metadata={"json_key": "class"})');
    const optIdx = opt.indexOf('opt: str | None = None');
    assert.ok(reqIdx >= 0 && classIdx > reqIdx && optIdx > classIdx, 'required fields must precede optional fields');

    const mixedOpt = convert('python', [{ a: 1, firstName: 'x' }, { firstName: 'y' }]);
    assert.match(mixedOpt, /first_name: str = field\(metadata=\{"json_key": "firstName"\}\)/);
    assert.match(mixedOpt, /a: int \| None = None/);
    assert.ok(mixedOpt.indexOf('first_name') < mixedOpt.indexOf('a: int'));

    const dec = convert('python', caseInput('34'));
    assert.match(dec, /from decimal import Decimal/);
    assert.match(dec, /value: Decimal/);

    const any = convert('python', caseInput('06'));
    assert.match(any, /from typing import Any/);
    assert.match(any, /values: list\[Any\]/);

    const rootStr = convert('python', '"hello"');
    assert.doesNotMatch(rootStr, /dataclass/);
    assert.match(rootStr, /Root = str/);
});

test('C++ converter generates clean C++17 STL structs, cycle-safe unique_ptr, and exact numeric fallbacks', () => {
    const basic = convert('cpp', caseInput('01'));
    assert.match(basic, /#include <cstdint>/);
    assert.match(basic, /#include <string>/);
    assert.doesNotMatch(basic, /<vector>|<optional>|<unordered_map>|<memory>|<any>/);
    assert.match(basic, /int32_t id\{\};/);
    assert.match(basic, /double price\{\};/);
    assert.match(basic, /bool enabled\{\};/);

    const u64 = convert('cpp', caseInput('30'));
    assert.match(u64, /uint64_t id\{\};/);

    const bigAndDec = convert('cpp', '{"big":184467440737095516150000,"dec":0.1234567890123456789}');
    assert.match(bigAndDec, /std::string big; \/\/ exact numeric literal/);
    assert.match(bigAndDec, /std::string dec; \/\/ exact numeric literal/);
    assert.doesNotMatch(bigAndDec, /<cstdint>/);

    const directCycle = convert('cpp', caseInput('26'));
    assert.match(directCycle, /#include <memory>/);
    assert.match(directCycle, /std::unique_ptr<Node> node;/);

    const mutual = convert('cpp', caseInput('71'));
    assert.match(mutual, /struct Ping;/);
    assert.match(mutual, /std::unique_ptr<Ping>\s+ping;/);
    assert.doesNotMatch(mutual, /__/);

    const rootArr = convert('cpp', '[1, 2, 3]');
    assert.match(rootArr, /using Root = std::vector<int32_t>;/);

    const commentSafety = convert('cpp', { 'line\nbreak': 'a', 'quote"key': 'b' });
    for (const line of commentSafety.split('\n')) {
        if (line.includes('//')) {
            assert.ok(!line.endsWith('\\'), `C++ comment line must not end with backslash: ${line}`);
        }
    }
});

test('All three converters preserve scoped branch types and handle 3,000-level nesting without stack overflow', () => {
    for (const lang of ['java', 'python', 'cpp']) {
        const branches = convert(lang, caseInput('61'));
        assert.match(branches, /Address/);
        assert.match(branches, /Address2/);
    }

    const levels = 3000;
    const arrays = '['.repeat(levels) + '1' + ']'.repeat(levels);
    const nestedMapArr = '{"0":['.repeat(levels / 2) + '"value"' + ']}'.repeat(levels / 2);

    assert.match(convert('java', arrays), /\/\/ Root JSON type: (?:List<){3000}Integer>{3000}/);
    assert.match(convert('python', arrays), /Root = (?:list\[){3000}int\]{3000}/);
    assert.match(convert('cpp', arrays), /using Root = (?:std::vector<){3000}int32_t>{3000};/);

    assert.match(convert('java', nestedMapArr), /Map<String, List<.*String>{1500}/);
    assert.match(convert('python', nestedMapArr), /dict\[str, list\[.*str\]{1500}/);
    assert.match(convert('cpp', nestedMapArr), /std::unordered_map<std::string, std::vector<.*std::string>{1500}/);
});

test(`Generated Python modules load and execute cleanly across all ${goConversionCases.length} JSON samples`, { timeout: 60000 }, async (t) => {
    const version = spawnSync('python3', ['--version'], { encoding: 'utf8' });
    if (version.error?.code === 'ENOENT' || version.status !== 0) {
        t.skip('python3 is unavailable');
        return;
    }

    const temporary = await mkdtemp(path.join(os.tmpdir(), 'json-python-regression-'));
    t.after(() => rm(temporary, { recursive: true, force: true }));

    const runnerLines = [
        'import dataclasses, json, sys',
        'failures = []',
    ];

    for (const sample of goConversionCases) {
        const code = convert('python', sample.input);
        const filename = `case_${sample.id}.py`;
        await writeFile(path.join(temporary, filename), code);
        runnerLines.push(
            `try:`,
            `    ns = {}`,
            `    with open(${JSON.stringify(path.join(temporary, filename))}, "r", encoding="utf-8") as fh:`,
            `        src = fh.read()`,
            `    exec(compile(src, ${JSON.stringify(filename)}, "exec"), ns)`,
            `    assert "Root" in ns, "Missing Root symbol"`,
            `    for val in ns.values():`,
            `        if isinstance(val, type) and dataclasses.is_dataclass(val):`,
            `            _ = dataclasses.fields(val)`,
            `except Exception as exc:`,
            `    failures.append(f"${sample.id}: {type(exc).__name__}: {exc}")`,
        );
    }

    runnerLines.push(
        'if failures:',
        '    print("\\n".join(failures), file=sys.stderr)',
        '    sys.exit(1)',
    );

    const runnerPath = path.join(temporary, 'verify_all.py');
    await writeFile(runnerPath, runnerLines.join('\n'));
    const result = await runProcess('python3', [runnerPath], temporary);
    assert.equal(result.code, 0, result.stderr || result.stdout);
});

test(`Generated C++17 code compiles cleanly under clang++ -Wall -Wextra -Werror across all ${goConversionCases.length} JSON samples`, { timeout: 120000 }, async (t) => {
    const version = spawnSync('clang++', ['--version'], { encoding: 'utf8' });
    if (version.error?.code === 'ENOENT' || version.status !== 0) {
        t.skip('clang++ is unavailable');
        return;
    }

    const temporary = await mkdtemp(path.join(os.tmpdir(), 'json-cpp-regression-'));
    t.after(() => rm(temporary, { recursive: true, force: true }));

    // Batch non-duplicate system headers once and compile each generated module inside its own file in parallel
    let next = 0;
    const worker = async () => {
        while (next < goConversionCases.length) {
            const sample = goConversionCases[next++];
            const code = convert('cpp', sample.input);
            const file = path.join(temporary, `case_${sample.id}.cpp`);
            await writeFile(file, `${code}\n`);
            const res = await runProcess(
                'clang++',
                ['-std=c++17', '-fsyntax-only', '-Wall', '-Wextra', '-Werror', file],
                temporary,
            );
            assert.equal(res.code, 0, `Case ${sample.id} (${sample.name}) failed C++ compile:\n${res.stderr}\n---\n${code}`);
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);

    // Also compile and instantiate + destroy Root for complex recursive cases (tree, mutual recursion, direct cycle, keyed tree)
    for (const id of ['03', '26', '62', '71', '72']) {
        const code = convert('cpp', caseInput(id));
        const exe = path.join(temporary, `run_${id}`);
        const src = path.join(temporary, `run_${id}.cpp`);
        await writeFile(src, `${code}\nint main() {\n    Root root{};\n    (void)root;\n    return 0;\n}\n`);
        const compile = await runProcess(
            'clang++',
            ['-std=c++17', '-Wall', '-Wextra', '-Werror', src, '-o', exe],
            temporary,
        );
        assert.equal(compile.code, 0, `Instantiation failed for case ${id}:\n${compile.stderr}`);
        const exec = await runProcess(exe, [], temporary);
        assert.equal(exec.code, 0, exec.stderr);
    }
});

test('Java compilation succeeds when a JDK runtime is available', { timeout: 120000 }, async (t) => {
    const version = spawnSync('javac', ['-version'], { encoding: 'utf8' });
    if (version.error?.code === 'ENOENT' || version.status !== 0) {
        t.skip('Working JDK javac runtime is unavailable on this host');
        return;
    }

    const temporary = await mkdtemp(path.join(os.tmpdir(), 'json-java-regression-'));
    t.after(() => rm(temporary, { recursive: true, force: true }));

    for (const id of ['01', '03', '09', '14', '29', '30', '34', '71']) {
        const code = convert('java', caseInput(id))
            .replace(/^import com\.fasterxml\.jackson\.annotation\.JsonProperty;\n/m, '')
            .replace(/@JsonProperty\([^)]*\)\n\s*/g, '');
        const match = /public class (\w+)/.exec(code);
        if (!match) continue;
        const javaFile = path.join(temporary, `${match[1]}.java`);
        await writeFile(javaFile, code);
        const res = await runProcess('javac', [javaFile], temporary);
        assert.equal(res.code, 0, `Java compile failed for case ${id}:\n${res.stderr}`);
    }
});

test('Workbench UI, i18n, locale types, download metadata, and lazy Monaco contributions wire Java, Python, and C++', async () => {
    const [toolbar, actionsMain, actionsConvert, actionsExport, editorsMain, editorsLifecycle, registry, transition, i18nZh, i18nEn] = await Promise.all([
        readFile(new URL('../../src/components/workbench/JsonToolToolbar.vue', import.meta.url), 'utf8'),
        readFile(new URL('../../src/components/workbench/useWorkbenchActions.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/components/workbench/useWorkbenchConvertActions.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/components/workbench/useWorkbenchMaskingAndExport.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/components/workbench/editor/useWorkbenchEditors.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/components/workbench/editor/useNormalEditorsLifecycle.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/components/workbench/folding/useMonacoLanguageRegistry.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/utils/jsonToolLocaleTransition.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/utils/i18n/workbenchZh.ts', import.meta.url), 'utf8'),
        readFile(new URL('../../src/utils/i18n/workbenchEn.ts', import.meta.url), 'utf8'),
    ]);
    const actions = `${actionsMain}\n${actionsConvert}\n${actionsExport}`;
    const editors = `${editorsMain}\n${editorsLifecycle}`;
    const i18n = `${i18nZh}\n${i18nEn}`;

    for (const lang of ['java', 'python', 'cpp']) {
        assert.ok(toolbar.includes(`command="${lang}"`), `Missing dropdown command ${lang}`);
        assert.ok(registry.includes(`${lang}: () => import('monaco-editor/esm/vs/basic-languages/${lang}/${lang}.contribution')`), `Missing Monaco loader ${lang}`);
        assert.ok(editors.includes(`case '${lang}':`), `Missing editor language case ${lang}`);
        assert.ok(transition.includes(`'${lang}'`), `Missing JsonToolOutputType member ${lang}`);
        assert.ok(actions.includes(`case '${lang}':`), `Missing action switch case ${lang}`);
    }

    assert.match(actions, /java:\s*'\.java'/);
    assert.match(actions, /python:\s*'\.py'/);
    assert.match(actions, /cpp:\s*'\.hpp'/);
    assert.match(i18n, /convertJava:\s*'JSON 转 Java'/);
    assert.match(i18n, /convertPython:\s*'JSON 转 Python'/);
    assert.match(i18n, /convertCpp:\s*'JSON 转 C\+\+'/);
    assert.match(i18n, /convertJava:\s*'JSON → Java'/);
    assert.match(i18n, /convertPython:\s*'JSON → Python'/);
    assert.match(i18n, /convertCpp:\s*'JSON → C\+\+'/);
});
