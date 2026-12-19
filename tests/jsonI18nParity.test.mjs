import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { parse } from '@vue/compiler-sfc';
import { build } from 'esbuild';

const bundled = await build({
    stdin: {
        resolveDir: process.cwd(),
        loader: 'ts',
        contents: `
            export { SETTINGS_TXT_ZH } from './src/components/utils/i18n/workbenchZh';
            export { SETTINGS_TXT_EN } from './src/components/utils/i18n/workbenchEn';
            export { SETTINGS_SECTION_TXT_ZH, SETTINGS_SECTION_TXT_EN } from './src/components/utils/i18n/settings';
            export { MASK_TXT_ZH, MASK_TXT_EN } from './src/components/utils/i18n/dataMasking';
            export { TIPS_DIALOG_TXT_ZH, TIPS_DIALOG_TXT_EN, TIP_VISUAL_TXT_ZH, TIP_VISUAL_TXT_EN } from './src/components/utils/i18n/tips';
            export { EMPTY_STATE_TXT_ZH, EMPTY_STATE_TXT_EN, SKELETON_CHROME_TXT_ZH, SKELETON_CHROME_TXT_EN } from './src/components/utils/i18n/emptyState';
            export { FLOATING_ACTIONS_TXT_ZH, FLOATING_ACTIONS_TXT_EN } from './src/components/utils/i18n/floatingActions';
        `,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
});

const mod = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const dictionaryPairs = [
    ['SETTINGS_TXT', mod.SETTINGS_TXT_ZH, mod.SETTINGS_TXT_EN],
    ['SETTINGS_SECTION_TXT', mod.SETTINGS_SECTION_TXT_ZH, mod.SETTINGS_SECTION_TXT_EN],
    ['MASK_TXT', mod.MASK_TXT_ZH, mod.MASK_TXT_EN],
    ['TIPS_DIALOG_TXT', mod.TIPS_DIALOG_TXT_ZH, mod.TIPS_DIALOG_TXT_EN],
    ['TIP_VISUAL_TXT', mod.TIP_VISUAL_TXT_ZH, mod.TIP_VISUAL_TXT_EN],
    ['EMPTY_STATE_TXT', mod.EMPTY_STATE_TXT_ZH, mod.EMPTY_STATE_TXT_EN],
    ['SKELETON_CHROME_TXT', mod.SKELETON_CHROME_TXT_ZH, mod.SKELETON_CHROME_TXT_EN],
    ['FLOATING_ACTIONS_TXT', mod.FLOATING_ACTIONS_TXT_ZH, mod.FLOATING_ACTIONS_TXT_EN],
];

test('all bilingual dictionary pairs share identical keys, types, and formatter arity', () => {
    for (const [name, zhDict, enDict] of dictionaryPairs) {
        assert.deepEqual(Object.keys(enDict).sort(), Object.keys(zhDict).sort(), `${name}: key mismatch`);
        for (const [key, zhValue] of Object.entries(zhDict)) {
            const enValue = enDict[key];
            assert.equal(typeof enValue, typeof zhValue, `${name}.${key}: type mismatch`);
            if (typeof zhValue === 'function') {
                assert.equal(enValue.length, zhValue.length, `${name}.${key}: formatter arity mismatch`);
                for (const fn of [zhValue, enValue]) {
                    const output = fn(...Array.from({ length: fn.length }, (_, i) => i + 1));
                    assert.equal(typeof output, 'string', `${name}.${key}: formatter must return a string`);
                    assert.ok(output.trim().length > 0, `${name}.${key}: formatter returned empty string`);
                }
            } else {
                assert.equal(typeof zhValue, 'string', `${name}.${key}: expected string`);
                assert.ok(zhValue.trim().length > 0, `${name}.${key} (zh): empty string`);
                assert.ok(enValue.trim().length > 0, `${name}.${key} (en): empty string`);
            }
        }
    }
});

function walkVueFiles(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkVueFiles(full, out);
        else if (entry.name.endsWith('.vue')) out.push(full);
    }
    return out;
}

test('Vue component templates contain no unreviewed hardcoded CJK copy', () => {
    const cjkPattern = /[\u4e00-\u9fff]/;
    const violations = [];
    for (const file of walkVueFiles('src/components')) {
        const normalized = file.replaceAll('\\', '/');
        if (normalized === 'src/components/SmallScreenNotice.vue') continue;
        const source = readFileSync(file, 'utf8');
        const { descriptor } = parse(source, { filename: file });
        let template = (descriptor.template?.content ?? '').replace(/<!--[\s\S]*?-->/g, '');
        if (normalized === 'src/components/dialogs/SettingsDialog.vue') {
            template = template.replace('<el-radio value="zh" border>简体中文</el-radio>', '');
        }
        for (const [index, line] of template.split('\n').entries()) {
            if (cjkPattern.test(line)) {
                violations.push(`${normalized}:${index + 1}: ${line.trim()}`);
            }
        }
    }
    assert.deepEqual(violations, []);
});
