import assert from 'node:assert/strict';
import test from 'node:test';

import { build } from 'esbuild';

async function bundle(path) {
    const result = await build({ entryPoints: [path], bundle: true, write: false, format: 'esm', platform: 'node' });
    return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

const { ESCAPE_PLACEHOLDER_START, JsonPlusFormatter } = await bundle('src/components/utils/jsonEngine/formatter.ts');
const { JSON_FORMATTER_DECODE_CASES, JSON_FORMATTER_DECODE_CASE_OPTIONS } = await bundle('src/components/utils/jsonEngine/formatterDecodeCases.ts');

// 非 UTF-8 的 \xA0-\xFF 字节在首轮解码模式降级输出为合法 \u00HH；
// 再次以 decode=true 格式化该标准 JSON 输出时，\u00HH 会按单层 Unicode 规则解为 Latin-1 字符并从下一轮起完全收敛。
const DEGRADED_LATIN1_HEX_CASE_IDS = new Set([
    'hex-json5-valid-prefix-before-invalid-tail',
    'hex-json5-surrogate-and-out-of-range-utf8',
    'hex-json5-followed-by-illegal-hex-keeps-order',
    'hex-interrupted-by-literal-backslashes',
    'hex-invalid-single-utf8-byte',
    'hex-invalid-overlong-utf8',
    'mixed-interrupted-unicode-and-hex',
]);

const runFormat = (input, encodingMode, preserveNumberLiterals = JSON_FORMATTER_DECODE_CASE_OPTIONS.preserveNumberLiterals) => {
    const formatter = new JsonPlusFormatter(
        encodingMode,
        JSON_FORMATTER_DECODE_CASE_OPTIONS.indentSize,
        JSON_FORMATTER_DECODE_CASE_OPTIONS.arrayNewLine,
        preserveNumberLiterals,
    );
    const parsed = formatter.parseJson5(input);
    return {
        formatted: formatter.format(parsed.data, parsed.escapeMap),
        compressed: formatter.compress(parsed.data, parsed.escapeMap),
    };
};

test('decode specification suite has complete, uniquely identified cases', () => {
    assert.ok(JSON_FORMATTER_DECODE_CASES.length >= 45, `expected >= 45 cases, got ${JSON_FORMATTER_DECODE_CASES.length}`);
    const ids = new Set(JSON_FORMATTER_DECODE_CASES.map((item) => item.id));
    assert.equal(ids.size, JSON_FORMATTER_DECODE_CASES.length, 'duplicate case IDs found');
});

for (const testCase of JSON_FORMATTER_DECODE_CASES) {
    test(`decode spec [${testCase.category}] ${testCase.id}`, () => {
        const decoded = runFormat(testCase.input, true);
        assert.equal(decoded.formatted, testCase.decodedOutput, `${testCase.id} (encodingMode=true format)`);
        const decodedValue = JSON.parse(decoded.formatted);
        assert.deepEqual(JSON.parse(decoded.compressed), decodedValue, `${testCase.id} (encodingMode=true compress semantic match)`);

        const nonDecoded = runFormat(testCase.input, false);
        assert.equal(nonDecoded.formatted, testCase.nonDecodedOutput, `${testCase.id} (encodingMode=false format)`);
        const nonDecodedValue = JSON.parse(nonDecoded.formatted);
        assert.deepEqual(JSON.parse(nonDecoded.compressed), nonDecodedValue, `${testCase.id} (encodingMode=false compress semantic match)`);

        if (testCase.id !== 'unicode-placeholder-private-use-collision') {
            assert.equal(decoded.formatted.includes(ESCAPE_PLACEHOLDER_START), false, `${testCase.id} decoded leaked placeholder`);
            assert.equal(nonDecoded.formatted.includes(ESCAPE_PLACEHOLDER_START), false, `${testCase.id} nonDecoded leaked placeholder`);
        }

        // 幂等性不变量：非解码模式 100% 首轮幂等；解码模式除降级 \xA0-\xFF 字节外均首轮幂等
        assert.equal(runFormat(nonDecoded.formatted, false).formatted, nonDecoded.formatted, `${testCase.id} nonDecoded idempotency`);
        if (DEGRADED_LATIN1_HEX_CASE_IDS.has(testCase.id)) {
            const pass2 = runFormat(decoded.formatted, true).formatted;
            assert.deepEqual(JSON.parse(pass2), decodedValue, `${testCase.id} decoded pass2 semantic match`);
            assert.equal(runFormat(pass2, true).formatted, pass2, `${testCase.id} decoded pass2 convergence`);
        } else {
            assert.equal(runFormat(decoded.formatted, true).formatted, decoded.formatted, `${testCase.id} decoded idempotency`);
        }
    });
}

test('Strategy A double-backslash literal inputs are invariant under preserveNumberLiterals and encodingMode', () => {
    const literalCases = JSON_FORMATTER_DECODE_CASES.filter((item) =>
        !item.id.includes('interrupted-by') &&
        !item.id.endsWith('then-escape') &&
        (item.id.includes('-literal-') || item.id.includes('even-literal-backslashes') || item.id === 'unicode-readable-and-control-mixed'),
    );
    assert.ok(literalCases.length >= 10);
    for (const item of literalCases) {
        for (const preserve of [false, true]) {
            const on = runFormat(item.input, true, preserve);
            const off = runFormat(item.input, false, preserve);
            assert.equal(on.formatted, item.nonDecodedOutput, `${item.id} preserve=${preserve} on`);
            assert.equal(off.formatted, item.nonDecodedOutput, `${item.id} preserve=${preserve} off`);
        }
    }
});

test('decode ON and OFF preserve exact JSON.parse semantic equivalence for standard Unicode escapes and ASCII hex', () => {
    const sample = String.raw`{
        "\u4F60": "\u597D",
        "mix": "\u4f60-\u0022-\u005C-\u000A-\u0085-\uD83D\uDE00",
        "asciiHex": "\x41\x22\x5C\x0A\x00\x7F",
        "literal": "\\u4F60-\\xE4\\xBD\\xA0"
    }`;
    const on = runFormat(sample, true);
    const off = runFormat(sample, false);
    assert.deepEqual(JSON.parse(on.formatted), JSON.parse(off.formatted));
    assert.deepEqual(JSON.parse(on.compressed), JSON.parse(off.compressed));
});
