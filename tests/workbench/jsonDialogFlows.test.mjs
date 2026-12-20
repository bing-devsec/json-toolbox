import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

import { build } from 'esbuild';
import { effectScope, nextTick } from 'vue';

import { resolveMaskingValidationErrorMessage } from '../../src/components/dialogs/masking/dataMaskingDialogHelpers.ts';
import { vueDeclarations } from '../helpers/vueDeclarations.mjs';

const engineBundle = await build({ entryPoints: ['src/utils/masking/jsonMaskingCodec.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const codec = await import(`data:text/javascript;base64,${Buffer.from(engineBundle.outputFiles[0].text).toString('base64')}`);
const maskingEngineBundle = await build({ entryPoints: ['src/utils/masking/maskingEngine.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const maskingEngine = await import(`data:text/javascript;base64,${Buffer.from(maskingEngineBundle.outputFiles[0].text).toString('base64')}`);
const maskingWorkerBundle = await build({ entryPoints: ['src/utils/masking/maskingWorkerClient.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const maskingWorker = await import(`data:text/javascript;base64,${Buffer.from(maskingWorkerBundle.outputFiles[0].text).toString('base64')}`);
const ref = value => ({ value });

test('actual masking flow retains untouched high precision, forged markers, Unicode and __proto__', async () => {
    const masked = [], errors = [];
    const source = '{"id":9007199254740993,"price":1.2300,"literal":"\\uE000HPN:1.2:HPN\\uE000","escaped":"\\u4E2D","__proto__":{"keep":true},"password":"secret"}';
    const ctx = {
        ...codec,
        ...maskingEngine,
        ...maskingWorker,
        saveLastMaskingRule() {},
        resolveMaskingValidationErrorMessage,
        props: { jsonData: source },
        currentRule: ref({ name: '', fieldPaths: [{ fieldPath: 'password', strategy: 'fixed', fixedValue: '***' }] }),
        applying: ref(false),
        maskTxt: ref({ defaultMaskedValue: '[MASKED]', msgMaskFail: String, msgUnknownError: 'unknown' }),
        emit: (_event, value) => masked.push(value),
        handleDialogClose() {},
        showMessageSuccess() {},
        showMessageWarning: value => errors.push(value),
        showMessageError: value => errors.push(value),
    };
    const names = ['activeMaskingTask', 'cancelActiveMaskingTask', 'confirmApply'];
    const { confirmApply } = await vueDeclarations('src/components/dialogs/masking/DataMaskingDialog.vue', names, ctx);
    await confirmApply();
    assert.deepEqual(errors, []);
    assert.equal(masked.length, 1);
    const result = masked[0];
    assert(result.includes('9007199254740993'));
    assert(result.includes('1.2300'));
    assert(result.includes('\\u4E2D'));
    const parsed = JSON.parse(result);
    assert.equal(parsed.password, '***');
    assert.equal(parsed.literal, '\uE000HPN:1.2:HPN\uE000');
    assert.equal(parsed.__proto__.keep, true);
});

test('masking autocomplete allows 5th union branch, blocks 6th, and supports >10MiB streaming schema up to 100MiB', async t => {
    const require = createRequire(import.meta.url);
    const bundle = await build({
        stdin: {
            contents: `export { useMaskingFieldPathAutocomplete, AUTOCOMPLETE_MAX_SOURCE_CHARS, AUTOCOMPLETE_HARD_MAX_SOURCE_CHARS } from './src/components/dialogs/masking/useMaskingFieldPathAutocomplete';`,
            resolveDir: process.cwd(),
            loader: 'ts',
        },
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        external: ['vue'],
    });
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, mod, mod.exports);

    const scope = effectScope();
    t.after(() => scope.stop());
    const sourceRef = { value: '{"a":1,"b":2,"c":3,"d":4,"e":5}' };
    const currentRule = { value: { name: '', fieldPaths: [{ id: 'fp-1', fieldPath: 'a | b | c | d | ', strategy: 'fixed' }] } };
    const api = scope.run(() => mod.exports.useMaskingFieldPathAutocomplete(() => sourceRef.value, currentRule));

    api.handleFieldPathInput('a | b | c | d | ', 0);
    currentRule.value.fieldPaths[0].fieldPath = 'a | b | c | d | e';
    api.handleFieldPathInput('a | b | c | d | e', 0);
    await nextTick();
    assert.equal(currentRule.value.fieldPaths[0].fieldPath, 'a | b | c | d | e');

    currentRule.value.fieldPaths[0].fieldPath = 'a | b | c | d | e | ';
    api.handleFieldPathInput('a | b | c | d | e | ', 0);
    await nextTick();
    assert.equal(currentRule.value.fieldPaths[0].fieldPath, 'a | b | c | d | e');

    sourceRef.value = `{"x":"${'0'.repeat(mod.exports.AUTOCOMPLETE_MAX_SOURCE_CHARS + 10)}","users":[{"email":"a@b.com"}]}`;
    const received = await new Promise((resolve) => {
        api.queryFieldPaths('', resolve);
    });
    assert.deepEqual(received, [
        { value: 'users[*]', type: 'array-wildcard', itemCount: 1 },
        { value: 'x', type: 'exact' },
    ]);

    sourceRef.value = { length: mod.exports.AUTOCOMPLETE_HARD_MAX_SOURCE_CHARS + 10, trim: () => 'x' };
    let overHard = null;
    api.queryFieldPaths('', items => { overHard = items; });
    assert.deepEqual(overHard, []);
});
