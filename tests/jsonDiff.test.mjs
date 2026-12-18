import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

import * as engine from '../src/components/utils/diff/diffEngine.ts';
import { getAlignedDiffNavigationBounds, getDiffNavigationScrollTop, getVisibleDiffNavigationMarker } from '../src/components/utils/diff/diffNavigation.ts';
import { getVisibleDiffViewZone } from '../src/components/utils/diff/diffViewZoneGeometry.ts';
import { collectVisibleInlinePairs } from '../src/components/utils/diff/diffViewport.ts';

test('million-line alignment gaps fill the viewport past DOM pixel limits', () => {
    assert.deepEqual(getVisibleDiffViewZone(32, 17_600_000, 16_787_000, 800), { top: 0, height: 800 });
    assert.deepEqual(getVisibleDiffViewZone(16, 48_000_000, 32_000_000, 900), { top: 0, height: 900 });
});

test('alignment gap painting stops at its real end and preserves following content', () => {
    assert.deepEqual(getVisibleDiffViewZone(32, 17_600_000, 17_599_832, 800), { top: 0, height: 200 });
    assert.deepEqual(getVisibleDiffViewZone(32, 16, 0, 800), { top: 32, height: 16 });
    assert.deepEqual(getVisibleDiffViewZone(790, 32, 0, 800), { top: 790, height: 10 });
});

test('offscreen and hidden alignment gaps do not create a painted element', () => {
    assert.equal(getVisibleDiffViewZone(null, 48_000_000, 0, 800), null);
    assert.equal(getVisibleDiffViewZone(1000, 48_000_000, 0, 800), null);
    assert.equal(getVisibleDiffViewZone(0, 32, 32, 800), null);
    assert.equal(getVisibleDiffViewZone(0, 32, 0, 0), null);
});

test('navigation includes the leading alignment spacer and an empty original side', () => {
    assert.deepEqual(getAlignedDiffNavigationBounds({ top: 16, bottom: 48 }, { top: 0, bottom: 48 }), { top: 0, bottom: 48 });
    assert.deepEqual(getAlignedDiffNavigationBounds(null, { top: 64, bottom: 80 }), { top: 64, bottom: 80 });
    assert.deepEqual(getAlignedDiffNavigationBounds({ top: 64, bottom: 80 }, null), { top: 64, bottom: 80 });
    assert.equal(getAlignedDiffNavigationBounds(null, null), null);
});

test('navigation keeps visible short-document differences stationary', () => {
    assert.equal(getDiffNavigationScrollTop({ top: 0, bottom: 48 }, 0, 400, 16), null);
    assert.equal(getDiffNavigationScrollTop({ top: 64, bottom: 80 }, 0, 400, 16), null);
    assert.equal(getDiffNavigationScrollTop({ top: 1016, bottom: 1048 }, 900, 400, 16), null);
});

test('navigation centers differences outside the viewport', () => {
    assert.equal(getDiffNavigationScrollTop({ top: 1000, bottom: 1032 }, 0, 400, 16), 816);
    assert.equal(getDiffNavigationScrollTop({ top: 16, bottom: 48 }, 900, 400, 16), 0);
    assert.equal(getDiffNavigationScrollTop({ top: 0, bottom: 48 }, 0, 0, 16), null);
});

test('navigation uses the start of a block taller than the viewport', () => {
    assert.equal(getDiffNavigationScrollTop({ top: 16, bottom: 10000 }, 0, 400, 16), null);
    assert.equal(getDiffNavigationScrollTop({ top: 1000, bottom: 10000 }, 0, 400, 16), 808);
});

test('navigation centers tall blocks on their sync-arrow midpoint when centerTallBlock is enabled', () => {
    const millionLineBounds = { top: 0, bottom: 20_000_000 };
    assert.equal(getDiffNavigationScrollTop(millionLineBounds, 0, 800, 20, { centerTallBlock: true }), 9_999_600);
    assert.equal(getDiffNavigationScrollTop(millionLineBounds, 9_999_600, 800, 20, { centerTallBlock: true }), null);
    assert.equal(getDiffNavigationScrollTop(millionLineBounds, 19_000_000, 800, 20, { centerTallBlock: true }), 9_999_600);
    assert.equal(getDiffNavigationScrollTop({ top: 64, bottom: 112 }, 0, 400, 16, { centerTallBlock: true }), null);
});

test('navigation markers are clipped to the visible editor instead of allocating a huge overlay', () => {
    assert.deepEqual(getVisibleDiffNavigationMarker({ top: 16, bottom: 1000000 }, 32, 400), { top: 0, height: 400 });
    assert.deepEqual(getVisibleDiffNavigationMarker({ top: 64, bottom: 80 }, 0, 400), { top: 64, height: 16 });
    assert.equal(getVisibleDiffNavigationMarker({ top: 1000, bottom: 1032 }, 0, 400), null);
    assert.equal(getVisibleDiffNavigationMarker({ top: 0, bottom: 32 }, 32, 400), null);
});

const singleLineChange = [{
    originalStartLineNumber: 1,
    originalEndLineNumber: 1,
    modifiedStartLineNumber: 1,
    modifiedEndLineNumber: 1,
}];

test('diff preserves whitespace changes inside JSON strings and keys', () => {
    const pairs = [
        ['{"name":"a b"}', '{"name":"a  b"}'],
        ['{"name":" a"}', '{"name":"  a"}'],
        ['{"name":"a "}', '{"name":"a  "}'],
        ['{"first name":1}', '{"first  name":1}'],
        ['" "', '"  "'],
        [JSON.stringify({ name: 'a b' }), JSON.stringify({ name: 'a\u00a0b' })],
    ];
    for (const [left, right] of pairs) {
        assert.deepEqual(engine.computeLineDiff([left], [right]), singleLineChange, `${left} versus ${right}`);
    }
});

test('diff preserves string boundaries around escaped quotes and backslashes', () => {
    const pairs = [
        [JSON.stringify({ name: 'a" b' }), JSON.stringify({ name: 'a"  b' })],
        [JSON.stringify({ name: 'a\\" b' }), JSON.stringify({ name: 'a\\"  b' })],
        [JSON.stringify({ path: 'C:\\', name: 'a b' }), JSON.stringify({ path: 'C:\\', name: 'a  b' })],
    ];
    for (const [left, right] of pairs) {
        assert.deepEqual(engine.computeLineDiff([left], [right]), singleLineChange);
    }
    assert.deepEqual(engine.computeLineDiff(
        [String.raw`{"path":"C:\\",  "name": "same"}`],
        [String.raw`{"path":"C:\\", "name": "same"}`],
    ), []);
});

test('diff keeps the existing normalization of whitespace outside strings', () => {
    assert.deepEqual(engine.computeLineDiff(
        ['{', '  "name":   "a  b",', '  "items": [1,   2]', '}'],
        ['\t{  ', '\t"name": "a  b",\t', '\t"items": [1, 2] ', ' }'],
    ), []);
    assert.deepEqual(engine.computeLineDiff(['\t  '], ['']), []);
});

test('diff handles JSON5 single quoted strings and escaped single quotes', () => {
    assert.deepEqual(engine.computeLineDiff(["{name:'a b'}"], ["{name:'a  b'}"]), singleLineChange);
    assert.deepEqual(engine.computeLineDiff(
        [String.raw`{name:'a\' b'}`],
        [String.raw`{name:'a\'  b'}`],
    ), singleLineChange);
});

test('comment quotes do not change string state on following JSON5 lines', () => {
    assert.deepEqual(engine.computeLineDiff(
        ['{', '// a "quote', '  "name": "same"', '}'],
        ['{', '// a "quote', '\t"name": "same"', '}'],
    ), []);
    assert.deepEqual(engine.computeLineDiff(
        ['{', '/* a "quote', '  inside comment */', '  "name": "same"', '}'],
        ['{', '/* a "quote', '\tinside comment */', '\t"name": "same"', '}'],
    ), []);
});

test('diff preserves whitespace in JSON5 line continued strings', () => {
    const left = ['{', "  name: 'a\\", " b'", '}'];
    const right = ['{', "  name: 'a\\", "  b'", '}'];
    assert.deepEqual(engine.computeLineDiff(left, right), [{
        originalStartLineNumber: 3,
        originalEndLineNumber: 3,
        modifiedStartLineNumber: 3,
        modifiedEndLineNumber: 3,
    }]);
    assert.deepEqual(engine.computeLineDiff(left, left), []);
});

test('diff detects whitespace while a string is still being edited', () => {
    assert.deepEqual(engine.computeLineDiff(['{"name":"a '], ['{"name":"a  ']), singleLineChange);
});

test('diff returns original line and column positions for an added string space', () => {
    const left = '{"name":"a b"}';
    const right = '{"name":"a  b"}';
    assert.deepEqual(engine.computeLineDiff(['{', `  ${left}`, '}'], ['{', `  ${right}`, '}']), [{
        originalStartLineNumber: 2,
        originalEndLineNumber: 2,
        modifiedStartLineNumber: 2,
        modifiedEndLineNumber: 2,
    }]);
    const inline = engine.computeInlineDiff(left, right);
    assert.deepEqual(inline.leftSegments, []);
    assert.equal(inline.rightSegments.length, 1);
    const segment = inline.rightSegments[0];
    assert.equal(right.slice(segment.startCol - 1, segment.endCol - 1), ' ');
});

test('repair comparison uses exact text, including malformed quotes and outside whitespace', () => {
    for (const [left, right] of [['  {"a":1}', '{"a":1}'], ['[1  2]', '[1 2]'], ['// hello  world', '// hello world'], ['{"name":"a  ', '{"name":"a ']]) {
        assert.deepEqual(engine.computeLineDiff([left], [right], { exact: true }), singleLineChange);
    }
});

const logLines = [
    '{"level":"ERROR","ts":"2026-07-31T00:58:06.523+0800","caller":"meta-api/app/handler/admin/admin.go","msg":"refreshToken failed","error":"invalid token use"}',
    '{"level":"ERROR","ts":"2026-10-08T07:06:18.114+0800","caller":"meta-api/app/handler/userauth/userauth.go","msg":"oauth callback failed","error":"user auth failed"}',
];
const workerBundle = await build({ entryPoints: ['src/components/workers/jsonRepairDiff.worker.ts'], bundle: true, write: false, format: 'iife', platform: 'browser' });
function repairDiffWorker() {
    const messages = [], self = { postMessage(message) { messages.push(message); } };
    runInNewContext(workerBundle.outputFiles[0].text, { self });
    return data => { self.onmessage({ data }); return JSON.parse(JSON.stringify(messages.at(-1))); };
}

test('repair Diff worker aligns NDJSON with added array brackets and highlights only the added comma', () => {
    const send = repairDiffWorker();
    const right = ['[', logLines[0] + ',', logLines[1], ']'];
    const { changes, navigationChanges } = send({ type: 'compare', left: logLines, right });
    assert.equal(changes.length, 3);
    assert.equal(navigationChanges.length, 2, 'alignment must not inflate the number of contiguous differences');
    assert.deepEqual(navigationChanges, engine.computeLineDiff(logLines, right, { exact: true }));
    assert.deepEqual(changes[1], { originalStartLineNumber: 1, originalEndLineNumber: 1, modifiedStartLineNumber: 2, modifiedEndLineNumber: 2 });
    const inlineChanged = engine.computeInlineDiff(logLines[0], right[1]);
    assert.ok(inlineChanged);
    assert.deepEqual(inlineChanged.leftSegments, []);
    assert.deepEqual(inlineChanged.rightSegments, [{ startCol: logLines[0].length + 1, endCol: logLines[0].length + 2 }]);
    assert.equal(right[1].slice(inlineChanged.rightSegments[0].startCol - 1, inlineChanged.rightSegments[0].endCol - 1), ',');
    assert.equal(engine.computeInlineDiff(logLines[1], right[2]), null);
});

test('repair pairing handles removed leading text and preserves unrelated replacements as a block', () => {
    const left = ['test', logLines[0]], right = [logLines[0] + ','];
    const refined = engine.refineRepairLineChanges(left, right, engine.computeLineDiff(left, right, { exact: true }));
    assert.equal(refined.length, 2);
    assert.equal(refined[0].modifiedEndLineNumber, 0);
    assert.deepEqual(refined[1], { originalStartLineNumber: 2, originalEndLineNumber: 2, modifiedStartLineNumber: 1, modifiedEndLineNumber: 1 });
    const unrelatedLeft = ['alpha', 'bravo'], unrelatedRight = ['delta', 'echo', 'foxtrot'];
    const changes = engine.computeLineDiff(unrelatedLeft, unrelatedRight, { exact: true });
    assert.deepEqual(engine.refineRepairLineChanges(unrelatedLeft, unrelatedRight, changes), changes);
});

test('refined repair changes align multiple changed blocks cleanly for viewport inline markers', () => {
    const left = ['{"a":1}', '{"unchanged":true}', '{"b":2}'];
    const right = ['[', left[0] + ',', left[1], left[2] + ',', ']'];
    const send = repairDiffWorker();
    const comparison = send({ type: 'compare', left, right });
    assert.equal(comparison.navigationChanges.length, 2);
    assert.deepEqual(
        comparison.changes.filter((c) => c.originalEndLineNumber >= c.originalStartLineNumber && c.modifiedEndLineNumber >= c.modifiedStartLineNumber),
        [
            { originalStartLineNumber: 1, originalEndLineNumber: 1, modifiedStartLineNumber: 2, modifiedEndLineNumber: 2 },
            { originalStartLineNumber: 3, originalEndLineNumber: 3, modifiedStartLineNumber: 4, modifiedEndLineNumber: 4 },
        ],
    );
    const pairs = collectVisibleInlinePairs(comparison.changes, { startLine: 1, endLine: left.length }, { startLine: 1, endLine: right.length });
    assert.deepEqual(pairs, [
        { leftLine: 1, rightLine: 2 },
        { leftLine: 3, rightLine: 4 },
    ]);
    assert.deepEqual(
        pairs.map(({ leftLine, rightLine }) => {
            const inline = engine.computeInlineDiff(left[leftLine - 1], right[rightLine - 1]);
            return right[rightLine - 1].slice(inline.rightSegments[0].startCol - 1, inline.rightSegments[0].endCol - 1);
        }),
        [',', ','],
    );
    const identical = send({ type: 'compare', left, right: left });
    assert.deepEqual(identical.changes, []);
    assert.deepEqual(identical.navigationChanges, []);
});

test('refined repair blocks still reconstruct all modified text without mutating the input changes', () => {
    for (let size = 1; size <= 30; size++) {
        const left = Array.from({ length: size }, (_, id) => JSON.stringify({ id, message: `message-${id}`, emoji: '🙂' }));
        const right = ['[', ...left.filter((_, i) => i % 5 !== 3).map((line, i) => '  ' + line.replace('message-', i % 4 ? 'message-' : 'repaired-') + ','), ']'];
        const changes = engine.computeLineDiff(left, right, { exact: true });
        const before = structuredClone(changes);
        const refined = engine.refineRepairLineChanges(left, right, changes);
        const reconstructed = [], previous = { left: 0, right: 0 };
        for (const change of refined) {
            const leftStart = change.originalStartLineNumber - 1, rightStart = change.modifiedStartLineNumber - 1;
            assert(leftStart >= previous.left && rightStart >= previous.right);
            assert.deepEqual(left.slice(previous.left, leftStart), right.slice(previous.right, rightStart));
            reconstructed.push(...left.slice(previous.left, leftStart), ...right.slice(rightStart, change.modifiedEndLineNumber));
            previous.left = change.originalEndLineNumber; previous.right = change.modifiedEndLineNumber;
        }
        reconstructed.push(...left.slice(previous.left));
        assert.deepEqual(reconstructed, right);
        assert.deepEqual(changes, before);
    }
});

test('million-character lines retain precise inline markers for commas and Unicode replacements', () => {
    const line = JSON.stringify({ message: 'x'.repeat(1_000_000), emoji: '🙂' });
    assert.deepEqual(engine.computeInlineDiff(line, line + ',').rightSegments, [{ startCol: line.length + 1, endCol: line.length + 2 }]);
    const right = line.replace('🙂', '🚀');
    const inline = engine.computeInlineDiff(line, right);
    assert(!inline.tooLarge);
    const segment = inline.rightSegments[0];
    assert.equal(right.slice(segment.startCol - 1, segment.endCol - 1), '🚀');
});

test('complex inline differences fall back to a bounded changed window', () => {
    // 60k-char window with sparse edits stays within the 100k limit and highlights exact edits
    const sparseLeft = 'A' + 'x'.repeat(29_998) + 'A';
    const sparseRight = 'B' + 'x'.repeat(29_998) + 'B';
    const sparseInline = engine.computeInlineDiff(sparseLeft, sparseRight);
    assert.equal(sparseInline.tooLarge, false);
    assert.equal(sparseInline.leftSegments.length, 2);
    assert.equal(sparseInline.rightSegments.length, 2);

    // Dense differences exceeding maxEditLength (6000/20000) or 100k window budget highlight the whole changed span safely
    for (const length of [6000, 20000, 60000]) {
        const left = 'prefix:' + 'a'.repeat(length) + ':suffix', right = 'prefix:' + 'b'.repeat(length) + ':suffix';
        const inline = engine.computeInlineDiff(left, right);
        assert(inline.tooLarge);
        assert.deepEqual(inline.leftSegments, [{ startCol: 8, endCol: length + 8 }]);
        assert.deepEqual(inline.rightSegments, [{ startCol: 8, endCol: length + 8 }]);
    }
});

test('large NDJSON uses paired blocks and computes inline markers only in the requested viewport', () => {
    const left = Array.from({ length: 10000 }, (_, id) => JSON.stringify({ id, message: `message-${id}` }));
    const right = ['[', ...left.map((line, i) => line + (i < left.length - 1 ? ',' : '')), ']'];
    const send = repairDiffWorker();
    const result = send({ type: 'compare', left, right });
    assert.equal(result.type, 'changes');
    assert.equal(result.changes.length, 3);
    assert.equal(result.navigationChanges.length, 2);
    const pairs = collectVisibleInlinePairs(result.changes, { startLine: 4999, endLine: 5009 }, { startLine: 5000, endLine: 5010 });
    assert.equal(pairs.length, 11);
    for (const pair of pairs) {
        assert.equal(pair.rightLine - pair.leftLine, 1);
        const inline = engine.computeInlineDiff(left[pair.leftLine - 1], right[pair.rightLine - 1]);
        assert.ok(inline);
        assert.equal(inline.rightSegments.length, 1);
        const segment = inline.rightSegments[0];
        assert.equal(right[pair.rightLine - 1].slice(segment.startCol - 1, segment.endCol - 1), ',');
    }
});

test('large equal-length, anchor-based unequal, and repeating-object diffs avoid O(N^2) stalls', () => {
    // 1. Large equal-length single-line replacement fast path (20k lines, 500 modified createdAt lines)
    const eqLeft = [];
    const eqRight = [];
    for (let i = 0; i < 4000; i++) {
        eqLeft.push('  {', `    "id": ${i},`, '    "createdAt": "2024-01-01",', '    "status": "ok"', '  },');
        const nextCreatedAt = i % 8 === 0 ? '    "createdAt": "***",' : '    "createdAt": "2024-01-01",';
        eqRight.push('  {', `    "id": ${i},`, nextCreatedAt, '    "status": "ok"', '  },');
    }
    const eqChanges = engine.computeLineDiff(eqLeft, eqRight, { exact: true });
    assert.equal(eqChanges.length, 500);
    assert.equal(eqChanges[0].originalStartLineNumber, 3);
    assert.equal(eqChanges[0].originalEndLineNumber, 3);

    // 2. Large unequal-length diff with unique anchors (Patience LIS path, 500 deleted lines)
    const unLeft = [];
    const unRight = [];
    for (let i = 0; i < 4000; i++) {
        unLeft.push('  {', `    "id": ${i},`, '    "createdAt": "2024-01-01",', '    "status": "ok"', '  },');
        unRight.push('  {', `    "id": ${i},`);
        if (i % 8 !== 0) unRight.push('    "createdAt": "2024-01-01",');
        unRight.push('    "status": "ok"', '  },');
    }
    const unChanges = engine.computeLineDiff(unLeft, unRight, { exact: true });
    assert.equal(unChanges.length, 500);
    for (const c of unChanges) {
        assert.equal(c.originalEndLineNumber, c.originalStartLineNumber);
        assert.equal(c.modifiedEndLineNumber, c.modifiedStartLineNumber - 1);
    }

    // 3. Large repeating-object diff with ZERO unique lines + deletions (greedy lookahead sync fallback)
    const repLeft = [];
    const repRight = [];
    for (let i = 0; i < 5000; i++) {
        repLeft.push('  {', '    "same": true,', '    "drop": "yes",', '    "tail": 1', '  },');
        repRight.push('  {', '    "same": true,');
        if (i % 10 !== 0) repRight.push('    "drop": "yes",');
        repRight.push('    "tail": 1', '  },');
    }
    const repChanges = engine.computeLineDiff(repLeft, repRight, { exact: true });
    assert.equal(repChanges.length, 500);
    for (const c of repChanges) {
        assert.equal(c.originalEndLineNumber, c.originalStartLineNumber);
        assert.equal(c.modifiedEndLineNumber, c.modifiedStartLineNumber - 1);
    }
});

test('empty editor pane does not match trailing newline of a multi-line file in normal diff', () => {
    assert.deepEqual(engine.computeLineDiff(['{', '  "a": 1', '}', ''], ['']), [{
        originalStartLineNumber: 1,
        originalEndLineNumber: 4,
        modifiedStartLineNumber: 1,
        modifiedEndLineNumber: 1,
    }]);
    assert.deepEqual(engine.computeLineDiff([''], ['{', '  "a": 1', '}', '']), [{
        originalStartLineNumber: 1,
        originalEndLineNumber: 1,
        modifiedStartLineNumber: 1,
        modifiedEndLineNumber: 4,
    }]);
    assert.deepEqual(engine.computeLineDiff(['\t  '], ['']), []);
    assert.deepEqual(engine.computeLineDiff(['{', '  "a": 1', '}', ''], [''], { exact: true }), [{
        originalStartLineNumber: 1,
        originalEndLineNumber: 3,
        modifiedStartLineNumber: 1,
        modifiedEndLineNumber: 0,
    }]);
});
