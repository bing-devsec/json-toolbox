import assert from 'node:assert/strict';
import test from 'node:test';

import { bundleModule } from '../scripts/compare-json-repair.mjs';

const builtin = await bundleModule('src/components/utils/masking/builtinMasking.ts');
const pathAuto = await bundleModule('src/components/utils/masking/pathAutocomplete.ts');
const workerClient = await bundleModule('src/components/utils/masking/maskingWorkerClient.ts');

const ALL_FIELDS = ['phone', 'email', 'idCard', 'bankCard', 'ip', 'secret', 'token', 'dsn', 'licensePlate', 'creditCode'];
const DEFAULT_CFG = {
    fields: ALL_FIELDS,
    stringStrategy: 'smart',
    stringFixedValue: '***',
    integerStrategy: 'maskString',
};

test('builtin validators reject snowflake IDs, invalid dates/checksums, invalid IPs, times, and metadata keys', () => {
    const validJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig_val';
    const sample = {
        mobileStr: '13800138000',
        mobileIntl: '+86-13912345678',
        phoneInt: 13800138000,
        orderNoInt: 13800138000, // integer without phone key hint must stay untouched
        email: 'alice@example.com',
        validIdStr: '110101199001010015',
        invalidChecksumId: '110101199001010019',
        invalidDateId: '110101199002300010',
        snowflakeId: '182345678901234567',
        validCard: '6222020000000007',
        invalidLuhnCard: '6222020000000008',
        ipv4: '192.168.1.100',
        ipv6: '2001:db8::1',
        timeText: '12:34:56',
        badIp: '999.168.1.1',
        password: 'MySecretPassword',
        hasPassword: true,
        passwordLength: 16,
        apiKey: 'ak-123456',
        authHeader: `Bearer ${validJwt}`,
        sessionToken: 'tok_abcdef',
        tokenType: 'Bearer',
        rawJwtNote: validJwt,
        pgDsn: 'postgres://admin:123456@10.0.0.1:5432/prod',
        redisDsn: 'redis://:redis_secret@127.0.0.1:6379/0',
        goDsn: 'root:dbpass@tcp(127.0.0.1:3306)/app?charset=utf8mb4',
        kvDsn: 'Host=10.0.0.8;Username=sa;Password=sql_secret',
        normalUrl: 'https://example.com/api/v1?ok=1',
        plateFuel: '京A·12345',
        plateEv: '粤BD12345',
        badPlate: '京I12345',
        validUscc: '91110000100003962Y',
        invalidUscc: '91110000100003962X',
    };

    const res = builtin.executeBuiltinJsonMasking(
        JSON.stringify(sample),
        DEFAULT_CFG,
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    const out = JSON.parse(res.maskedJson);

    assert.equal(out.mobileStr, '138****8000');
    assert.equal(out.mobileIntl, '+86-139****5678');
    assert.equal(out.phoneInt, '138****8000');
    assert.equal(out.orderNoInt, 13800138000);
    assert.equal(out.email, 'a***@example.com');
    assert.equal(out.validIdStr, '110101********0015');
    assert.equal(out.invalidChecksumId, '110101199001010019');
    assert.equal(out.invalidDateId, '110101199002300010');
    assert.equal(out.snowflakeId, '182345678901234567');
    assert.equal(out.validCard, '6222********0007');
    assert.equal(out.invalidLuhnCard, '6222020000000008');
    assert.equal(out.ipv4, '192.168.*.*');
    assert.equal(out.ipv6, '2001:db8:*:*');
    assert.equal(out.timeText, '12:34:56');
    assert.equal(out.badIp, '999.168.1.1');
    assert.equal(out.password, '******');
    assert.equal(out.hasPassword, true);
    assert.equal(out.passwordLength, 16);
    assert.equal(out.apiKey, '******');
    assert.equal(out.authHeader, 'Bearer ******');
    assert.equal(out.sessionToken, '******');
    assert.equal(out.tokenType, 'Bearer');
    assert.equal(out.rawJwtNote, '******');
    assert.equal(out.pgDsn, 'postgres://***:******@10.0.0.1:5432/prod');
    assert.equal(out.redisDsn, 'redis://:******@127.0.0.1:6379/0');
    assert.equal(out.goDsn, '***:******@tcp(127.0.0.1:3306)/app?charset=utf8mb4');
    assert.equal(out.kvDsn, 'Host=10.0.0.8;Username=***;Password=******');
    assert.equal(out.normalUrl, 'https://example.com/api/v1?ok=1');
    assert.equal(out.plateFuel, '京A***45');
    assert.equal(out.plateEv, '粤B****45');
    assert.equal(out.badPlate, '京I12345');
    assert.equal(out.validUscc, '9111**********962Y');
    assert.equal(out.invalidUscc, '91110000100003962X');
    assert.equal(res.maskedCount, 20);
});

test('builtin integer and string strategy matrix works cleanly and preserves >53-bit precision', () => {
    const raw = '{"phone":13800138000,"idCard":110101199001010015,"card":6222020000000007,"secret":987654,"email":"bob@test.org"}';

    // 1. Convert integer sensitive fields to smart masked strings (preserving >53-bit literal edges)
    const maskStrRes = builtin.executeBuiltinJsonMasking(
        raw,
        { fields: ALL_FIELDS, stringStrategy: 'smart', stringFixedValue: '***', integerStrategy: 'maskString' },
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    const parsedMaskStr = JSON.parse(maskStrRes.maskedJson);
    assert.equal(parsedMaskStr.phone, '138****8000');
    assert.equal(parsedMaskStr.idCard, '110101********0015');
    assert.equal(parsedMaskStr.card, '6222********0007');
    assert.equal(parsedMaskStr.secret, '******');
    assert.equal(parsedMaskStr.email, 'b***@test.org');

    // 2. Integer null + string smart replacement
    const nullIntRes = builtin.executeBuiltinJsonMasking(
        raw,
        { fields: ['phone', 'email'], stringStrategy: 'smart', stringFixedValue: '***', integerStrategy: 'null' },
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    const parsedNullInt = JSON.parse(nullIntRes.maskedJson);
    assert.equal(parsedNullInt.phone, null);
    assert.equal(parsedNullInt.email, 'b***@test.org');

    // 3. Integer zero + string fixed replacement
    const fixedZeroRes = builtin.executeBuiltinJsonMasking(
        raw,
        { fields: ['phone', 'email'], stringStrategy: 'fixed', stringFixedValue: '###', integerStrategy: 'zero' },
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    const parsedFixed = JSON.parse(fixedZeroRes.maskedJson);
    assert.equal(parsedFixed.phone, 0);
    assert.equal(parsedFixed.email, '###');
    assert.equal(parsedFixed.secret, 987654);

    // 4. Remove strategy preserves array \uXXXX escape spelling on remaining items
    const removeRes = builtin.executeBuiltinJsonMasking(
        String.raw`{"emails":["drop@a.com","\u4e2d\u6587"],"phone":13800138000}`,
        { fields: ['phone', 'email'], stringStrategy: 'remove', integerStrategy: 'remove' },
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    assert.ok(removeRes.maskedJson.includes(String.raw`"\u4e2d\u6587"`), removeRes.maskedJson);
    assert.deepEqual(JSON.parse(removeRes.maskedJson), { emails: ['中文'] });
});

test('scanBuiltinMaskingCounts streaming scanner accurately counts hits including 18-digit integers, JSONC comments, and skips invalid/over-limit inputs', () => {
    const sample = `{
        // comment stays supported
        "phones": ["13800138000", "13900139000"],
        "user": { "email": "a\\u0040b.com", "ip": "10.0.0.1", "password": "abc", "token": "xyz", "plate": "京A12345" },
        "id": "110101199001010015",
        "phoneInt": 13800138000,
        "idCardInt": 110101199001010015,
        "snowflake": 182345678901234567,
        "uscc": "91110000100003962Y",
        "dsn": "postgres://admin:pwd@10.0.0.1:5432/db"
    }`;
    const counts = builtin.scanBuiltinMaskingCounts(sample);
    assert.deepEqual(counts, {
        phone: 3,
        email: 1,
        idCard: 2,
        bankCard: 0,
        ip: 1,
        secret: 1,
        token: 1,
        dsn: 1,
        licensePlate: 1,
        creditCode: 1,
    });

    assert.equal(builtin.scanBuiltinMaskingCounts(sample, 10), null);
    assert.equal(builtin.scanBuiltinMaskingCounts('{"unclosed": [1, 2'), null);
});

test('sampleJsonSchemaForAutocomplete extracts bounded schema preserving total array length, object key count, and path suggestions', async () => {
    const manyRecords = Array.from({ length: 45 }, (_, i) => ({
        id: i + 1,
        profile: { email: `u${i}@example.com`, phone: '13800138000' },
    }));
    const raw = JSON.stringify({ records: manyRecords, extra: { a: 1, b: 2, c: 3 } });
    const schema = pathAuto.sampleJsonSchemaForAutocomplete(raw);

    assert.deepEqual(pathAuto.resolvePathSuggestions(schema, ''), [
        { value: 'extra', type: 'exact', keyCount: 3 },
        { value: 'records[*]', type: 'array-wildcard', itemCount: 45 },
    ]);
    assert.deepEqual(pathAuto.resolvePathSuggestions(schema, 'records[*].profile.'), [
        { value: 'email', type: 'exact' },
        { value: 'phone', type: 'exact' },
    ]);

    // Worker dispatch test for startBuiltinScanTask and startAutocompleteSchemaTask
    const originalWorker = globalThis.Worker;
    globalThis.Worker = class MockWorker {};
    try {
        const postedModes = [];
        const largeScanInput = JSON.stringify({ pad: 'x'.repeat(builtin.BUILTIN_SCAN_SYNC_MAX_CHARS + 16), email: 'a@b.com' });
        const scanRes = await workerClient.startBuiltinScanTask(largeScanInput, () => {
            const w = {
                onmessage: null,
                onerror: null,
                onmessageerror: null,
                postMessage(payload) {
                    postedModes.push(payload.mode);
                    queueMicrotask(() => {
                        w.onmessage?.({ data: { type: 'scanSuccess', counts: { phone: 0, email: 1, idCard: 0, bankCard: 0, ip: 0, secret: 0, token: 0, dsn: 0, licensePlate: 0, creditCode: 0 } } });
                    });
                },
                terminate() {},
            };
            return w;
        }).promise;
        assert.equal(scanRes.email, 1);

        const schemaRes = await workerClient.startAutocompleteSchemaTask('{"k":1}', () => {
            const w = {
                onmessage: null,
                onerror: null,
                onmessageerror: null,
                postMessage(payload) {
                    postedModes.push(payload.mode);
                    queueMicrotask(() => {
                        w.onmessage?.({ data: { type: 'schemaSuccess', schema: { __sampledSchemaObject: true, keyCount: 1, props: { k: 0 } } } });
                    });
                },
                terminate() {},
            };
            return w;
        }).promise;
        assert.deepEqual(postedModes, ['builtinScan', 'autocompleteSchema']);
        assert.deepEqual(pathAuto.resolvePathSuggestions(schemaRes, ''), [{ value: 'k', type: 'exact' }]);
    } finally {
        if (originalWorker === undefined) delete globalThis.Worker;
        else globalThis.Worker = originalWorker;
    }
});

test('builtin masking handles 3500-level deep nesting and startBuiltinMaskingTask Worker dispatch', async () => {
    let deep = '{"email":"deep@example.com"}';
    for (let i = 0; i < 3500; i++) deep = `{"n":${deep}}`;
    const deepRes = builtin.executeBuiltinJsonMasking(
        deep,
        DEFAULT_CFG,
        { defaultMaskedValue: '[MASKED]', indentSize: 2 },
    );
    assert.equal(deepRes.maskedCount, 1);
    assert.ok(deepRes.maskedJson.includes('d***@example.com'));

    const smallTask = workerClient.startBuiltinMaskingTask(
        '{"email":"alice@example.com","keep":1}',
        DEFAULT_CFG,
        { defaultMaskedValue: '[MASKED]' },
    );
    const smallOut = await smallTask.promise;
    assert.equal(JSON.parse(smallOut.maskedJson).email, 'a***@example.com');

    const cancelledTask = workerClient.startBuiltinMaskingTask(
        '{"email":"alice@example.com"}',
        DEFAULT_CFG,
        { defaultMaskedValue: '[MASKED]' },
    );
    cancelledTask.cancel();
    await assert.rejects(cancelledTask.promise, { name: 'AbortError' });

    const originalWorker = globalThis.Worker;
    globalThis.Worker = class MockWorker {};
    try {
        let posted = null;
        let terminated = false;
        const largeInput = JSON.stringify({ pad: 'x'.repeat(workerClient.MASKING_WORKER_THRESHOLD_CHARS + 16), email: 'a@b.com' });
        const workerRes = await workerClient.startBuiltinMaskingTask(
            largeInput,
            DEFAULT_CFG,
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
                                data: { type: 'success', maskedJson: '{"email":"a***@b.com"}', originalJson: '', maskedCount: 1, comparisonId: 'cid-1' },
                            });
                        });
                    },
                    terminate() { terminated = true; },
                };
                return w;
            },
        ).promise;

        assert.equal(posted.mode, 'builtin');
        assert.deepEqual(posted.builtinConfig.fields, ALL_FIELDS);
        assert.equal(terminated, true);
        assert.equal(workerRes.comparisonId, 'cid-1');
    } finally {
        if (originalWorker === undefined) delete globalThis.Worker;
        else globalThis.Worker = originalWorker;
    }
});
