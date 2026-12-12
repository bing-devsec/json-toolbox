import assert from 'node:assert/strict';
import test from 'node:test';

import { buildJsonFoldingSummaryIndex, buildJsonFoldingSummaryIndexFromBytes, findJsonFoldingSummaryIndexAtOrBefore, getJsonFoldingSummaryByIndex } from '../src/components/utils/monaco/foldingInfo.ts';

const indexArrays = source => {
    const { startLines, counts, types } = buildJsonFoldingSummaryIndex(source);
    return { startLines: [...startLines], counts: [...counts], types: [...types] };
};

const byteIndexArrays = source => {
    const { startLines, counts, types } = buildJsonFoldingSummaryIndexFromBytes(new TextEncoder().encode(source));
    return { startLines: [...startLines], counts: [...counts], types: [...types] };
};

test('compact summary index records non-empty containers in open order and matches byte scanner', () => {
    const source = '{"a":[1,2],"b":{"c":3}}';
    const expected = { startLines: [1, 1, 1], counts: [2, 2, 1], types: [1, 2, 1] };
    assert.deepEqual(indexArrays(source), expected);
    assert.deepEqual(byteIndexArrays(source), expected);
    const index = buildJsonFoldingSummaryIndex(source);
    assert.deepEqual(getJsonFoldingSummaryByIndex(index, findJsonFoldingSummaryIndexAtOrBefore(index, 1)), { type: 'object', count: 1 });
});

test('empty containers do not create nonempty summaries', () => {
    const source = '[\n {"a":1},\n [],\n "text"\n]';
    const expected = { startLines: [1, 2], counts: [3, 1], types: [2, 1] };
    assert.deepEqual(indexArrays(source), expected);
    assert.deepEqual(byteIndexArrays(source), expected);
    assert.deepEqual(indexArrays('[]\n{}'), { startLines: [], counts: [], types: [] });
    assert.deepEqual(byteIndexArrays('[]\n{}'), { startLines: [], counts: [], types: [] });
});

test('quoted escaped punctuation and UTF-8 multi-byte text match between string and byte scanners with CRLF line numbers', () => {
    const source = JSON.stringify({ text: '中文😀a\\"b:[{},]', list: ['x:y', '中文', '{}'] }, null, 2).replaceAll('\n', '\r\n');
    const expected = { startLines: [1, 3], counts: [2, 3], types: [1, 2] };
    assert.deepEqual(indexArrays(source), expected);
    assert.deepEqual(byteIndexArrays(source), expected);
});

test('incomplete and mismatched containers preserve the existing tolerant scan results', () => {
    for (const source of ['', '[}', '{"a":[1,2']) {
        assert.deepEqual(indexArrays(source), { startLines: [], counts: [], types: [] });
        assert.deepEqual(byteIndexArrays(source), { startLines: [], counts: [], types: [] });
    }
    // A valid child may close even if its enclosing container never does.
    assert.deepEqual(indexArrays('[\n{"x":1}'), { startLines: [2], counts: [1], types: [1] });
    assert.deepEqual(byteIndexArrays('[\n{"x":1}'), { startLines: [2], counts: [1], types: [1] });
});
