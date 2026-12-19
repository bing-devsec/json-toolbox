import assert from 'node:assert/strict';
import test from 'node:test';

import { bundleModule } from '../scripts/compare-json-repair.mjs';

const engine = await bundleModule('src/components/utils/masking/maskingEngine.ts');
const storageMod = await bundleModule('src/components/utils/masking/ruleStorage.ts');
const autocomplete = await bundleModule('src/components/utils/masking/pathAutocomplete.ts');
const workerClient = await bundleModule('src/components/utils/masking/maskingWorkerClient.ts');
const { getRuntimeJsonComplexityThresholds } = await bundleModule('src/components/utils/jsonComplexity.ts');

const makeMemoryStorage = (initial = {}) => {
    const map = new Map(Object.entries(initial));
    return {
        get length() { return map.size; },
        clear() { map.clear(); },
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        key(i) { return Array.from(map.keys())[i] ?? null; },
        removeItem(k) { map.delete(k); },
        setItem(k, v) { map.set(k, String(v)); },
    };
};

test('core path matching semantics and recursive vs direct nesting behave as documented', () => {
    const sample = {
        name: 'rootName',
        password: 'rootSecret',
        user: { name: 'Alice', password: 'pw', phone: '13800138000' },
        userInfo: { name: 'InfoName' },
        tags: ['t1', 't2', { keep: 'obj' }],
        menus: [
            {
                name: 'L1',
                children: [
                    { name: 'L2', children: [{ name: 'L3' }] },
                ],
            },
        ],
    };

    const bareName = engine.executeJsonMasking(
        JSON.stringify(sample),
        [{ name: '', fieldPaths: [{ fieldPath: 'name', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    const bareData = JSON.parse(bareName.maskedJson);
    assert.equal(bareData.name, '***');
    assert.equal(bareData.user.name, 'Alice');
    assert.equal(bareData.menus[0].name, 'L1');
    assert.equal(bareName.maskedCount, 1);

    const deepPw = engine.executeJsonMasking(
        JSON.stringify(sample),
        [{ name: '', fieldPaths: [{ fieldPath: '*.password', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    const deepPwData = JSON.parse(deepPw.maskedJson);
    assert.equal(deepPwData.password, 'rootSecret');
    assert.equal(deepPwData.user.password, '***');
    assert.equal(deepPw.maskedCount, 1);

    const trailingArr = engine.executeJsonMasking(
        JSON.stringify(sample),
        [{ name: '', fieldPaths: [{ fieldPath: 'tags[*]', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    assert.deepEqual(JSON.parse(trailingArr.maskedJson).tags, ['***', '***', { keep: 'obj' }]);
    assert.equal(trailingArr.maskedCount, 2);

    const treeAll = engine.executeJsonMasking(
        JSON.stringify(sample),
        [{ name: '', fieldPaths: [{ fieldPath: 'menus[*]*.name', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    const treeAllData = JSON.parse(treeAll.maskedJson);
    assert.equal(treeAllData.menus[0].name, '***');
    assert.equal(treeAllData.menus[0].children[0].name, '***');
    assert.equal(treeAllData.menus[0].children[0].children[0].name, '***');
    assert.equal(treeAllData.user.name, 'Alice');
    assert.equal(treeAllData.userInfo.name, 'InfoName');
    assert.equal(treeAll.maskedCount, 3);

    const treeDeep = engine.executeJsonMasking(
        JSON.stringify(sample),
        [{ name: '', fieldPaths: [{ fieldPath: 'menus[*].*.name', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    const treeDeepData = JSON.parse(treeDeep.maskedJson);
    assert.equal(treeDeepData.menus[0].name, 'L1');
    assert.equal(treeDeepData.menus[0].children[0].name, '***');
    assert.equal(treeDeepData.menus[0].children[0].children[0].name, '***');
    assert.equal(treeDeep.maskedCount, 2);
});

test('bottom field path wins priority and union deduplicates matches', () => {
    const source = JSON.stringify({ password: 'root', user: { password: 'nested', email: 'a@b.com' } });
    const rule = {
        name: 'priority',
        fieldPaths: [
            { fieldPath: 'password | *.password', strategy: 'fixed', fixedValue: 'LOW' },
            { fieldPath: 'user.password', strategy: 'fixed', fixedValue: 'HIGH' },
        ],
    };
    const res = engine.executeJsonMasking(source, [rule], { defaultMaskedValue: '[MASKED]' });
    const parsed = JSON.parse(res.maskedJson);
    assert.equal(parsed.password, 'LOW');
    assert.equal(parsed.user.password, 'HIGH');
    assert.equal(res.maskedCount, 2);
});

test('bugfix: array branch supports union (|) and escaped regex chars, and remove omits elements cleanly', () => {
    const rootArr = engine.executeJsonMasking(
        JSON.stringify(['s0', 's1', 's2']),
        [{ name: '', fieldPaths: [{ fieldPath: '[0] | [2]', strategy: 'remove' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    assert.deepEqual(JSON.parse(rootArr.maskedJson), ['s1']);
    assert.equal(rootArr.maskedCount, 2);

    const trailingRemove = engine.executeJsonMasking(
        JSON.stringify({ tags: ['drop1', 'drop2', { keep: true }] }),
        [{ name: '', fieldPaths: [{ fieldPath: 'tags[*]', strategy: 'remove' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    assert.deepEqual(JSON.parse(trailingRemove.maskedJson).tags, [{ keep: true }]);
    assert.equal(trailingRemove.maskedCount, 2);

    const escapedKey = engine.executeJsonMasking(
        JSON.stringify({ 'a+b': ['k0', 'k1'], aab: ['x0'] }),
        [{ name: '', fieldPaths: [{ fieldPath: 'a+b[*]', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    const parsedEscaped = JSON.parse(escapedKey.maskedJson);
    assert.deepEqual(parsedEscaped['a+b'], ['***', '***']);
    assert.deepEqual(parsedEscaped.aab, ['x0']);
    assert.equal(escapedKey.maskedCount, 2);
});

test('bugfix: validateMaskingRule catches invalid paths during Apply (requireName=false)', () => {
    assert.equal(
        engine.validateMaskingRule({ name: '', fieldPaths: [{ fieldPath: 'items.[0].name', strategy: 'fixed' }] }, { requireName: false }).valid,
        false,
    );
    assert.equal(
        engine.validateMaskingRule({ name: '', fieldPaths: [{ fieldPath: 'a | items.[1]', strategy: 'fixed' }] }, { requireName: false }).valid,
        false,
    );
    assert.equal(
        engine.validateMaskingRule(
            {
                name: '',
                fieldPaths: [
                    { fieldPath: 'users[*].email', strategy: 'fixed', fixedValue: '***' },
                    { fieldPath: '', strategy: 'fixed', fixedValue: '***' },
                ],
            },
            { requireName: false },
        ).valid,
        true,
    );
});

test('bugfix: partial masking with numeric maskChar preserves >53-bit precision integers', () => {
    const source = '{"snowflake":9007199254740993123,"normal":13800138000}';
    const res = engine.executeJsonMasking(
        source,
        [
            {
                name: '',
                fieldPaths: [
                    { fieldPath: 'snowflake', strategy: 'partial', prefixLength: 3, suffixLength: 4, maskChar: '0' },
                    { fieldPath: 'normal', strategy: 'partial', prefixLength: 3, suffixLength: 4, maskChar: '*' },
                ],
            },
        ],
        { defaultMaskedValue: '[MASKED]' },
    );
    assert.ok(res.maskedJson.includes('"snowflake": 9000000000000003123'), res.maskedJson);
    assert.ok(res.maskedJson.includes('"normal": "138****8000"'), res.maskedJson);
});

test('reorderFieldPaths and ruleStorage draft persistence work safely and drop non-array invalid entries', () => {
    const reordered = engine.reorderFieldPaths(['A', 'B', 'C'], 0, 2);
    assert.deepEqual(reordered, ['B', 'A', 'C']);
    assert.deepEqual(engine.reorderFieldPaths(['A', 'B', 'C'], 2, 0), ['C', 'A', 'B']);
    assert.deepEqual(engine.reorderFieldPaths(['A', 'B', 'C'], 1, 1), ['A', 'B', 'C']);

    const storage = makeMemoryStorage();
    const blank = storageMod.loadLastMaskingRule(storage);
    assert.equal(storageMod.isBlankMaskingRule(blank), true);

    const draft = {
        name: 'MyDraft',
        fieldPaths: [
            { id: 'temp-1', fieldPath: 'user.phone', strategy: 'partial', prefixLength: 3, suffixLength: 4, maskChar: '*' },
            { id: 'temp-2', fieldPath: 'user.token', strategy: 'remove' },
        ],
        isSaved: false,
    };
    storageMod.saveLastMaskingRule(draft, storage);
    const restored = storageMod.loadLastMaskingRule(storage);
    assert.equal(restored.name, 'MyDraft');
    assert.equal(restored.fieldPaths.length, 2);
    assert.equal(restored.fieldPaths[0].fieldPath, 'user.phone');
    assert.equal(restored.fieldPaths[1].strategy, 'remove');
    assert.ok(restored.fieldPaths[0].id);

    storageMod.clearLastMaskingRule(storage);
    assert.equal(storageMod.isBlankMaskingRule(storageMod.loadLastMaskingRule(storage)), true);

    const broken = makeMemoryStorage({ [storageMod.LAST_RULE_STORAGE_KEY]: '{broken' });
    assert.equal(storageMod.isBlankMaskingRule(storageMod.loadLastMaskingRule(broken)), true);

    // Invalid stored items are sanitized without legacy migration bloat
    const malformedStorage = makeMemoryStorage({
        [storageMod.SAVED_RULES_STORAGE_KEY]: JSON.stringify(['bad', { name: 'ok', fieldPaths: [{ fieldPath: 'password', strategy: 'fixed', fixedValue: '***' }] }]),
    });
    const loaded = storageMod.loadSavedRules(malformedStorage);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].name, 'ok');
    assert.equal(loaded[0].fieldPaths[0].fieldPath, 'password');
});

test('pathAutocomplete supports standard JSON, JSON5 comments, and union (|) suggestions lazily', () => {
    const tree = autocomplete.parseJsonForAutocomplete("{ /* comment */ user: { email: 'a@b.com', phones: ['1'] } }");
    assert.deepEqual(
        autocomplete.resolvePathSuggestions(tree, 'user.').map((s) => s.value),
        ['email', 'phones[*]'],
    );
    assert.deepEqual(
        autocomplete.resolvePathSuggestions(tree, 'password | user.p').map((s) => s.value),
        ['phones[*]'],
    );
});

test('maskingWorkerClient runs small inputs asynchronously, dispatches large inputs to Worker, and supports cancel()', async () => {
    const smallResult = await workerClient.startMaskingTask(
        '{"secret":"123456"}',
        [{ name: '', fieldPaths: [{ fieldPath: 'secret', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    ).promise;
    assert.equal(JSON.parse(smallResult.maskedJson).secret, '***');
    assert.equal(smallResult.maskedCount, 1);

    const cancelledTask = workerClient.startMaskingTask(
        '{"secret":"123456"}',
        [{ name: '', fieldPaths: [{ fieldPath: 'secret', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    cancelledTask.cancel();
    await assert.rejects(cancelledTask.promise, { name: 'AbortError' });

    const originalWorker = globalThis.Worker;
    globalThis.Worker = class MockWorker {};
    try {
        let terminated = false;
        let posted = null;
        const largeInput = JSON.stringify({ pad: 'x'.repeat(getRuntimeJsonComplexityThresholds().wrappedResizeDeferChars + 16), secret: 'v' });
        const mockPromise = workerClient.startMaskingTask(
            largeInput,
            [{ name: '', fieldPaths: [{ fieldPath: 'secret', strategy: 'fixed', fixedValue: '***' }] }],
            { defaultMaskedValue: '[MASKED]' },
            () => {
                const w = {
                    onmessage: null,
                    onerror: null,
                    onmessageerror: null,
                    postMessage(payload) {
                        posted = payload;
                        queueMicrotask(() => {
                            w.onmessage?.({
                                data: { type: 'success', maskedJson: '{"secret":"***"}', originalJson: '{"secret":"v"}', maskedCount: 1 },
                            });
                        });
                    },
                    terminate() { terminated = true; },
                };
                return w;
            },
        ).promise;

        const workerRes = await mockPromise;
        assert.ok(posted);
        assert.equal(posted.rules[0].fieldPaths[0].fieldPath, 'secret');
        assert.equal(terminated, true);
        assert.equal(workerRes.maskedCount, 1);
    } finally {
        if (originalWorker === undefined) delete globalThis.Worker;
        else globalThis.Worker = originalWorker;
    }
});

test('precompiled masking scales smoothly on 10,000 items with multiple wildcard/union rules', () => {
    const items = Array.from({ length: 10000 }, (_, i) => ({
        id: i,
        password: `pw-${i}`,
        profile: { phone: `1380000${String(i).padStart(4, '0')}`, email: `u${i}@example.com` },
    }));
    const start = performance.now();
    const res = engine.executeJsonMasking(
        JSON.stringify({ items }),
        [
            {
                name: 'perf',
                fieldPaths: [
                    { fieldPath: 'items[*].password', strategy: 'fixed', fixedValue: '***' },
                    { fieldPath: '*phone* | *email*', strategy: 'partial', prefixLength: 3, suffixLength: 2, maskChar: '*' },
                    { fieldPath: 'items[*].id', strategy: 'fixed', fixedValue: '0' },
                ],
            },
        ],
        { defaultMaskedValue: '[MASKED]' },
    );
    const elapsedMs = performance.now() - start;
    assert.equal(res.maskedCount, 40000);
    assert.ok(elapsedMs < 3000, `Expected < 3000ms for 10k items, got ${elapsedMs.toFixed(1)}ms`);
});

test('last rule drafts default to sessionStorage (per-tab) while saved rules default to localStorage', t => {
    const session = makeMemoryStorage();
    const local = makeMemoryStorage();
    const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const prevLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    t.after(() => {
        if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession);
        else delete globalThis.sessionStorage;
        if (prevLocal) Object.defineProperty(globalThis, 'localStorage', prevLocal);
        else delete globalThis.localStorage;
    });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: session });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });

    storageMod.saveLastMaskingRule({
        name: 'tab-draft',
        fieldPaths: [{ fieldPath: 'secret', strategy: 'fixed', fixedValue: '***' }],
    });
    assert.ok(session.getItem(storageMod.LAST_RULE_STORAGE_KEY));
    assert.equal(local.getItem(storageMod.LAST_RULE_STORAGE_KEY), null);
    assert.equal(storageMod.loadLastMaskingRule().fieldPaths[0].fieldPath, 'secret');

    storageMod.saveSavedRules([
        {
            name: 'shared-rule',
            fieldPaths: [{ fieldPath: 'password', strategy: 'remove' }],
            saveTime: '2026-12-05 07:00',
        },
    ]);
    assert.ok(local.getItem(storageMod.SAVED_RULES_STORAGE_KEY));
    assert.equal(session.getItem(storageMod.SAVED_RULES_STORAGE_KEY), null);
    assert.equal(storageMod.loadSavedRules()[0].name, 'shared-rule');

    storageMod.clearLastMaskingRule();
    assert.equal(session.getItem(storageMod.LAST_RULE_STORAGE_KEY), null);
});

test('executeJsonMasking forces multiline arrays even on inline input and preserves existing encodings', () => {
    const inlineInput = '{\n  "tags": ["a", "b"],\n  "cn": "中文",\n  "esc": "\\u4e2d",\n  "secret": "123456"\n}';
    const inlineRes = engine.executeJsonMasking(
        inlineInput,
        [{ name: 'mask', fieldPaths: [{ fieldPath: 'secret', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    assert.equal(
        inlineRes.maskedJson,
        '{\n  "tags": [\n    "a",\n    "b"\n  ],\n  "cn": "中文",\n  "esc": "\\u4e2d",\n  "secret": "***"\n}',
    );
});

test('bugfix: deep nesting (3500 levels), trailing [*] nested rules & nulls, union branch limit, and fixed/partial edge cases', () => {
    // 1. 3500-level deep nested JSON does not overflow call stack
    let deepSource = '{"secret":"top-secret"}';
    for (let i = 0; i < 3500; i++) deepSource = `{"n":${deepSource}}`;
    const deepRes = engine.executeJsonMasking(
        deepSource,
        [{ name: '', fieldPaths: [{ fieldPath: '*.secret', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    assert.equal(deepRes.maskedCount, 1);
    assert.ok(deepRes.maskedJson.includes('"secret": "***"'));
    assert.ok(!deepRes.maskedJson.includes('top-secret'));

    // 2. Trailing [*] does not skip nested rules inside object elements, and handles null items
    const trailingNested = engine.executeJsonMasking(
        JSON.stringify({ tags: ['raw', null, { password: 'p1' }, { nested: [{ password: 'p2' }] }] }),
        [{
            name: '',
            fieldPaths: [
                { fieldPath: '*.password', strategy: 'fixed', fixedValue: '***' },
                { fieldPath: 'tags[*]', strategy: 'remove' },
            ],
        }],
        { defaultMaskedValue: '[MASKED]' },
    );
    assert.deepEqual(JSON.parse(trailingNested.maskedJson).tags, [
        { password: '***' },
        { nested: [{ password: '***' }] },
    ]);
    assert.equal(trailingNested.maskedCount, 4);

    // 3. Partial on null returns defaultMaskedValue (not "n**l") & fixed on number preserves whitespace/hex as string
    const edgeRes = engine.executeJsonMasking(
        JSON.stringify({ empty: null, count: 42, code: 100 }),
        [{
            name: '',
            fieldPaths: [
                { fieldPath: 'empty', strategy: 'partial', prefixLength: 1, suffixLength: 1, maskChar: '*' },
                { fieldPath: 'count', strategy: 'fixed', fixedValue: '   ' },
                { fieldPath: 'code', strategy: 'fixed', fixedValue: '0x10' },
            ],
        }],
        { defaultMaskedValue: '[MASKED]' },
    );
    const parsedEdge = JSON.parse(edgeRes.maskedJson);
    assert.equal(parsedEdge.empty, '[MASKED]');
    assert.strictEqual(parsedEdge.count, '   ');
    assert.strictEqual(parsedEdge.code, '0x10');

    // 4. validateMaskingRule accepts 5 union branches and rejects >5
    assert.equal(
        engine.validateMaskingRule(
            { name: '', fieldPaths: [{ fieldPath: 'a | b | c | d | e', strategy: 'fixed' }] },
            { requireName: false },
        ).valid,
        true,
    );
    const tooMany = engine.validateMaskingRule(
        { name: '', fieldPaths: [{ fieldPath: 'a | b | c | d | e | f', strategy: 'fixed' }] },
        { requireName: false },
    );
    assert.equal(tooMany.valid, false);
    assert.equal(tooMany.error.code, 'fieldPathTooManyBranches');

    // 5. Literal placeholder-like key names work with wildcards without collision & detectIndentSize handles spaces/tabs
    const specialKeyRes = engine.executeJsonMasking(
        JSON.stringify({ ___STAR_WILDCARD___foo: 'secret', other: 'keep' }),
        [{ name: '', fieldPaths: [{ fieldPath: '___STAR_WILDCARD___*', strategy: 'fixed', fixedValue: '***' }] }],
        { defaultMaskedValue: '[MASKED]' },
    );
    assert.equal(JSON.parse(specialKeyRes.maskedJson).___STAR_WILDCARD___foo, '***');
    assert.equal(engine.detectIndentSize('{\n    "a": 1,\n    "b": 2\n}'), 4);
    assert.equal(engine.detectIndentSize('{\n\t"a": 1\n}'), 4);

    // 6. Array element removal preserves \uXXXX escape spelling on subsequent elements
    const arrEscapeRes = engine.executeJsonMasking(
        String.raw`{"items":["drop","\u4e2d\u6587","plain"]}`,
        [{ name: '', fieldPaths: [{ fieldPath: 'items[0]', strategy: 'remove' }] }],
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    assert.ok(arrEscapeRes.maskedJson.includes(String.raw`"\u4e2d\u6587"`), arrEscapeRes.maskedJson);
    assert.deepEqual(JSON.parse(arrEscapeRes.maskedJson).items, ['中文', 'plain']);
});
