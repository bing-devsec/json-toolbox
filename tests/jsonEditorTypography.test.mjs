import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getJsonToolEditorTypography, JSON_TOOL_EDITOR_FONT_OPTIONS } from '../src/components/utils/monaco/editorTypography.ts';

test('manual editor sizes use matching integer line heights and the shared font family', () => {
    for (const [fontSize, lineHeight] of [[12, 16], [13, 18], [14, 20]]) {
        const options = getJsonToolEditorTypography(fontSize);
        assert.equal(options.fontSize, fontSize);
        assert.equal(options.lineHeight, lineHeight);
        assert.equal(options.fontFamily, JSON_TOOL_EDITOR_FONT_OPTIONS.fontFamily);
        assert.equal(options.fontWeight, 'normal');
        assert.equal(options.fontLigatures, false);
    }
});

test('shared typography calls do not mutate one another or the common font options', () => {
    const first = getJsonToolEditorTypography(12);
    first.lineHeight = 999;
    const second = getJsonToolEditorTypography(14);
    assert.equal(second.lineHeight, 20);
    assert.equal('lineHeight' in JSON_TOOL_EDITOR_FONT_OPTIONS, false);
    assert.equal('fontSize' in JSON_TOOL_EDITOR_FONT_OPTIONS, false);
});

test('invalid manual sizes always use the fixed 12px fallback and never reach Monaco as invalid metrics', () => {
    for (const invalid of [NaN, Infinity, -1, 0, 15, '14', 'auto', null, undefined]) {
        const options = getJsonToolEditorTypography(invalid);
        assert.equal(options.fontSize, 12);
        assert.equal(options.lineHeight, 16);
    }
});


test('editor uses the packaged JetBrains Mono Regular subsets with matching CSS family, unicode-range, and license', () => {
    assert.match(JSON_TOOL_EDITOR_FONT_OPTIONS.fontFamily, /^'JetBrains Mono', Menlo, Monaco, Consolas,/);
    const css = readFileSync('src/style.css', 'utf8');
    const faces = css.match(/@font-face\s*\{[^}]*font-family:\s*'JetBrains Mono'[^}]*\}/g) || [];
    const latinFace = faces.find(face => face.includes('../assets/fonts/JetBrainsMono-Regular-latin.woff2'));
    const extFace = faces.find(face => face.includes('../assets/fonts/JetBrainsMono-Regular-ext.woff2'));
    assert.ok(latinFace, 'JetBrains Mono Latin subset must have a local font-face declaration');
    assert.ok(extFace, 'JetBrains Mono extended subset must have a local font-face declaration');
    for (const face of [latinFace, extFace]) {
        assert.match(face, /format\('woff2'\)/);
        assert.match(face, /font-weight:\s*400;/);
        assert.match(face, /font-display:\s*swap;/);
        assert.match(face, /unicode-range:\s*U\+/);
    }
    const cssFamily = css.match(/--json-tool-font-code:\s*([^;]+);/)?.[1];
    assert.equal(cssFamily, JSON_TOOL_EDITOR_FONT_OPTIONS.fontFamily);
    const latinFont = readFileSync('assets/fonts/JetBrainsMono-Regular-latin.woff2');
    const extFont = readFileSync('assets/fonts/JetBrainsMono-Regular-ext.woff2');
    assert.equal(createHash('sha256').update(latinFont).digest('hex'), '66933a5899fcd3c41edf6cba4f35e41b018e7491a45e5e68e5e4bb112fec4189');
    assert.equal(createHash('sha256').update(extFont).digest('hex'), '1dd4109ea11b955152c8fdb6cd3338c5341831e46596fb7bff463fb7ccdaa9f1');
    assert.match(readFileSync('public/fonts/LICENSE.JetBrainsMono.txt', 'utf8'), /SIL OPEN FONT LICENSE/);
});
