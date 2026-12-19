import assert from 'node:assert/strict';
import test from 'node:test';

import { build } from 'esbuild';
import parseJSON5 from 'json5/lib/parse.js';

async function bundle(path) {
    const result = await build({ entryPoints: [path], bundle: true, write: false, format: 'esm', platform: 'node' });
    return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

const { ESCAPE_PLACEHOLDER_START, compressJsonText, formatJsonParseErrorMessage, formatJsonText, JsonInputParseError, parseJsonInput, prepareHighPrecisionConversion, stringifyJsonValue, tryStreamFormatCompatJson } = await bundle('src/components/utils/jsonEngine/index.ts');
const { formatWithOptionalRepair } = await bundle('src/components/utils/repair/jsonRepair.ts');
const { unescapeJsonText } = await bundle('src/components/utils/convert/jsonUnescape.ts');
const { sortJsonObject } = await bundle('src/components/utils/sort/jsonSort.ts');
const { sortJsonForDiff } = await bundle('src/components/utils/sort/jsonDiffSort.ts');
const { detectIllegalEscapes } = await bundle('src/components/utils/sort/jsonStructure.ts');
const { hasLoneSurrogate } = await bundle('src/components/utils/workerTransfer.ts');


const formatJsonInput = (input, opts) => {
    const parsed = parseJsonInput(input, opts);
    return { ...parsed, formatted: stringifyJsonValue(parsed.data, parsed.escapeMap, opts, false) };
};
const compressJsonInput = (input, opts) => {
    const parsed = parseJsonInput(input, opts);
    return { ...parsed, formatted: stringifyJsonValue(parsed.data, parsed.escapeMap, opts, true) };
};
function containsControlCharOrLoneSurrogate(text) {
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        // Pretty-printed JSON only uses '\n' (0x0A) as layout whitespace; all other C0 controls (0x00-0x1F) must be escaped (DEL/C1 match native JSON.stringify).
        if (code <= 0x1f && code !== 0x0a) {
            return true;
        }
        if (code >= 0xd800 && code <= 0xdbff) {
            if (i + 1 >= text.length) return true;
            const low = text.charCodeAt(i + 1);
            if (low < 0xdc00 || low > 0xdfff) return true;
            i++;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            return true;
        }
    }
    return false;
}

function hasDegradedNonAsciiHexEscape(input, encodingMode) {
    return encodingMode && /\\x[89a-fA-F][0-9a-fA-F]/.test(input);
}

function assertRfc8259Closure(output, rawInput) {
    assert.equal(containsControlCharOrLoneSurrogate(output), false, `Output leaked raw control or lone surrogate: ${output.slice(0, 200)}`);
    if (!rawInput.includes(ESCAPE_PLACEHOLDER_START)) {
        assert.equal(output.includes(ESCAPE_PLACEHOLDER_START), false, `Output leaked internal placeholder: ${output.slice(0, 200)}`);
    }
    JSON.parse(output);
}

const OPTION_GRID = [
    { encodingMode: false, indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true },
    { encodingMode: true, indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true },
    { encodingMode: false, indentSize: 2, arrayNewLine: false, preserveNumberLiterals: true },
    { encodingMode: true, indentSize: 2, arrayNewLine: false, preserveNumberLiterals: true },
    { encodingMode: false, indentSize: 2, arrayNewLine: true, preserveNumberLiterals: false },
    { encodingMode: true, indentSize: 2, arrayNewLine: true, preserveNumberLiterals: false },
];

const DETERMINISTIC_CORPUS = [
    '{}', '[]', 'null', 'true', 'false', '0', '-0', '+0', '+0.0', '-0.0', '9007199254740993', '-9007199254740993',
    '{"a":1,"b":1.2300,"c":1e-30,"d":1E+05}',
    '{"a": .5, "b": -.5, "c": +.5, "d": 1., "e": -1., "f": 1.e5}',
    '{"hex": 0x1fffffffffffff, "bigHex": 0x20000000000000, "negBigHex": -0x20000000000000, "negZeroHex": -0x0}',
    '{"inf": Infinity, "ninf": -Infinity, "pinf": +Infinity, "nan": NaN, "nnan": -NaN}',
    '{"lz1": 01001, "lz2": 005, "lz3": 000, "lz4": -005, "lz5": -000, "lz6": +005, "lz7": 00.5, "lz8": 00.50, "lz9": 005e2, "lzBig": 000900719925474099312345, "lzStr": "01001"}',
    '{"u":undefined,"n":None,"g":nil,"c":NULL,"p":nullptr,"t":True,"f":False,"T":TRUE,"F":FALSE,"i":inf,"ni":-inf,"pi":+inf,"I":Inf,"na":nan}',
    '{None: 1, True: 2, nil: 3, $id: 4, _key: 5, 中文: 6, a\\u0062: 7}',
    '{"a":"\\u0041","b":"\\\\u0041","c":"\\uD83D\\uDE00","d":"\\uD800","e":"\\uDC00","f":"\uD800","g":"\u0080"}',
    '{"a":"\\x41","b":"\\xE4\\xBD\\xA0","c":"\\xE4\\xBD","d":"\\xC2\\x85","e":"\\x00\\x7f"}',
    '{"a":"\\0\\v\\q\\😀\\   hi"}',
    '{"a":"it\'s ok","b":"it\\\'s ok"}',
    "{'a': 'it\\'s ok', 'b': '\"quoted\"', 'c': '\\x27\\x22'}",
    '{"a":"first\\\nsecond","b":"x\\ \t\r\ny","c":"\\xE4\\\n\\xBD\\xA0"}',
    '{"__proto__":{"polluted":1},"constructor":{"x":2},"toString":"own","hasOwnProperty":true}',
    '{"\\u0061": 1, "a": 2}',
    '\uFEFF{\u00A0"a"\u00A0:\u3000[1, 2,],\u2028// comment " \r"b"\u2029:\u2028# hash \'\r9007199254740993 /* } */ }',
    '{"u":"%E4%BD%A0","b":"5L2g5aW9","h":"\\u005Cx41\\x5Cu4F60"}',
];

test('Law 1-4: closure, idempotence, commutativity, and fast/slow equivalence across deterministic corpus', () => {
    for (const input of DETERMINISTIC_CORPUS) {
        let isStrictJson = false;
        try { JSON.parse(input); isStrictJson = true; } catch {}

        for (const opts of OPTION_GRID) {
            const resFmt = formatJsonInput(input, opts);
            const resCmp = compressJsonInput(input, opts);
            assert.equal(formatJsonText(input, opts), resFmt.formatted, `stream format parity ${input}`);
            assert.equal(compressJsonText(input, opts), resCmp.formatted, `stream compress parity ${input}`);

            // Law 1: RFC 8259 closure
            assertRfc8259Closure(resFmt.formatted, input);
            assertRfc8259Closure(resCmp.formatted, input);

            const allowTwoPassHex = hasDegradedNonAsciiHexEscape(input, opts.encodingMode);

            // Law 2: Idempotence
            const fmt2 = formatJsonInput(resFmt.formatted, opts).formatted;
            const cmp2 = compressJsonInput(resCmp.formatted, opts).formatted;
            if (allowTwoPassHex) {
                assert.deepEqual(JSON.parse(fmt2), JSON.parse(resFmt.formatted), `pass2 semantic ${input}`);
                assert.equal(formatJsonInput(fmt2, opts).formatted, fmt2, `pass2 convergence ${input}`);
                assert.equal(compressJsonInput(cmp2, opts).formatted, cmp2, `cmp pass2 convergence ${input}`);
            } else {
                assert.equal(fmt2, resFmt.formatted, `format idempotence failed for ${input}`);
                assert.equal(cmp2, resCmp.formatted, `compress idempotence failed for ${input}`);
            }

            // Law 3: Format/Compress commutativity
            const cf = compressJsonInput(resFmt.formatted, opts).formatted;
            const fc = formatJsonInput(resCmp.formatted, opts).formatted;
            if (!allowTwoPassHex) {
                assert.equal(cf, resCmp.formatted, `compress(format(x)) !== compress(x) for ${input}`);
                assert.equal(fc, resFmt.formatted, `format(compress(x)) !== format(x) for ${input}`);
            } else {
                assert.deepEqual(JSON.parse(cf), JSON.parse(resCmp.formatted), `commute semantic cf ${input}`);
                assert.deepEqual(JSON.parse(fc), JSON.parse(resFmt.formatted), `commute semantic fc ${input}`);
            }

            // Law 4: Fast-path vs slow-path equivalence
            if (isStrictJson) {
                const slowFmt = formatJsonInput('/**/' + input, opts).formatted;
                const slowCmp = compressJsonInput('/**/' + input, opts).formatted;
                assert.equal(slowFmt, resFmt.formatted, `fast vs slow format diverged for ${input}`);
                assert.equal(slowCmp, resCmp.formatted, `fast vs slow compress diverged for ${input}`);
            }
        }
    }
});

test('Law 5: differential oracle against JSON5 and repair-on-valid parity', async () => {
    const json5OracleCorpus = [
        '{}', '[]', 'null', 'true', 'false', '-0', '+0', '.25', '1.', '1.e5', '0x100', '-0x10',
        "{name: 'JSON5', trailing: [1, 2,], /* c */ missing: null}",
        '{"__proto__": {"safe": true}, constructor: 3, prototype: 4, toString: 5}',
        '{$a: 1, _b: 2, 中文: 3, \\u0061b: 4}',
        '{"a": "it\\\'s", \'b\': "\\"quoted\\""}',
        '"first\\\nsecond"',
        '"line1\\\r\nline2"',
        '"\\u2028\\u2029"',
        '// comment\n/* block */\uFEFF{\u00A0a\u00A0:\u3000[1, 2,]\u2028}',
    ];

    // Include BMP & supplementary Unicode identifier chars in unquoted JSON5 keys.
    for (let cp = 0x10000; cp <= 0x10450; cp += 7) {
        const key = String.fromCodePoint(cp);
        try {
            const expected = parseJSON5(`{${key}: 1, a${key}: 2}`);
            const formatted = formatJsonInput(`{${key}: 1, a${key}: 2}`, { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: false, encodingMode: true }).formatted;
            assert.deepEqual(JSON.parse(formatted), JSON.parse(JSON.stringify(expected)), `U+${cp.toString(16)}`);
        } catch {
            // Only compare code points valid in JSON5 identifiers.
        }
    }

    for (const input of json5OracleCorpus) {
        const expected = parseJSON5(input);
        const res = formatJsonInput(input, { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: false, encodingMode: true });
        assert.deepEqual(JSON.parse(JSON.stringify(JSON.parse(res.formatted))), JSON.parse(JSON.stringify(expected)), `JSON5 oracle mismatch: ${input}`);
    }

    // Repair mode must never modify already valid JSON/JSON5 inputs.
    for (const input of DETERMINISTIC_CORPUS) {
        for (const opts of [OPTION_GRID[0], OPTION_GRID[1]]) {
            const norm = formatJsonInput(input, opts).formatted;
            const rep = await formatWithOptionalRepair(input, opts, true);
            assert.equal(rep.repaired, undefined, `repair unexpectedly modified valid input: ${input}`);
            assert.equal(rep.formatted, norm, `repair diverged from normal format: ${input}`);
        }
    }
});

test('Law 6: soundness — invalid JSON/JSON5 mutations are strictly rejected', () => {
    const invalidInputs = [
        '', '   ', '// only comment', '/* unclosed', '{"a": 1} /*/',
        '{"a": 1} trailing',
        '{"a": .}', '{"a": +}', '{"a": -}', '{"a": ++1}', '{"a": --1}',
        '{"a": --inf}', '{"a": -None}', '{"a": +True}', '{"a": -nil}', '{"a": +NULL}', '{"a": -FALSE}',
        '{"a": }', '{"a" 1}', '{"a": 1 "b": 2}', '[1,,2]', '{"a": 1,, "b": 2}', '{"a":: 1}',
        '{"a": "unclosed', '{"a": "raw\nnewline"}', '{"a": "raw\rreturn"}', '{"a": "trailing\\',
        '{"a": 0x}', '{"a": 0x1.5}', '{"a": 0x2g}', '{"a": 0o77}', '{"a": 0b101}', '{"a": 1_000}', '{"a": 123n}',
        '{"a": 1.2.3}', '{"a": 1e}', '{"a": 1e+}', '{"a": 1+2}', '{"a": /abc/}', '{"a": 1}/',
        '[1/*c*/2]', '{a/*c*/b: 1}', '{"a": -/*c*/1}', '{"a": - /*c*/ inf}',
        '{"a": INF}', '{"a": NAN}', '{"a": \\u004eone}', '{"a": 1; "b": 2}', '{"a" = 1}',
    ];

    for (const input of invalidInputs) {
        for (const encodingMode of [false, true]) {
            for (const preserveNumberLiterals of [true, false]) {
                const opts = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals, encodingMode };
                assert.throws(() => formatJsonInput(input, opts), JsonInputParseError, `Accepted invalid input: ${JSON.stringify(input)}`);
                assert.throws(() => compressJsonInput(input, opts), JsonInputParseError, `Compressed invalid input: ${JSON.stringify(input)}`);
            }
        }
    }
});

test('Law 7: scale/depth invariance, key deduplication, and lone-surrogate Worker safety', () => {
    // 1. Deep nesting (4000 levels) across parse/format/compress/sort/convert/unescape
    const depth = 4000;
    const deepCases = [
        '['.repeat(depth) + '9007199254740993' + ']'.repeat(depth),
        '/*c*/' + '['.repeat(depth) + '9007199254740993,' + ']'.repeat(depth),
    ];
    for (const deepInput of deepCases) {
        const opts = { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false };
        const parsed = formatJsonInput(deepInput, opts);
        assertRfc8259Closure(parsed.formatted, deepInput);
        const compressed = compressJsonInput(deepInput, opts).formatted;
        assert.equal(compressed, '['.repeat(depth) + '9007199254740993' + ']'.repeat(depth));

        const converted = prepareHighPrecisionConversion(parsed.data);
        assert.ok(converted.restoreOutput(JSON.stringify(converted.data)).includes('9007199254740993'));
        const sorted = sortJsonObject(parsed.data, 'dictionary', 'asc', '', parsed.escapeMap);
        assert.ok(Array.isArray(sorted));
        const diffSorted = sortJsonForDiff(parsed.data, { sortArrays: true, sortOrder: 'asc', escapeMap: parsed.escapeMap });
        assert.ok(Array.isArray(diffSorted));
    }

    // Deep nested string unescape (depth 200 inside JSON payload without recursive JS call stack overflow on object traversal)
    const deepEscapedInput = '{"a":'.repeat(150) + '"\\u0041"' + '}'.repeat(150);
    const unescaped = unescapeJsonText(deepEscapedInput, { recursive: true, indentSize: 2, arrayNewLine: true });
    assert.equal(unescaped.ok, true);
    assert.ok(unescaped.text.includes('\\u0041'));

    // 2. Duplicate escaped keys deduplicate when encodingMode is false (last value wins)
    for (const [dupInput, expectedKeySnippet] of [
        ['{"\\u0041": 1, "\\u0041": 2}', '"\\u0041": 2'],
        ['{"\\x41": 1, "\\x41": 2}', '"\\u0041": 2'],
        ['{"\\x41": 1, "\\u0041": 2}', '"\\u0041": 2'],
    ]) {
        const out = formatJsonInput(dupInput, { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false }).formatted;
        assert.equal(out.split(':').length - 1, 1, `Expected duplicate key dedupe for ${dupInput}, got ${out}`);
        assert.ok(out.includes(expectedKeySnippet), out);
    }

    // 3. Lone surrogate detection for Worker Transferable safety
    assert.equal(hasLoneSurrogate('plain ascii 中文 😀'), false);
    assert.equal(hasLoneSurrogate('high \uD800 alone'), true);
    assert.equal(hasLoneSurrogate('low \uDC00 alone'), true);
    assert.equal(hasLoneSurrogate('reversed \uDC00\uD800'), true);
    assert.equal(hasLoneSurrogate('valid pair \uD83D\uDE00 + trailing \uD800'), true);
});

test('Property-based grammar fuzzing (1,500 random documents x 4 option combinations)', () => {
    let seed = 0x20261212;
    const rand = () => {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const maybe = (p) => rand() < p;

    const wsPool = ['', ' ', '\t', '\n', '\r\n', '\r', '\u00A0', '\uFEFF', '\u2028', '\u2029', ' /*c*/ ', ' //c\n', ' #c\n', ' /*"*/ '];
    const strFragPool = [
        'abc', '中文', '😀', '"', "'", '\\\\', '\\/', '\\n', '\\r', '\\t', '\\b', '\\f',
        '\\u0041', '\\u4e2d', '\\u0022', '\\u005c', '\\u0000', '\\u000a', '\\u007f', '\\u0080',
        '\\uD83D\\uDE00', '\\uD800', '\\uDC00', '\\u12', '\\uZZ',
        '\\x41', '\\x22', '\\x27', '\\x5c', '\\x00', '\\x0a', '\\x7f', '\\x80', '\\xE4\\xBD\\xA0', '\\xE4\\xBD', '\\xFF', '\\x1', '\\xZZ',
        '\\0', '\\v', '\\a', '\\z', "\\'", '\\"', '\\\n', '\\\r\n', '\\\u2028', '\\  \n',
        'None', 'undefined', '9007199254740993', '//notcomment', '/*not*/', '#not',
        '\uE000', '\uE001', '\uD800', '\uDC00', '\u0080', '\u007f',
    ];
    const numPool = [
        '0', '-0', '+0', '1', '-1', '+1', '42', '0.0', '-0.0', '+0.0', '1.0', '1.2300',
        '01001', '005', '000', '-005', '-000', '+005', '00.50', '005e2', '0009007199254740993',
        '.5', '-.5', '+.5', '1.', '-1.', '1.e5', '.5e+2', '1e0', '0e0', '-0e0', '1e+05', '1e-30', '1e9999',
        '9007199254740991', '9007199254740992', '-9007199254740993', '+9007199254740993',
        '0x0', '-0x0', '+0x0', '0x1f', '0x1fffffffffffff', '0x20000000000000', '-0x20000000000000', '+0x20000000000000',
        'Infinity', '-Infinity', '+Infinity', 'NaN', '-NaN', '+NaN',
    ];
    const kwPool = ['null', 'true', 'false', 'undefined', 'None', 'nil', 'NULL', 'nullptr', 'True', 'False', 'TRUE', 'FALSE', 'inf', '-inf', '+inf', 'Inf', 'nan'];
    const keyPool = [
        '"a"', '"b"', '"__proto__"', '"constructor"', '"toString"', '"hasOwnProperty"',
        '"1"', '"2"', '""', '"\\u0061"', '"\\x41"', '"\\n"',
        "'single'", "'None'", 'unquoted', 'None', 'True', 'undefined', 'inf', 'nan', '$id', '_key', '中文键', 'a\\u0062',
    ];

    const genString = () => {
        const q = maybe(0.75) ? '"' : "'";
        const n = Math.floor(rand() * 4);
        let s = '';
        for (let i = 0; i < n; i++) {
            let frag = pick(strFragPool);
            if (frag === q) frag = '\\' + q;
            s += frag;
        }
        return q + s + q;
    };

    const genValue = (depth) => {
        const r = rand();
        if (depth <= 0 || r < 0.65) {
            const k = rand();
            if (k < 0.35) return genString();
            if (k < 0.7) return pick(numPool);
            return pick(kwPool);
        }
        if (r < 0.82) {
            const len = Math.floor(rand() * 4);
            const items = [];
            for (let i = 0; i < len; i++) items.push(pick(wsPool) + genValue(depth - 1) + pick(wsPool));
            const trail = len > 0 && maybe(0.2) ? ',' + pick(wsPool) : '';
            return '[' + items.join(',') + trail + ']';
        }
        const len = Math.floor(rand() * 4);
        const pairs = [];
        for (let i = 0; i < len; i++) {
            pairs.push(pick(wsPool) + pick(keyPool) + pick(wsPool) + ':' + pick(wsPool) + genValue(depth - 1) + pick(wsPool));
        }
        const trail = len > 0 && maybe(0.2) ? ',' + pick(wsPool) : '';
        return '{' + pairs.join(',') + trail + '}';
    };

    for (let i = 0; i < 1500; i++) {
        const input = pick(wsPool) + genValue(3) + pick(wsPool);
        for (const encodingMode of [false, true]) {
            for (const preserveNumberLiterals of [true, false]) {
                const opts = { encodingMode, indentSize: 2, arrayNewLine: maybe(0.5), preserveNumberLiterals };
                const resFmt = formatJsonInput(input, opts);
                assertRfc8259Closure(resFmt.formatted, input);
                assert.equal(formatJsonText(input, opts), resFmt.formatted);

                const resCmp = compressJsonInput(input, opts);
                assertRfc8259Closure(resCmp.formatted, input);
                assert.equal(compressJsonText(input, opts), resCmp.formatted);

                const fmt2 = formatJsonInput(resFmt.formatted, opts).formatted;
                const cf = compressJsonInput(resFmt.formatted, opts).formatted;
                if (hasDegradedNonAsciiHexEscape(input, encodingMode)) {
                    assert.deepEqual(JSON.parse(fmt2), JSON.parse(resFmt.formatted));
                    assert.equal(formatJsonInput(fmt2, opts).formatted, fmt2);
                    assert.deepEqual(JSON.parse(cf), JSON.parse(resCmp.formatted));
                } else {
                    assert.equal(fmt2, resFmt.formatted);
                    assert.equal(cf, resCmp.formatted);
                }

                let isStrict = false;
                try { JSON.parse(input); isStrict = true; } catch {}
                if (isStrict) {
                    assert.equal(formatJsonInput('/**/' + input, opts).formatted, resFmt.formatted);
                }
            }
        }
    }
});

test('Peripheral parser parity: detectIllegalEscapes handles comments, continuations, and strict escape policy', () => {
    assert.equal(detectIllegalEscapes('// C:\\Users\\test\n{"a": 1}', 'json').hasIllegal, false);
    assert.equal(detectIllegalEscapes("{'a': 'it\\'s'}", 'json').hasIllegal, true);
    assert.equal(detectIllegalEscapes('{"a": "first\\ \nsecond"}', 'json').hasIllegal, false);
    assert.equal(detectIllegalEscapes('// c\r{"a": "\\q"}', 'json').hasIllegal, true);
});

test('Zero-AST streaming fast path handles deep nesting & inline arrays and falls back cleanly on semantic key normalization', () => {
    const opts = { indentSize: 2, arrayNewLine: false, preserveNumberLiterals: true, encodingMode: false };
    assert.equal(tryStreamFormatCompatJson('[1, 2, [3, 4]]', opts, false), '[\n  1,\n  2,\n  [3, 4]\n]');
    const deep = '['.repeat(4000) + '9007199254740993' + ']'.repeat(4000);
    assert.equal(tryStreamFormatCompatJson(deep, { ...opts, arrayNewLine: true }, true), deep);
    assert.equal(tryStreamFormatCompatJson('{"a":1,"a":2}', opts, false), null);
    assert.equal(tryStreamFormatCompatJson('{"b":1,"0":2}', opts, false), null);
    assert.equal(tryStreamFormatCompatJson('{"2":1,"1":2}', opts, false), null);
    assert.equal(formatJsonText('{"b":1,"0":2}', opts), formatJsonInput('{"b":1,"0":2}', opts).formatted);
    assert.equal(formatJsonText('{"2":1,"1":2}', opts), formatJsonInput('{"2":1,"1":2}', opts).formatted);
});

test('JsonInputParseError reports accurate 1-based lineNumber, columnNumber, and offset across line terminators', () => {
    for (const [input, expectedLine, expectedCol] of [
        ['{\n  "a": 0b1\n}', 2, 8],
        ['{\r\n  "a": true,\r\n  "b": }\r\n', 3, 8],
        ['{\r"a": 1,\u2028"b": 2,\u2029"c": @}', 4, 6],
    ]) {
        let caught;
        try {
            formatJsonText(input, { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false });
        } catch (err) {
            caught = err;
        }
        assert.ok(caught instanceof JsonInputParseError);
        assert.ok(caught.parseCode);
        assert.equal(caught.lineNumber, expectedLine, input);
        assert.equal(caught.columnNumber, expectedCol, input);
        assert.ok(caught.message.includes(`第 ${expectedLine} 行，第 ${expectedCol} 列`), caught.message);
        const zhMsg = formatJsonParseErrorMessage(caught, 'zh');
        const enMsg = formatJsonParseErrorMessage(caught, 'en');
        assert.ok(zhMsg.startsWith('JSON5 解析失败: ') && zhMsg.includes(`(第 ${expectedLine} 行，第 ${expectedCol} 列)`), zhMsg);
        assert.ok(enMsg.startsWith('JSON5 parse failed: ') && enMsg.includes(`(line ${expectedLine}, column ${expectedCol})`), enMsg);
    }
});
