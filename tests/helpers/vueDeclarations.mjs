import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { transform } from 'esbuild';
import ts from 'typescript';

// Run selected real declarations from a Vue SFC (<script setup>) or controller TS module, supplying external dependencies explicitly.
export async function vueDeclarations(file, names, globals = {}) {
    const raw = readFileSync(file, 'utf8');
    const source = file.endsWith('.vue') ? raw.split('<script setup lang="ts">')[1].split('</script>')[0] : raw;
    const tree = ts.createSourceFile(file + '.ts', source, ts.ScriptTarget.Latest, true);
    const statements = [];
    for (const node of tree.statements) {
        if (ts.isFunctionDeclaration(node) && node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) && node.body) {
            statements.push(...node.body.statements);
        } else {
            statements.push(node);
        }
    }
    const selected = statements.filter(node => {
        if (ts.isVariableStatement(node)) return node.declarationList.declarations.some(declaration => names.includes(declaration.name.getText(tree)));
        return ts.isFunctionDeclaration(node) && names.includes(node.name?.text);
    });
    const found = selected.map(node => node.getText(tree)).join('\n');
    const { code } = await transform(found + '\nmodule.exports = {' + names.join(',') + '};', { loader: 'ts', format: 'cjs' });
    const module = { exports: {} };
    runInNewContext(code, { module, exports: module.exports, Error, TypeError, URL, URLSearchParams, TextEncoder, AbortController, ...globals });
    return module.exports;
}
