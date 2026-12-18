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

test('extended unquoted object keys with signs, hyphens, dots or digits are quoted contextually without bypassing safety checks', async () => {
    const userSample = '{\n    # bug1: 查看diff就知道具体bug了\n    "test":1\n    -inf: "test"\n}';
    const ctxUser = repairJsonWithContext(userSample);
    assert.equal(ctxUser.status, 'repaired');
    assert.equal(applyRepairEdits(userSample, ctxUser.edits), ctxUser.text);
    const userRes = await formatWithOptionalRepair(userSample, options, true);
    assert.equal(userRes.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(userRes.formatted), { test: 1, '-inf': 'test' });
    await assert.rejects(formatWithOptionalRepair(userSample, options, false), { name: 'JsonInputParseError' });

    const plusKeyInput = '{\n  "test": 1\n  +inf: "test"\n}';
    const plusRes = await formatWithOptionalRepair(plusKeyInput, options, true);
    assert.equal(plusRes.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(plusRes.formatted), { test: 1, '+inf': 'test' });
    const concatRes = await formatWithOptionalRepair('{"text": "hello " + "world"}', options, true);
    assert.deepEqual(JSON.parse(concatRes.formatted), { text: 'hello world' });

    const strictFastInput = '{"test":1\n-inf:"test"}';
    const strictFastRes = await formatWithOptionalRepair(strictFastInput, options, true);
    assert.equal(strictFastRes.repairEngine, 'contextual');
    assert(Array.isArray(strictFastRes.repairEdits) && strictFastRes.repairEdits.length >= 2);
    assert.deepEqual(JSON.parse(strictFastRes.formatted), { test: 1, '-inf': 'test' });

    const multiExtendedInput = '{content-type: "application/json", x-api-key: "abc", user.name: "Ada", @type: "Person", 0: "zero", -1: "neg"}';
    const multiExtendedRes = await formatWithOptionalRepair(multiExtendedInput, options, true);
    assert.equal(multiExtendedRes.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(multiExtendedRes.formatted), {
        'content-type': 'application/json',
        'x-api-key': 'abc',
        'user.name': 'Ada',
        '@type': 'Person',
        '0': 'zero',
        '-1': 'neg',
    });

    const equalsAndCommentInput = '{-inf = "eq", content-type /* note */ : "ok"}';
    const equalsAndCommentRes = await formatWithOptionalRepair(equalsAndCommentInput, options, true);
    assert.equal(equalsAndCommentRes.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(equalsAndCommentRes.formatted), { '-inf': 'eq', 'content-type': 'ok' });

    const extraCloserBeforeExtendedKey = '{"a": [1]], -inf: "test"}';
    const closerRes = await formatWithOptionalRepair(extraCloserBeforeExtendedKey, options, true);
    assert.equal(closerRes.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(closerRes.formatted), { a: [1], '-inf': 'test' });

    const standardMissingColon = await formatWithOptionalRepair('{a 1, b: 2}', options, true);
    assert.equal(standardMissingColon.repairEngine, 'contextual');
    assert.deepEqual(JSON.parse(standardMissingColon.formatted), { a: 1, b: 2 });

    for (const unsafeInput of ['{0:1,amount:}', '{-inf:1,amount:}', '{content-type:}', '{-: 1}', '{...: 1}']) {
        const ctx = repairJsonWithContext(unsafeInput);
        assert(!['repaired', 'unchanged'].includes(ctx.status), unsafeInput);
        await assert.rejects(formatWithOptionalRepair(unsafeInput, options, true), { name: 'JsonRepairSafetyError' }, unsafeInput);
    }
});

test('strings before semicolons, equals delimiters and extended keys split cleanly while keeping missing-value boundaries', async () => {
    for (const [input, expectedData] of [
        ['{"a": "hello"; "b": 2}', { a: 'hello', b: 2 }],
        ['{"a": "hello"; "b": "world", "c": 3}', { a: 'hello', b: 'world', c: 3 }],
        ['{"a": "hello";}', { a: 'hello' }],
        ['{"a": "hello"； "b": 2}', { a: 'hello', b: 2 }],
        ['{“a”: “hello”; “b”: 1}', { a: 'hello', b: 1 }],
        ['["hello"; "world"]', ['hello', 'world']],
        ['["hello";]', ['hello']],
        [String.raw`{"a": "say \"hi\""; "b": 2}`, { a: 'say "hi"', b: 2 }],
        ['{"msg": "he said "hi"; then left", "n": 1}', { msg: 'he said "hi"; then left', n: 1 }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }

    for (const [input, expectedData] of [
        ['{\n  "test": "hello"\n  -inf: "test"\n}', { test: 'hello', '-inf': 'test' }],
        ['{\n  "test": "hello"\n  content-type: "application/json"\n}', { test: 'hello', 'content-type': 'application/json' }],
        ['{\n  "test": "hello"\n  0: "zero"\n  @type: "Person"\n}', { test: 'hello', '0': 'zero', '@type': 'Person' }],
        ['{\n  "test": "unclosed\n  -inf: "test"\n}', { test: 'unclosed', '-inf': 'test' }],
        ['{\n  "test": "unclosed\n  content-type: "json"\n}', { test: 'unclosed', 'content-type': 'json' }],
        ["{'a': 'hello'\n-inf: 'test'}", { a: 'hello', '-inf': 'test' }],
        ['{"a": "1"\n测试-键: "2"}', { a: '1', '测试-键': '2' }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }

    for (const [input, expectedData] of [
        ['{"a" = "hello"\n"b" = "world"}', { a: 'hello', b: 'world' }],
        ['{a = "hello"\nb = "world"}', { a: 'hello', b: 'world' }],
        ['{"a" ＝ "hello"\n"b" ＝ "world"}', { a: 'hello', b: 'world' }],
        ['{"a" = "hello"; "b" = "world"}', { a: 'hello', b: 'world' }],
        ["{'a' = 'hello'\n'b' = 'world'}", { a: 'hello', b: 'world' }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }

    for (const unsafeInput of [
        '{\n  "a"\n  b: 1\n}',
        '{\n  a\n  b: 1\n}',
        '{\n  "a"\n  -inf: 1\n}',
        '{\n  "a"\n  "b" = 1\n}',
    ]) {
        const ctx = repairJsonWithContext(unsafeInput);
        assert.equal(ctx.status, 'unsafe', unsafeInput);
        await assert.rejects(formatWithOptionalRepair(unsafeInput, options, true), { name: 'JsonRepairSafetyError' }, unsafeInput);
    }
    const urlContrast = await formatWithOptionalRepair('{"url" https://example.com/a, "b": 1}', options, true);
    assert.deepEqual(JSON.parse(urlContrast.formatted), { url: 'https://example.com/a', b: 1 });

    for (const unsafeInput of ['{"a":; "b": 1}', '{"a"; "b": 1}', '[1;;3]', '[;1]', '[1；；3]']) {
        const ctx = repairJsonWithContext(unsafeInput);
        assert.equal(ctx.status, 'unsafe', unsafeInput);
        await assert.rejects(formatWithOptionalRepair(unsafeInput, options, true), { name: 'JsonRepairSafetyError' }, unsafeInput);
    }
    for (const [input, expectedData] of [
        ['{"a": 1;; "b": 2}', { a: 1, b: 2 }],
        ['{; "a": 1}', { a: 1 }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }
});

test('repair preserves line breaks after comments and avoids double-decoding invalid/partial UTF-8 hex escapes', async () => {
    const { normalizeRepairValues } = await bundleModule('src/components/utils/repair/repairValueTokens.ts');

    for (const input of [
        '{\r# comment\r"a": 1\r"b": 2\r}',
        '{\r// comment\r"a": 1\r"b": 2\r}',
        '{"a": 1\n# comment\u2028"b": 2}',
        '{"a": 1\n// comment\u2029"b": 2}',
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.deepEqual(JSON.parse(res.formatted), { a: 1, b: 2 }, JSON.stringify(input));
    }

    const sameLineRes = await formatWithOptionalRepair('{\n  "a": 1\n  # comment "b": 2\n  "c": 3\n}', options, true);
    assert.deepEqual(JSON.parse(sameLineRes.formatted), { a: 1, c: 3 });

    assert.equal(normalizeRepairValues('{\r# comment\r"a": None\rundefined: "x"\r}'), '{\r# comment\r"a": null\r"undefined": "x"\r}');
    assert.equal(normalizeRepairValues('{\n# comment\u2028"a": True\n}'), '{\n# comment\u2028"a": true\n}');

    const decodeOpts = { ...options, encodingMode: true };
    const normalInput = String.raw`{
      "invalid": "\xFF",
      "partial": "\xE4\xBD",
      "validUtf8": "\xE4\xBD\xA0",
      "validUnicode": "\u0041"
    }`;
    const repairInput = String.raw`{
      # comment triggers repair path
      "invalid": "\xFF"
      "partial": "\xE4\xBD"
      "validUtf8": "\xE4\xBD\xA0"
      "validUnicode": "\u0041"
    }`;
    const expectedDecoded = formatJsonInput(normalInput, decodeOpts).formatted;
    const repairedDecoded = await formatWithOptionalRepair(repairInput, decodeOpts, true);
    assert.equal(repairedDecoded.formatted, expectedDecoded);
    assert(repairedDecoded.formatted.includes(String.raw`"invalid": "\u00FF"`), repairedDecoded.formatted);
    assert(repairedDecoded.formatted.includes(String.raw`"partial": "\u00E4\u00BD"`), repairedDecoded.formatted);

    const legacyCallback = String.raw`callback({"invalid": "\xFF", "partial": "\xE4\xBD", "validUtf8": "\xE4\xBD\xA0", "validUnicode": "\u0041"})`;
    const legacyDecoded = await formatWithOptionalRepair(legacyCallback, decodeOpts, true);
    assert.equal(legacyDecoded.formatted, expectedDecoded);
});

test('everyday HTML attributes, non-ASCII whitespace, duplicate colons, backticks, mixed smart quotes and multiline escaped JSON repair cleanly', async () => {
    for (const [input, expectedData] of [
        ['{"html": "<img src="a.png" alt="logo">", "ok": true}', { html: '<img src="a.png" alt="logo">', ok: true }],
        ['{"html": "<div class="box" id="main">hi</div>", "ok": true}', { html: '<div class="box" id="main">hi</div>', ok: true }],
        ['{"html": "<a href="https://a.com" target="_blank">x</a>", "ok": true}', { html: '<a href="https://a.com" target="_blank">x</a>', ok: true }],
        ['{"html": "<div style="color: red; font-size: 12px">hi</div>", "ok": true}', { html: '<div style="color: red; font-size: 12px">hi</div>', ok: true }],
        ['{a = "hello"\nb = "world"}', { a: 'hello', b: 'world' }],
        ['{"a" = "hello" "b" = "world"}', { a: 'hello', b: 'world' }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }

    for (const [input, expectedData] of [
        ['{\u00A0"a":\u00A01\n\u00A0"b":\u00A02\u00A0}', { a: 1, b: 2 }],
        ['{\u3000"a":\u30001\n\u3000"b":\u30002\u3000}', { a: 1, b: 2 }],
        ['[1\u00A0 2\u00A0]', [1, 2]],
        ['{"a": "hello\u00A0world"\n"b": 1}', { a: 'hello\u00A0world', b: 1 }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }

    for (const [input, expectedData] of [
        ['{"a":: 1, "b": 2}', { a: 1, b: 2 }],
        ['{"a":: "hello", "b": 2}', { a: 'hello', b: 2 }],
        ['{"a":: {"x": 1}, "b": 2}', { a: { x: 1 }, b: 2 }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }
    for (const unsafeInput of ['{"a"::}', '{"a"::, "b": 2}', '{"a": 1: 2}']) {
        const ctx = repairJsonWithContext(unsafeInput);
        assert.equal(ctx.status, 'unsafe', unsafeInput);
        await assert.rejects(formatWithOptionalRepair(unsafeInput, options, true), { name: 'JsonRepairSafetyError' }, unsafeInput);
    }

    for (const [input, expectedData] of [
        ["{a: `it's ok`, b: 1}", { a: "it's ok", b: 1 }],
        [`{a: \`say "hi" and 'ok'\`, b: 1}`, { a: `say "hi" and 'ok'`, b: 1 }],
        ['{a: `line1\nline2`, b: 1}', { a: 'line1\nline2', b: 1 }],
        ['{a: `hello \\`world\\``, b: 1}', { a: 'hello `world`', b: 1 }],
        ['[`a`, `b`, `c`]', ['a', 'b', 'c']],
        ['```json\n{"a": 1}\n```', { a: 1 }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }

    for (const [input, expectedData] of [
        ['{“a": 1, "b": 2}', { a: 1, b: 2 }],
        ['{"a”: 1, "b": 2}', { a: 1, b: 2 }],
        ['{"a": “hello", "b": "world”}', { a: 'hello', b: 'world' }],
        ["{‘a': 1, 'b’: 2}", { a: 1, b: 2 }],
        ['{"text": "他说“你好”，然后离开"\n"n": 1}', { text: '他说“你好”，然后离开', n: 1 }],
        ['{\\"a\\": 1,\n\\"b\\": 2}', { a: 1, b: 2 }],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.equal(res.repairEngine, 'contextual', input);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }
    await assert.rejects(formatWithOptionalRepair('{\\"a\\": 1,\n\\"b\\":}', options, true), { name: 'JsonRepairSafetyError' });

    for (const [input, expectedData] of [
        ['{"a": 1}\u00A0以上是返回结果', { a: 1 }],
        ['{"a": 1}\u3000以上是返回结果', { a: 1 }],
        ['{"a": 1}\u200B以上是返回结果', { a: 1 }],
        ['{"a": 1}\n\u00A0{"b": 2}', [{ a: 1 }, { b: 2 }]],
        ['{"a": 1}\n\uFEFF{"b": 2}', [{ a: 1 }, { b: 2 }]],
        ['{"a": 1}\n\u200B{"b": 2}', [{ a: 1 }, { b: 2 }]],
    ]) {
        const res = await formatWithOptionalRepair(input, options, true);
        assert.deepEqual(JSON.parse(res.formatted), expectedData, input);
    }
    await assert.rejects(
        formatWithOptionalRepair('note\n{"a": 1}\u00A0"b": 2\nend', options, true),
        { name: 'JsonRepairSafetyError' },
    );
});
