import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { monacoTransformScrollPlugin, patchMonacoMarginScroll, patchMonacoTextAreaPosition, patchMonacoViewLinesScroll } from '../../scripts/vite/monaco-transform-scroll.mjs';

const viewLinesSource = await readFile(new URL(
    '../../node_modules/monaco-editor/esm/vs/editor/browser/viewParts/lines/viewLines.js',
    import.meta.url,
), 'utf8');
const marginSource = await readFile(new URL(
    '../../node_modules/monaco-editor/esm/vs/editor/browser/viewParts/margin/margin.js',
    import.meta.url,
), 'utf8');
const textAreaSource = await readFile(new URL(
    '../../node_modules/monaco-editor/esm/vs/editor/browser/controller/textAreaHandler.js',
    import.meta.url,
), 'utf8');

function createTrackedFastDomNode(name, calls) {
    let transformValue = '';
    const domNode = {
        style: {
            get transform() { return transformValue; },
            set transform(value) { transformValue = value; calls.push([name, 'style.transform', value]); },
        },
    };
    return {
        domNode,
        setLayerHinting(value) { calls.push([name, 'setLayerHinting', value]); },
        setContain(value) { calls.push([name, 'setContain', value]); },
        setTop(value) { calls.push([name, 'setTop', value]); },
        setLeft(value) { calls.push([name, 'setLeft', value]); },
        setWidth(value) { calls.push([name, 'setWidth', value]); },
        setHeight(value) { calls.push([name, 'setHeight', value]); },
        setColor(value) { calls.push([name, 'setColor', value]); },
        setFontStyle(value) { calls.push([name, 'setFontStyle', value]); },
        setFontWeight(value) { calls.push([name, 'setFontWeight', value]); },
        setTextDecoration(value) { calls.push([name, 'setTextDecoration', value]); },
        setClassName(value) { calls.push([name, 'setClassName', value]); },
    };
}

function extractBetween(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `Expected markers ${startMarker} -> ${endMarker}`);
    return source.slice(start, end);
}

test('viewLines scroll patch moves horizontal and vertical scroll offsets to translate3d and skips duplicate writes', () => {
    const patched = patchMonacoViewLinesScroll(viewLinesSource);
    assert.equal(patched.includes('this._linesContent.setLayerHinting('), false);
    const body = extractBetween(patched, '// (3) handle scrolling', '    }\n    // --- width');
    const calls = [];
    let currentScrollTop = 0;
    let currentScrollLeft = 0;
    const context = {
        _linesContent: createTrackedFastDomNode('linesContent', calls),
        _context: {
            viewLayout: {
                getCurrentScrollTop: () => currentScrollTop,
                getCurrentScrollLeft: () => currentScrollLeft,
            },
        },
    };
    const run = new Function('viewportData', body);
    currentScrollTop = 0;
    currentScrollLeft = 0;
    run.call(context, { bigNumbersDelta: 0 });
    currentScrollTop = 120;
    currentScrollLeft = 40;
    run.call(context, { bigNumbersDelta: 0 });
    run.call(context, { bigNumbersDelta: 0 });
    currentScrollTop = 500;
    currentScrollLeft = 0;
    run.call(context, { bigNumbersDelta: 20 });

    const topValues = calls.filter(([, method]) => method === 'setTop').map(([, , v]) => v);
    const leftValues = calls.filter(([, method]) => method === 'setLeft').map(([, , v]) => v);
    const transforms = calls.filter(([, method]) => method === 'style.transform').map(([, , v]) => v);
    assert.deepEqual(topValues, [0, 0, 0, 0]);
    assert.deepEqual(leftValues, [0, 0, 0, 0]);
    assert.deepEqual(transforms, [
        'translate3d(0px, 0px, 0px)',
        'translate3d(-40px, -120px, 0px)',
        'translate3d(0px, -480px, 0px)',
    ]);
    assert.equal(transforms.some((v) => v.includes('-0px')), false);
});

test('margin render patch moves scroll offset to translate3d while keeping glyph margin dimensions', () => {
    const patched = patchMonacoMarginScroll(marginSource);
    assert.equal(patched.includes('setLayerHinting'), false);
    const methodBody = extractBetween(patched, '    render(ctx) {', '\n}').replace(/^    render\(ctx\) \{/, '').replace(/\n    \}$/, '');
    const calls = [];
    const context = {
        _domNode: createTrackedFastDomNode('margin', calls),
        _contentLeft: 64,
        _glyphMarginLeft: 0,
        _glyphMarginWidth: 16,
        _glyphMarginBackgroundDomNode: createTrackedFastDomNode('glyphBg', calls),
    };
    const run = new Function('ctx', methodBody);
    run.call(context, { scrollTop: 0, bigNumbersDelta: 0, scrollHeight: 5000 });
    run.call(context, { scrollTop: 120, bigNumbersDelta: 0, scrollHeight: 5000 });
    run.call(context, { scrollTop: 120, bigNumbersDelta: 0, scrollHeight: 5000 });
    run.call(context, { scrollTop: 500, bigNumbersDelta: 20, scrollHeight: 5000 });

    const topValues = calls.filter(([n, m]) => n === 'margin' && m === 'setTop').map(([, , v]) => v);
    const transforms = calls.filter(([n, m]) => n === 'margin' && m === 'style.transform').map(([, , v]) => v);
    const widths = calls.filter(([n, m]) => n === 'margin' && m === 'setWidth').map(([, , v]) => v);
    const heights = calls.filter(([n, m]) => n === 'margin' && m === 'setHeight').map(([, , v]) => v);
    assert.deepEqual(topValues, [0, 0, 0, 0]);
    assert.deepEqual(transforms, [
        'translate3d(0px, 0px, 0px)',
        'translate3d(0px, -120px, 0px)',
        'translate3d(0px, -480px, 0px)',
    ]);
    assert.deepEqual(widths, [64, 64, 64, 64]);
    assert.deepEqual(heights, [5000, 5000, 5000, 5000]);
});

test('textAreaHandler _doRender patch positions textarea and cover via translate3d', () => {
    const patched = patchMonacoTextAreaPosition(textAreaSource);
    const methodBody = extractBetween(patched, '    _doRender(renderData) {', '\n    }\n};').replace(/^    _doRender\(renderData\) \{/, '');
    const calls = [];
    const context = {
        _lastRenderPosition: null,
        _fontInfo: {},
        textArea: createTrackedFastDomNode('ta', calls),
        textAreaCover: createTrackedFastDomNode('tac', calls),
        _context: {
            configuration: {
                options: {
                    get(opt) { return opt === 68 ? { renderType: 1 } : false; },
                },
            },
        },
    };
    const run = new Function('applyFontInfo', 'Color', 'Margin', 'LineNumbersOverlay', 'renderData', methodBody);
    const applyFontInfo = () => {};
    const Color = { Format: { CSS: { formatHex: () => '#111111' } } };
    const Margin = { OUTER_CLASS_NAME: 'margin' };
    const LineNumbersOverlay = { CLASS_NAME: 'line-numbers' };

    run.call(context, applyFontInfo, Color, Margin, LineNumbersOverlay, {
        lastRenderPosition: null, top: 0, left: 0, width: 20, height: 18, useCover: true,
    });
    run.call(context, applyFontInfo, Color, Margin, LineNumbersOverlay, {
        lastRenderPosition: null, top: 64, left: 18, width: 20, height: 18, useCover: true,
    });
    run.call(context, applyFontInfo, Color, Margin, LineNumbersOverlay, {
        lastRenderPosition: null, top: 64, left: 18, width: 20, height: 18, useCover: false,
    });
    run.call(context, applyFontInfo, Color, Margin, LineNumbersOverlay, {
        lastRenderPosition: null, top: 64, left: 18, width: 20, height: 18, useCover: false,
    });

    assert.deepEqual(calls.filter(([n, m]) => n === 'ta' && (m === 'setTop' || m === 'setLeft')).map(([, , v]) => v), [0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(calls.filter(([n, m]) => n === 'tac' && (m === 'setTop' || m === 'setLeft')).map(([, , v]) => v), [0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(
        calls.filter(([n, m]) => n === 'ta' && m === 'style.transform').map(([, , v]) => v),
        ['translate3d(0px, 0px, 0px)', 'translate3d(18px, 64px, 0px)'],
    );
    assert.deepEqual(
        calls.filter(([n, m]) => n === 'tac' && m === 'style.transform').map(([, , v]) => v),
        ['translate3d(0px, 0px, 0px)', 'translate3d(18px, 64px, 0px)', 'translate3d(0px, 0px, 0px)'],
    );
    assert.deepEqual(calls.filter(([n, m]) => n === 'tac' && m === 'setWidth').map(([, , v]) => v), [20, 20, 0, 0]);
});

test('all three patchers fail closed on changed, duplicate or already-patched sources', () => {
    const alteredViewLines = viewLinesSource.replace('this._linesContent.setTop(-adjustedScrollTop);', 'this._linesContent.setTop(0);');
    const alteredMargin = marginSource.replace('this._domNode.setTop(-adjustedScrollTop);', 'this._domNode.setTop(0);');
    const alteredTextArea = textAreaSource.replace('ta.setTop(renderData.top);', 'ta.setTop(0);');

    assert.throws(() => patchMonacoViewLinesScroll(alteredViewLines));
    assert.throws(() => patchMonacoViewLinesScroll(`${viewLinesSource}\n${viewLinesSource}`));
    assert.throws(() => patchMonacoViewLinesScroll(patchMonacoViewLinesScroll(viewLinesSource)));

    assert.throws(() => patchMonacoMarginScroll(alteredMargin));
    assert.throws(() => patchMonacoMarginScroll(`${marginSource}\n${marginSource}`));
    assert.throws(() => patchMonacoMarginScroll(patchMonacoMarginScroll(marginSource)));

    assert.throws(() => patchMonacoTextAreaPosition(alteredTextArea));
    assert.throws(() => patchMonacoTextAreaPosition(`${textAreaSource}\n${textAreaSource}`));
    assert.throws(() => patchMonacoTextAreaPosition(patchMonacoTextAreaPosition(textAreaSource)));
});

test('Vite plugin routes exact Monaco modules, strips queries, normalizes Windows paths, and validates version', () => {
    const plugin = monacoTransformScrollPlugin();
    plugin.buildStart();
    assert.equal(plugin.transform(viewLinesSource, '/node_modules/monaco-editor/esm/vs/editor/editor.api.js'), null);

    const viewLinesWin = 'C:/app/node_modules/monaco-editor/esm/vs/editor/browser/viewParts/lines/viewLines.js?v=123'.replaceAll('/', '\\');
    const marginPath = '/node_modules/monaco-editor/esm/vs/editor/browser/viewParts/margin/margin.js?t=456';
    const textAreaPath = '/node_modules/monaco-editor/esm/vs/editor/browser/controller/textAreaHandler.js';

    assert.equal(plugin.transform(viewLinesSource, viewLinesWin).code, patchMonacoViewLinesScroll(viewLinesSource));
    assert.equal(plugin.transform(marginSource, marginPath).code, patchMonacoMarginScroll(marginSource));
    assert.equal(plugin.transform(textAreaSource, textAreaPath).code, patchMonacoTextAreaPosition(textAreaSource));
});
