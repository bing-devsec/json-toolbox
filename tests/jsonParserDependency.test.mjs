import assert from 'node:assert/strict';
import test from 'node:test';

import { build } from 'esbuild';
import JSON5Browser from 'json5/dist/index.mjs';
import parseJSON5 from 'json5/lib/parse.js';

const corpus = [
    '{}', '[]', 'null', 'true', 'false', '-0', '+0', '+Infinity', '-Infinity', 'NaN',
    '0xFF', '.25', '1.', '1e+30', '9007199254740993',
    '{name: \'JSON5\', trailing: [1, 2,], /* comment */ missing: null}',
    '{"__proto__": {"safe": true}, constructor: 3, prototype: 4}',
    '{重复: 1, 重复: 2, $value: "\\x41\\v\\0", \\u0061: "a"}',
    '"first\\\nsecond"', '"\\uD800"', '"\\uDC00"', '"\\uD83D\\uDE00"',
    '{a: 1, a: 2}', '// comment\n{a: 1}', '\uFEFF{a: 1}\u2029',
    '', 'undefined', '{', '{a:', '{a: 1 b: 2}', '[1,,2]', '"\\xGG"',
    '"line\nfeed"', '{"a": 01}', '/* unfinished', '{} trailing',
];

function outcome(parse, source) {
    try { return { value: parse(source) }; }
    catch (error) {
        return { error: { name: error.name, message: error.message, line: error.lineNumber, column: error.columnNumber } };
    }
}

test('parse-only entry retains the previous browser parser values and syntax error metadata', () => {
    for (const source of corpus) assert.deepEqual(outcome(parseJSON5, source), outcome(JSON5Browser.parse, source), source);
    // Exercise BMP and supplementary identifier characters against the old browser entry.
    for (let point = 128; point <= 0x10ffff; point += 997) {
        const key = String.fromCodePoint(point);
        const source = `{${key}: 1, a${key}: 2}`;
        assert.deepEqual(outcome(parseJSON5, source), outcome(JSON5Browser.parse, source), `U+${point.toString(16)}`);
    }
});

test('parse-only entry retains reviver order, holder binding, deletion and root replacement', () => {
    const run = parse => {
        const calls = [];
        const value = parse('{a: [1, 2,], nested: {keep: true, remove: null}}', function (key, value) {
            calls.push([key, Array.isArray(this), Object.hasOwn(this, key), typeof value]);
            if (key === 'remove') return undefined;
            if (key === '0') return 3;
            if (key === '') return { wrapped: value };
            return value;
        });
        return { value, calls };
    };
    assert.deepEqual(run(parseJSON5), run(JSON5Browser.parse));
});

test('all production JSON entries drop json5 runtime dependency', async () => {
    for (const entry of [
        'src/components/utils/jsonEngine/formatter.ts',
        'src/components/utils/repair/repairRootPriority.ts',
        'src/components/utils/masking/pathAutocomplete.ts',
        'src/components/utils/convert/jsonMaskingCodec.ts',
    ]) {
        const result = await build({ entryPoints: [entry], bundle: true, write: false, metafile: true, platform: 'browser', format: 'esm' });
        const json5Inputs = Object.keys(result.metafile.inputs).filter(path => path.includes('/json5/'));
        assert.deepEqual(json5Inputs, [], `${entry} still pulls json5:\n${json5Inputs.join('\n')}`);
    }
});
