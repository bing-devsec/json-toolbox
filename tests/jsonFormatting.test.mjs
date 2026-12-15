import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { build } from 'esbuild';

async function bundle(path) {
    const result = await build({ entryPoints: [path], bundle: true, write: false, format: 'esm', platform: 'node' });
    const url = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`;
    return { url, api: await import(url) };
}

const { url: formatterUrl, api: { JsonPlusFormatter } } = await bundle('src/components/utils/jsonEngine/formatter.ts');
const createFormatter = (decode = false, arrayNewLine = true) => new JsonPlusFormatter(decode, 2, arrayNewLine, true);
const format = (input, decode = false) => {
    const formatter = createFormatter(decode);
    const parsed = formatter.parseJson5(input);
    return formatter.format(parsed.data, parsed.escapeMap);
};

test('number protection retains exact decimals, exponents and integers across unchanged spans', () => {
    const input = '{"before":1,"decimal":1.2300,"id":9007199254740993,"tiny":1e-30,"after":"keep 1.2300 and 9007199254740993","tail":40.40}';
    const output = format(input);
    assert.equal(output, '{\n  "before": 1,\n  "decimal": 1.2300,\n  "id": 9007199254740993,\n  "tiny": 1e-30,\n  "after": "keep 1.2300 and 9007199254740993",\n  "tail": 40.40\n}');
});

test('numeric candidates inside strings and comments do not change JSON5 values or keys', () => {
    const input = String.raw`{
      // ignored 9007199254740993 and 1.2300
      'id 1.2300': 'text \' 9007199254740993',
      /* ignored 2.50 */
      n: 1,
      tail: 40.40,
    }`;
    assert.deepEqual(JSON.parse(format(input)), { 'id 1.2300': "text ' 9007199254740993", n: 1, tail: 40.4 });
    assert.match(format(input), /"tail": 40\.40/);
});

test('single-quoted JSON5 strings preserve escaped apostrophes and decode \\x27 safely', () => {
    for (const decode of [false, true]) {
        assert.deepEqual(JSON.parse(format("{'a': 'it\\'s', 'user\\'s_name': 1}", decode)), {
            a: "it's",
            "user's_name": 1,
        });
    }
    assert.deepEqual(JSON.parse(format(String.raw`{'a': '\xE4\xB8\xAD\'s'}`, true)), { a: "中's" });
    assert.deepEqual(JSON.parse(format(String.raw`{'a': '\x27'}`, true)), { a: "'" });
    assert.deepEqual(JSON.parse(format(String.raw`{'a\x27b': 1}`, true)), { "a'b": 1 });
    assert.deepEqual(JSON.parse(format(String.raw`{'a': '\x5c\x27'}`, true)), { a: "\\'" });
});

test('unterminated block comments reject invalid inputs instead of leaking the last character', () => {
    for (const decode of [false, true]) {
        for (const invalid of ['{"a": 1 /* unterminated }', '{"a": 1} /* unterminated ', '{"a": 1} /* unterminated', '{"a": 1} /*/']) {
            assert.throws(() => format(invalid, decode), /未闭合的多行注释|JSON5/);
        }
        assert.deepEqual(JSON.parse(format('{"a": 1} /**/', decode)), { a: 1 });
    }
});

test('batched ordinary string spans preserve quote, slash and control escapes', () => {
    const expected = { text: 'prefix "quoted" \\ suffix\nline\tend', path: 'https://example.com/a#b', tail: 40.4 };
    assert.deepEqual(JSON.parse(format(JSON.stringify(expected))), expected);
    for (const newline of ['\n', '\r\n', '\u2028', '\u2029']) {
        const input = '{text:"first\\ \t' + newline + 'second",tail:40.40}';
        assert.deepEqual(JSON.parse(format(input)), { text: 'firstsecond', tail: 40.4 });
    }
});

test('hex and Unicode escape policies remain consistent through chunk boundaries', () => {
    const prefix = '前'.repeat(70_000);
    const input = '{"text":"' + prefix + String.raw`\xE4\xB8\xAD\u6587\q","tail":40.40}`;
    const preserved = format(input);
    assert(preserved.includes(String.raw`\u00E4\u00B8\u00AD\u6587\\q`));
    assert.equal(JSON.parse(preserved).text, prefix + '\u00E4\u00B8\u00AD文\\q');
    assert.equal(JSON.parse(format(input, true)).text, prefix + '中文\\q');
    assert.match(preserved, /"tail": 40\.40/);
});

test('special-value handling converts only undefined values and preserves keys, strings, and comments', () => {
    const input = String.raw`{
      undefined: undefined,
      text: "undefined 1.2300 \\",
      // undefined in a comment
      array: [undefined, "undefined"],
      tail: 40.40
    }`;
    const formatted = format(input);
    assert.deepEqual(JSON.parse(formatted), { undefined: null, text: 'undefined 1.2300 \\', array: [null, 'undefined'], tail: 40.4 });
    assert.match(formatted, /"tail": 40\.40/);
    const untouched = '{"undefined": "undefined", "n": 1}';
    assert.deepEqual(JSON.parse(format(untouched)), { undefined: 'undefined', n: 1 });
});

test('large batches of protected numbers keep every literal under both array layouts', () => {
    const literals = Array.from({ length: 24_000 }, (_, i) => i % 3 === 0 ? '1.2300' : i % 3 === 1 ? '9007199254740993' : '1e-30');
    const input = '[' + literals.join(',') + ']';
    for (const arrayNewLine of [false, true]) {
        const formatter = createFormatter(false, arrayNewLine);
        const parsed = formatter.parseJson5(input);
        assert.equal(formatter.compress(parsed.data, parsed.escapeMap), input);
        const output = formatter.format(parsed.data, parsed.escapeMap);
        assert.equal(output.replace(/\s/g, ''), input);
    }
});

test('a decimal after a large string formats within a bounded heap instead of building per-character ropes', () => {
    // This shape triggered full-document preprocessing even though only the final number needed protection.
    // Isolate the heap budget so a regression cannot crash the test runner or require a huge fixture file.
    const source = `
      import assert from 'node:assert/strict';
      import { JsonPlusFormatter } from ${JSON.stringify(formatterUrl)};
      const size = 12 * 1024 * 1024;
      const input = '{"padding":"' + 'a'.repeat(size) + '","tail":40.40}';
      const formatter = new JsonPlusFormatter(false, 2, true, true);
      const parsed = formatter.parseJson5(input);
      const output = formatter.format(parsed.data, parsed.escapeMap);
      assert.equal(JSON.parse(output).padding.length, size);
      assert(output.endsWith('"tail": 40.40\\n}'));
      console.log('large-format-ok');
    `;
    const child = spawnSync(process.execPath, ['--max-old-space-size=192', '--input-type=module'], {
        input: source, encoding: 'utf8', timeout: 20_000, maxBuffer: 64 * 1024,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr || `child terminated with ${child.signal}`);
    assert.match(child.stdout, /large-format-ok/);
});


test('negative zero survives root, array and object formatting and compression on the native parse path', () => {
    const inputs = ['-0', '[-0,0,-1]', '{"negative":-0,"positive":0,"text":"-0","-0":-0}'];
    for (const preserve of [false,true]) for (const decode of [false,true]) for (const arrayNewLine of [false,true]) {
        const formatter = new JsonPlusFormatter(decode,2,arrayNewLine,preserve);
        for (const input of inputs) {
            const parsed = formatter.parseJson5(input);
            const formatted = formatter.format(parsed.data,parsed.escapeMap);
            const compressed = formatter.compress(parsed.data,parsed.escapeMap);
            assert.equal(compressed,input);
            assert.equal(formatted.replace(/\s/g,''),input);
            assert.deepEqual(JSON.parse(formatted),JSON.parse(input));
        }
    }
});

test('negative zero and existing protected number spellings survive the numeric preprocessing path', () => {
    const input = '{"negative":-0,"positive":0,"decimal":2.0,"trailing":2.0000,"fractionZero":-0.00,"exponentZero":-0E+00,"exponent":1E+003,"id":9007199254740993,"tiny":-1e-400}';
    for (const decode of [false,true]) for (const arrayNewLine of [false,true]) {
        const formatter = createFormatter(decode,arrayNewLine);
        const parsed=formatter.parseJson5(input);
        assert.equal(formatter.compress(parsed.data,parsed.escapeMap),input);
        assert.equal(formatter.format(parsed.data,parsed.escapeMap).replace(/\s/g,''),input);
    }
});

test('programmatic numeric negative zero keeps its sign while zero and non-finite policies remain intact', () => {
    for (const preserve of [false,true]) {
        const formatter = new JsonPlusFormatter(false,2,true,preserve);
        assert.equal(formatter.format(-0,new Map()),'-0');
        assert.equal(formatter.compress(-0,new Map()),'-0');
        assert.equal(formatter.format(0,new Map()),'0');
        assert.equal(formatter.format('-0',new Map()),'"-0"');
        assert.equal(formatter.compress({negative:-0,positive:0,nan:NaN,infinity:Infinity},new Map()),'{"negative":-0,"positive":0,"nan":null,"infinity":null}');
    }
});


for (const encodingMode of [false, true]) {
    for (const syntax of ['strict JSON', 'JSON5']) {
        test(`special JSON property names remain own data properties with encodingMode=${encodingMode} in ${syntax}`, () => {
            const objectPrototypeDescriptors = Object.getOwnPropertyDescriptors(Object.prototype);
            const protoValues = [
                'null',
                'false',
                '0',
                '17',
                '"kept"',
                '{"polluted":"input-only","nested":{"__proto__":"inside-object"}}',
                '[{"__proto__":"inside-array"},null,"kept"]',
            ];
            const assertOwnDataProperties = (value) => {
                if (value === null || typeof value !== 'object') return;
                assert.equal(Object.getPrototypeOf(value), Array.isArray(value) ? Array.prototype : Object.prototype);
                for (const key of Object.keys(value)) {
                    assert.equal(Object.hasOwn(value, key), true);
                    const descriptor = Object.getOwnPropertyDescriptor(value, key);
                    assert.equal(descriptor.enumerable, true);
                    assert.equal(descriptor.configurable, true);
                    assert.equal(descriptor.writable, true);
                    assert.equal(Object.hasOwn(descriptor, 'value'), true);
                    assertOwnDataProperties(value[key]);
                }
            };

            try {
                for (const protoValue of protoValues) {
                    const objectInput = `{"__proto__":${protoValue},"constructor":{"prototype":{"polluted":"constructor-only"}},"prototype":"own-prototype","toString":"own-toString","hasOwnProperty":"own-hasOwnProperty","keep":"ok"}`;
                    for (const strictInput of [objectInput, `[{"nested":${objectInput},"items":[${objectInput}]}]`]) {
                        const input = syntax === 'JSON5'
                            ? '/* JSON5 */ ' + strictInput.replaceAll('"__proto__":', '__proto__:')
                            : strictInput;
                        const expected = JSON.parse(strictInput);
                        const formatter = createFormatter(encodingMode);
                        const parsed = formatter.parseJson5(input);
                        assert.deepEqual(parsed.data, expected);
                        assertOwnDataProperties(parsed.data);
                        for (const output of [formatter.format(parsed.data, parsed.escapeMap), formatter.compress(parsed.data, parsed.escapeMap)]) {
                            const reparsed = JSON.parse(output);
                            assert.deepEqual(reparsed, expected);
                            assertOwnDataProperties(reparsed);
                        }
                    }
                }
            } finally {
                assert.deepEqual(Object.getOwnPropertyDescriptors(Object.prototype), objectPrototypeDescriptors);
            }
        });
    }
}

test('deeply nested arrays and objects format and compress iteratively without stack overflow', () => {
    for (const depth of [3000, 5000]) {
        const deepArray = '['.repeat(depth) + '1' + ']'.repeat(depth);
        const deepObject = '{"k":'.repeat(depth) + '"v"' + '}'.repeat(depth);
        for (const input of [deepArray, deepObject]) {
            for (const decode of [false, true]) {
                for (const arrayNewLine of [false, true]) {
                    const formatter = createFormatter(decode, arrayNewLine);
                    const parsed = formatter.parseJson5(input);
                    const compressed = formatter.compress(parsed.data, parsed.escapeMap);
                    const formatted = formatter.format(parsed.data, parsed.escapeMap);
                    assert.equal(compressed, input);
                    assert.equal(formatted.replace(/\s/g, ''), input);
                }
            }
        }
    }
});

test('block comments keep lexical separation without gluing adjacent tokens', () => {
    for (const invalidInput of ['[1/*comment*/2]', '{a/*c*/b: 1}']) {
        assert.throws(() => format(invalidInput), /JSON5 解析失败/);
    }
    assert.equal(format('{"a":/*c*/1}'), '{\n  "a": 1\n}');
    assert.equal(format('/*head*/{"a":1}/*tail*/'), '{\n  "a": 1\n}');
});

test('high-precision number protection normalizes leading zeros while rejecting invalid suffixes and preserving precision', () => {
    for (const [leadingZeroInput, expectedFormatted] of [
        ['{"a": 00.5}', '{\n  "a": 0.5\n}'],
        ['{"a": 009007199254740993}', '{\n  "a": 9007199254740993\n}'],
    ]) {
        assert.equal(format(leadingZeroInput), expectedFormatted);
        const impreciseFormatter = new JsonPlusFormatter(false, 2, true, false);
        assert.doesNotThrow(() => impreciseFormatter.parseJson5(leadingZeroInput));
    }
    for (const invalidInput of ['{"a": 0b101}', '{"a": 1_000}']) {
        for (const preserve of [false, true]) {
            const formatter = new JsonPlusFormatter(false, 2, true, preserve);
            assert.throws(() => formatter.parseJson5(invalidInput), /JSON5 解析失败/);
        }
    }
    assert.equal(format('{"a":0.5,"b":0.00,"c":-0.00,"d":.5,"e":5.,"id":9007199254740993,"hex":0x20000000000001}'),
        '{\n  "a": 0.5,\n  "b": 0.00,\n  "c": -0.00,\n  "d": 0.5,\n  "e": 5.0,\n  "id": 9007199254740993,\n  "hex": 9007199254740993\n}');
});

test('escape placeholder generator supports 30-bit IDs without 21-bit wraparound collision', () => {
    const formatter = createFormatter(false);
    formatter.prepareEscapePlaceholders('{"a":"b"}');
    const first = formatter.createEscapePlaceholder();
    formatter.escapePlaceholderCounter = 1 << 21;
    const after21Bit = formatter.createEscapePlaceholder();
    assert.equal(first.length, 14);
    assert.equal(after21Bit.length, 14);
    assert.notEqual(first, after21Bit);
});

test('extended cross-language value keywords format directly without repair and keep keys/strings/identifiers intact', () => {
    for (const decode of [false, true]) {
        const input = `{
            pyNone: None,
            pyTrue: True,
            pyFalse: False,
            goNil: nil,
            cNull: NULL,
            cppNull: nullptr,
            cTrue: TRUE,
            cFalse: FALSE,
            floats: [inf, +inf, -inf, Inf, +Inf, -Inf, nan, +nan, -nan, Infinity, -Infinity],
            // comment None True nil NULL inf -Inf nan
            'None': 'None',
            True: 'True',
            nil: 'nil',
            inf: 'inf',
            NULL: 'NULL',
            text: "None nil NULL nullptr True False TRUE FALSE inf -Inf nan",
            words: ["info", "banana", "None_1", "mynil", "TRUE_FLAG"]
        }`;
        const formatted = format(input, decode);
        assert.deepEqual(JSON.parse(formatted), {
            pyNone: null,
            pyTrue: true,
            pyFalse: false,
            goNil: null,
            cNull: null,
            cppNull: null,
            cTrue: true,
            cFalse: false,
            floats: [null, null, null, null, null, null, null, null, null, null, null],
            None: 'None',
            True: 'True',
            nil: 'nil',
            inf: 'inf',
            NULL: 'NULL',
            text: 'None nil NULL nullptr True False TRUE FALSE inf -Inf nan',
            words: ['info', 'banana', 'None_1', 'mynil', 'TRUE_FLAG'],
        });
        const formatter = createFormatter(decode);
        const parsed = formatter.parseJson5(input);
        assert.deepEqual(JSON.parse(formatter.compress(parsed.data, parsed.escapeMap)), JSON.parse(formatted));
    }

    const scalars = [
        ['None', 'null'], ['nil', 'null'], ['NULL', 'null'], ['nullptr', 'null'], ['undefined', 'null'],
        ['True', 'true'], ['False', 'false'], ['TRUE', 'true'], ['FALSE', 'false'],
        ['inf', 'null'], ['+inf', 'null'], ['-inf', 'null'], ['Inf', 'null'], ['+Inf', 'null'], ['-Inf', 'null'],
        ['nan', 'null'], ['+nan', 'null'], ['-nan', 'null'],
    ];
    for (const [raw, expected] of scalars) {
        assert.equal(format(raw), expected, raw);
    }

    for (const invalidInput of ['{"a": -None}', '{"a": +True}', '{"a": -nil}', '{"a": +NULL}', '{"a": -nullptr}', '{"a": +undefined}', '{"a": -FALSE}']) {
        assert.throws(() => format(invalidInput), /JSON5 解析失败/, invalidInput);
    }
});

test('non-standard backslash escapes keep surrogate pairs whole, escape raw control chars, and sort by visible text', async () => {
    const emojiAndSpaces = '{\n  "a": "\\   hello",\n  "b": "   hello",\n  "c": "\\😀"\n}';
    for (const decode of [false, true]) {
        const formatted = format(emojiAndSpaces, decode);
        assert.deepEqual(JSON.parse(formatted), { a: '\\   hello', b: '   hello', c: '\\😀' }, `decode=${decode}`);
        assert(formatted.includes('"c": "\\\\😀"'), formatted);
    }

    for (const [raw, expectedValue] of [
        ['{"a": "\\\t", "b": "\\\x00", "c": "\\\uD83D"}', { a: '\\\t', b: '\\\x00', c: '\\\ud83d' }],
    ]) {
        for (const decode of [false, true]) {
            const formatted = format(raw, decode);
            assert.deepEqual(JSON.parse(formatted), expectedValue, `control escape decode=${decode}`);
            assert(formatted.includes('\\\\\\t'), formatted);
            assert(formatted.includes('\\\\\\u0000'), formatted);
            assert(formatted.includes('\\\\\\uD83D'), formatted);
        }
    }

    const { api: { sortJsonObject } } = await bundle('src/components/utils/sort/jsonSort.ts');
    const formatter = createFormatter(false);
    const lenParsed = formatter.parseJson5(String.raw`{"\u0041": 1, "abcdefghij": 2}`);
    const lenSorted = formatter.format(sortJsonObject(lenParsed.data, 'length', 'asc', '', lenParsed.escapeMap), lenParsed.escapeMap);
    assert(lenSorted.indexOf(String.raw`"\u0041"`) < lenSorted.indexOf('"abcdefghij"'), lenSorted);

    const dictParsed = formatter.parseJson5(String.raw`{"\u0041": 1, "B": 2, "a": 3, "\u0043": 4}`);
    const dictSorted = formatter.format(sortJsonObject(dictParsed.data, 'dictionary', 'asc', '', dictParsed.escapeMap), dictParsed.escapeMap);
    assert(dictSorted.indexOf(String.raw`"\u0041"`) < dictSorted.indexOf('"a"'), dictSorted);
    assert(dictSorted.indexOf(String.raw`"\u0043"`) < dictSorted.indexOf('"a"'), dictSorted);
});

test('leading-zero decimal numbers strip redundant leading zeros while preserving precision and hex/strings', async () => {
    const { api: { formatJsonText, formatJsonInput, compressJsonText } } = await bundle('src/components/utils/jsonEngine/service.ts');
    const opts = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false };
    const input = '{"a": 01001, "b": 005, "c": 000, "d": -005, "e": -000, "f": +005, "g": 00.5, "h": 00.50, "i": 00., "j": 005e2, "big": 000900719925474099312345, "hex": 0xFF, "str": "01001"}';
    const expectedFormatted = [
        '{',
        '  "a": 1001,',
        '  "b": 5,',
        '  "c": 0,',
        '  "d": -5,',
        '  "e": -0,',
        '  "f": 5,',
        '  "g": 0.5,',
        '  "h": 0.50,',
        '  "i": 0.0,',
        '  "j": 5e2,',
        '  "big": 900719925474099312345,',
        '  "hex": 255,',
        '  "str": "01001"',
        '}',
    ].join('\n');
    const expectedCompressed = '{"a":1001,"b":5,"c":0,"d":-5,"e":-0,"f":5,"g":0.5,"h":0.50,"i":0.0,"j":5e2,"big":900719925474099312345,"hex":255,"str":"01001"}';

    assert.equal(format(input), expectedFormatted);
    assert.equal(formatJsonText(input, opts), expectedFormatted);
    assert.equal(formatJsonInput(input, opts).formatted, expectedFormatted);
    assert.equal(compressJsonText(input, opts), expectedCompressed);
});

test('DEL and C1 control characters match native JSON.stringify across streaming and AST paths while C0 and lone surrogates stay escaped', async () => {
    const { api: { formatJsonText, compressJsonText, parseJsonInput, stringifyJsonValue } } = await bundle('src/components/utils/jsonEngine/service.ts');

    const delAndC1Chars = Array.from({ length: 33 }, (_, idx) => String.fromCharCode(idx === 0 ? 0x7f : 0x7f + idx));
    const allDelAndC1 = delAndC1Chars.join('');
    const c1Key = '\u0080\u0085\u009f';
    const rawPayload = {
        del: '\x7f',
        nel: '\u0085',
        allDelAndC1,
        [c1Key]: allDelAndC1,
        ellipsis: '…',
        zeroWidth: '\u200b|\ufeff',
        lineSep: '\u2028|\u2029',
        emoji: '😀',
    };
    const rawFormattedInput = JSON.stringify(rawPayload, null, 2);
    const rawCompressedInput = JSON.stringify(rawPayload);

    for (const encodingMode of [false, true]) {
        const opts = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode };
        for (const source of [rawFormattedInput, rawCompressedInput]) {
            assert.equal(formatJsonText(source, opts), rawFormattedInput, `streaming format encodingMode=${encodingMode}`);
            assert.equal(compressJsonText(source, opts), rawCompressedInput, `streaming compress encodingMode=${encodingMode}`);
            const parsed = parseJsonInput(source, opts);
            assert.equal(stringifyJsonValue(parsed.data, parsed.escapeMap, opts, false), rawFormattedInput, `AST format encodingMode=${encodingMode}`);
            assert.equal(stringifyJsonValue(parsed.data, parsed.escapeMap, opts, true), rawCompressedInput, `AST compress encodingMode=${encodingMode}`);
        }
    }

    const escapedHexList = delAndC1Chars.map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}`).join('');
    const escapedInput = `{\n  "escaped": "${escapedHexList}",\n  "\\u0085": "${escapedHexList}"\n}`;
    const offOpts = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false };
    const onOpts = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: true };
    const expectedDecoded = JSON.stringify({ escaped: allDelAndC1, '\u0085': allDelAndC1 }, null, 2);

    assert.equal(formatJsonText(escapedInput, offOpts), escapedInput);
    const offParsed = parseJsonInput(escapedInput, offOpts);
    assert.equal(stringifyJsonValue(offParsed.data, offParsed.escapeMap, offOpts, false), escapedInput);

    assert.equal(formatJsonText(escapedInput, onOpts), expectedDecoded);
    const onParsed = parseJsonInput(escapedInput, onOpts);
    assert.equal(stringifyJsonValue(onParsed.data, onParsed.escapeMap, onOpts, false), expectedDecoded);

    const c0All = Array.from({ length: 32 }, (_, code) => String.fromCharCode(code)).join('');
    const c0AndSurrogatePayload = { c0: c0All, high: '\uD800', low: '\uDC00' };
    const c0AndSurrogateInput = JSON.stringify(c0AndSurrogatePayload);
    for (const encodingMode of [false, true]) {
        const opts = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode };
        const formatted = formatJsonText(c0AndSurrogateInput, opts);
        const compressed = compressJsonText(c0AndSurrogateInput, opts);
        const parsed = parseJsonInput(c0AndSurrogateInput, opts);
        const astFormatted = stringifyJsonValue(parsed.data, parsed.escapeMap, opts, false);
        for (const out of [formatted, compressed, astFormatted]) {
            assert.deepEqual(JSON.parse(out), c0AndSurrogatePayload);
            for (let i = 0; i < out.length; i++) {
                const code = out.charCodeAt(i);
                assert.equal(code <= 0x1f && code !== 0x0a, false, `raw C0 leaked: 0x${code.toString(16)}`);
            }
        }
        assert.match(formatted, /\\uD800/i);
        assert.match(formatted, /\\uDC00/i);
    }
});
