import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { importTsModule } from './helpers/importTsModule.mjs';

// Compact snapshots captured before extracting the shared mapping. Deliberate palette
// changes should update these hashes after reviewing the complete variable-map diff.
const expected = {
    "default/light": "0c43341e2471576d4a17dca7f73477decef40a01b76a642b970572396d511124",
    "default/dark": "4a30053292df7f03c436568f5ee09457c9a238e54c413b28641e93d3c1e505c4",
    "ide/light": "4c75b56273847d8038f4e1c49bc020dc401775dc8f45426b0202d30624a2b783",
    "ide/dark": "a19b23c1a68915498a8410f4d6bf4614b4436c5272a426163a4bff8bccb4a616",
    "glass/light": "6185719b5e10dd12f43b866d471f8c9af20773f161c7d2625e3d42ed57c6f71a",
    "glass/dark": "fb5392783217b53fd40c2cc5358bcf5283a55f31c43e2bce99002ccd24fe027f",
    "brutal/light": "317a69c70a2eb29b86f84aca2b4e450a472fa5012e748976ca6af1b752ddf499",
    "brutal/dark": "339e0ef74ae0f1c6e88d7fc4469559c207bfb4054d880cad69031053b78df11e",
    "paper/light": "8913fe2428dfa7b5bec7ab955ca52a4f0927b48587b13f35502f88171d2ae923",
    "paper/dark": "c3d45b71c88953985f426dc7a9a997e00366cd537d0bae6fcdab69b0979a37b1"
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
