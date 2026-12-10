import assert from 'node:assert/strict';
import test from 'node:test';

import { bundleModule, options } from '../scripts/compare-json-repair.mjs';

const { formatWithOptionalRepair } = await bundleModule('src/components/utils/repair/jsonRepair.ts');
const { formatJsonInput } = await bundleModule('src/components/utils/jsonEngine/service.ts');
const { repairJsonWithContext } = await bundleModule('src/components/utils/repair/contextualRepair/parser.ts');
const { applyRepairEdits } = await bundleModule('src/components/utils/repair/contextualRepair/edits.ts');

test('redundant inner closing brackets are removed instead of closing an outer container', async () => {
    const cases = [
        ['{"a": [1]], "b": 2}', { a: [1], b: 2 }, '{"a": [1], "b": 2}'],
        ['{"a": [1]] "b": 2}', { a: [1], b: 2 }, '{"a": [1], "b": 2}'],
        ['{"x": {"a": [1]], "b": 2}}', { x: { a: [1], b: 2 } }, '{"x": {"a": [1], "b": 2}}'],
        ['{"r": {"x": {"a": [1]]}, "y": 2}}', { r: { x: { a: [1] }, y: 2 } }, '{"r": {"x": {"a": [1]}, "y": 2}}'],
        ['[{"a": [1]], "b": 2}]', [{ a: [1], b: 2 }], '[{"a": [1], "b": 2}]'],
        ['[{"a": [1]]}]', [{ a: [1] }], '[{"a": [1]}]'],
        ['[{"a": 1}}, 2]', [{ a: 1 }, 2], '[{"a": 1}, 2]'],
    ];
    for (const [input, expectedData, expectedRepaired] of cases) {
        const ctx = repairJsonWithContext(input);
        assert.equal(ctx.status, 'repaired', input);
        assert.equal(applyRepairEdits(input, ctx.edits), ctx.text, input);
        const result = await formatWithOptionalRepair(input, options, true);
        assert.equal(result.repairEngine, 'contextual', input);
        assert.equal(result.repaired, expectedRepaired, input);
        assert(Array.isArray(result.repairEdits) && result.repairEdits.length > 0, input);
        assert.deepEqual(JSON.parse(result.formatted), expectedData, input);
    }

    // Contrast checks: missing closer before parent closer & typo closer at EOF still work cleanly.
    for (const [input, expectedData] of [
        ['{"items": [{"id": 1]}', { items: [{ id: 1 }] }],
        ['{"a": [1, 2}', { a: [1, 2] }],
        ['{"a": 1]', { a: 1 }],
    ]) {
        const result = await formatWithOptionalRepair(input, options, true);
        assert.equal(result.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(result.formatted), expectedData, input);
    }
});

test('redundant commas in objects are cleaned up while array holes and missing object values stay unsafe', async () => {
    for (const [input, expectedData] of [
        ['{"a": 1,, "b": 2}', { a: 1, b: 2 }],
        ['{, "a": 1}', { a: 1 }],
        ['{"a": 1,,, "b": 2}', { a: 1, b: 2 }],
        ['{"a": 1,,}', { a: 1 }],
    ]) {
        const result = await formatWithOptionalRepair(input, options, true);
        assert.equal(result.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(result.formatted), expectedData, input);
    }

    for (const unsafeInput of ['[1,,3]', '{"a": , "b": 2}']) {
        const ctx = repairJsonWithContext(unsafeInput);
        assert.equal(ctx.status, 'unsafe', unsafeInput);
        await assert.rejects(formatWithOptionalRepair(unsafeInput, options, true), { name: 'JsonRepairSafetyError' }, unsafeInput);
    }
});

test('semicolon separators and single equals key-value delimiters are repaired contextually', async () => {
    for (const [input, expectedData] of [
        ['{"a": 1; "b": 2}', { a: 1, b: 2 }],
        ['{"a": 1; "b": 2;}', { a: 1, b: 2 }],
        ['[1; 2; 3]', [1, 2, 3]],
        ['{"a" = 1, "b" = "ok"}', { a: 1, b: 'ok' }],
        ['{a = 1, b = true}', { a: 1, b: true }],
    ]) {
        const ctx = repairJsonWithContext(input);
        assert.equal(ctx.status, 'repaired', input);
        const result = await formatWithOptionalRepair(input, options, true);
        assert.equal(result.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(result.formatted), expectedData, input);
    }

    for (const operatorInput of ['{"a" == 1}', '{"a" => 1}']) {
        const ctx = repairJsonWithContext(operatorInput);
        assert.equal(ctx.status, 'unsupported', operatorInput);
        const result = await formatWithOptionalRepair(operatorInput, options, true);
        assert.notEqual(JSON.parse(result.formatted).a, 1, operatorInput);
    }
});

test('multiline strings escape control chars directly and do not split on URLs or prose colons', async () => {
    const sqlInput = '{"sql": "SELECT *\nFROM users\tWHERE id = 1"}';
    const sqlResult = await formatWithOptionalRepair(sqlInput, options, true);
    assert.equal(sqlResult.repairEngine, 'contextual');
    assert(Array.isArray(sqlResult.repairEdits) && sqlResult.repairEdits.length >= 2);
    assert.deepEqual(JSON.parse(sqlResult.formatted), { sql: 'SELECT *\nFROM users\tWHERE id = 1' });

    const missingQuoteWithUrl = '{"msg": "visit\nhttp://example.com\nnote: hello world\n}';
    const urlResult = await formatWithOptionalRepair(missingQuoteWithUrl, options, true);
    assert.equal(urlResult.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(urlResult.formatted), { msg: 'visit\nhttp://example.com\nnote: hello world' });

    const unescapedAndUrl = '{"msg": "say "hi"\nhttp://example.com\nnote: ok", "n": 1}';
    const combinedResult = await formatWithOptionalRepair(unescapedAndUrl, options, true);
    assert.deepEqual(JSON.parse(combinedResult.formatted), { msg: 'say "hi"\nhttp://example.com\nnote: ok', n: 1 });

    const keyWithLineComment = '{qty:// comment\n 1,}';
    assert.equal(formatJsonInput(keyWithLineComment, options).formatted, '{\n  "qty": 1\n}');
});

test('embedded JSON strings allow internal trailing commas while rejecting truncated trailing commas', async () => {
    const validTrailingInner = '{"payload": "{"a":1,"tags":[1,2,],}", "ok": true}';
    const result = await formatWithOptionalRepair(validTrailingInner, options, true);
    assert.equal(result.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(result.formatted), { payload: '{"a":1,"tags":[1,2]}', ok: true });

    const truncatedInnerComma = '{"request":{"payload":"{\\"ok\\":true,\n},"stats":{"ok":true}}';
    await assert.rejects(formatWithOptionalRepair(truncatedInnerComma, options, true), { name: 'JsonRepairSafetyError' });
});

test('root priority classifies cross-language keywords and root extraction ignores prefix brackets and handles fullwidth containers', async () => {
    const boolPeers = await formatWithOptionalRepair('True\n{"payload": "x"}\nFalse', options, true);
    assert.deepEqual(JSON.parse(boolPeers.formatted), [true, { payload: 'x' }, false]);

    const nullPeers = await formatWithOptionalRepair('None\n{"payload": "x"}\nnil', options, true);
    assert.deepEqual(JSON.parse(nullPeers.formatted), [null, { payload: 'x' }, null]);

    const singleNone = await formatWithOptionalRepair('None\n{"payload": "x"}', options, true);
    assert.deepEqual(JSON.parse(singleNone.formatted), { payload: 'x' });

    const prefixBracket = await formatWithOptionalRepair('req-123] payload: {"a": 1, "b": 2}', options, true);
    assert.deepEqual(JSON.parse(prefixBracket.formatted), { a: 1, b: 2 });

    const fullwidthWrapped = await formatWithOptionalRepair('日志 ｛"a"：1，"b"：2｝ 结束', options, true);
    assert.deepEqual(JSON.parse(fullwidthWrapped.formatted), { a: 1, b: 2 });
});

test('tiered edit budgets allow many low-risk syntax repairs while bounding inferred structural guesses', async () => {
    const fields = Array.from({ length: 400 }, (_, i) => `"record_field_${i}": "sample_value_${i}"`).join('\n');
    const largeSyntaxInput = `{${fields}}`;
    const largeResult = await formatWithOptionalRepair(largeSyntaxInput, options, true);
    assert.equal(largeResult.repairEngine, 'contextual');
    assert(Array.isArray(largeResult.repairEdits) && largeResult.repairEdits.length === 399);
    assert.equal(JSON.parse(largeResult.formatted).record_field_399, 'sample_value_399');

    const twoInferredInput = '{"a": [1]], "b": [2]]}';
    const limited = repairJsonWithContext(twoInferredInput, { maxInferredEdits: 1 });
    assert.equal(limited.status, 'limit');
    assert.deepEqual(limited.edits, []);
});
