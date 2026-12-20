import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../..');
const manifestPath = path.join(root, 'public/manifest.json');
const localeCodes = ['en', 'zh_CN'];

test('manifest configures default_locale and references i18n message keys cleanly', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.default_locale, 'en');
    assert.equal(manifest.name, '__MSG_extName__');
    assert.equal(manifest.description, '__MSG_extDescription__');
    assert.equal(manifest.action?.default_title, '__MSG_actionTitle__');
});

test('all _locales message catalogs define required keys within Chrome Web Store limits', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const referencedKeys = [...JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_]+)__/g)]
        .map(match => match[1]);
    assert.deepEqual([...new Set(referencedKeys)].sort(), ['actionTitle', 'extDescription', 'extName']);

    for (const locale of localeCodes) {
        const catalogPath = path.join(root, 'public/_locales', locale, 'messages.json');
        assert.equal(fs.existsSync(catalogPath), true, `Missing locale catalog: ${catalogPath}`);
        const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
        for (const key of referencedKeys) {
            const message = catalog[key]?.message;
            assert.equal(typeof message, 'string', `${locale}.${key}.message must be a string`);
            assert.ok(message.trim().length > 0, `${locale}.${key}.message must be non-empty`);
        }
        assert.ok(catalog.extName.message.length <= 75, `${locale}.extName exceeds 75 chars (${catalog.extName.message.length})`);
        assert.ok(catalog.extDescription.message.length <= 132, `${locale}.extDescription exceeds 132 chars (${catalog.extDescription.message.length})`);
    }
});
