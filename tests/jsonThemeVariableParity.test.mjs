import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Compact snapshots captured before extracting the shared mapping. Deliberate palette
// changes should update these hashes after reviewing the complete variable-map diff.
const expected = {
    "default/light": "b55f312e60b7b9863c162887f4e769514eb2eec135e59444bf02fced939dd548",
    "default/dark": "1b7d1deffcb3fc51f64e9db82ac2f6524257b87a36aa6acc99cbda9bfd5c9771",
    "ide/light": "24571bca9fe51aa6335e752741f1c5e3df6c1feaa310f5555ef22dc60d551c3f",
    "ide/dark": "f3fa506d9979ddc419c4f0e429308924deb13895cdcbe9879177e749389c791e",
    "glass/light": "c4d35c90164e995a01bfed6a2064a98b2dafe625d8319cadeefa0f1e392a7b27",
    "glass/dark": "876f02d0792a0e17fff1d2c7dd213aa28b8a91bab32abe237f75f2c2b5b7cdae",
    "brutal/light": "317a69c70a2eb29b86f84aca2b4e450a472fa5012e748976ca6af1b752ddf499",
    "brutal/dark": "339e0ef74ae0f1c6e88d7fc4469559c207bfb4054d880cad69031053b78df11e",
    "paper/light": "a2419b7b0518a7b0e70053efbda170115419ce8f3919e7081ac426cad142aa2d",
    "paper/dark": "61a3b148d6179e9ca1174a408abead35ecaf733b68b1c90de0e8d86fc93f955a"
};
const bundle = await build({ entryPoints: ['src/themes/registry.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
const module = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports });

for (const [appearance, hash] of Object.entries(expected)) {
    test(appearance + ' preserves its complete pre-refactor variable map', () => {
        const [style, mode] = appearance.split('/');
        const variables = module.exports.getInterfaceVariables(style, mode);
        const entries = Object.entries(variables).sort(([a], [b]) => a.localeCompare(b));
        assert.equal(createHash('sha256').update(JSON.stringify(entries)).digest('hex'), hash);
    });
}
