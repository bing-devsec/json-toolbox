import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { importTsModule } from '../helpers/importTsModule.mjs';

// Compact snapshots captured before extracting the shared mapping. Deliberate palette
// changes should update these hashes after reviewing the complete variable-map diff.
const expected = {
    "default/light": "13c187fdff5d7d5ca905c1e74c7c65a9435dfbecc6f5f627732c8bdc4a60e312",
    "default/dark": "6c8f939c7976035a75824063684f0564f2757c30c8366291c680c8094126fc88",
    "ide/light": "0fa93cbdb8541c4c08963bc3bb051ba636f90355dab23288cfad63049aa0991a",
    "ide/dark": "7e2b7e9ff699542e20a98142c15d1dde5a9a3491cea423663c4f0f716a96ad2a",
    "glass/light": "02fc49ff0d82ad17fd63a60f74029e18fee3cf28d0689e2c55eacf145f57de61",
    "glass/dark": "acce914fff5e681d5fc50d825b928cd81149f9f530c378339eb90142707afbc0",
    "brutal/light": "a1fd8a11fffba1a8c5e16fb6c970041dd30fab32881cbb653b8cfc0ae97869b9",
    "brutal/dark": "9abeb151cf011826213279ead20d5aac853af53fd92b0fcc69a6ea24bec3a2c1",
    "paper/light": "59aa00274c6b3c36d3abd021fa9488a2dbdb21b648a056147fafc89605b31ba4",
    "paper/dark": "99a37477f2b24592968fa1f0a9f87dae1f86f8c289f7e3b8ce1aedff9076b8b6"
};
const { loadThemeDefinition, getLoadedInterfaceVariables } = await importTsModule('src/themes/lazyRegistry.ts');

for (const [appearance, hash] of Object.entries(expected)) {
    test(appearance + ' preserves its complete pre-refactor variable map', async () => {
        const [style, mode] = appearance.split('/');
        await loadThemeDefinition(style);
        const variables = getLoadedInterfaceVariables(style, mode);
        const entries = Object.entries(variables).sort(([a], [b]) => a.localeCompare(b));
        assert.equal(createHash('sha256').update(JSON.stringify(entries)).digest('hex'), hash);
    });
}
