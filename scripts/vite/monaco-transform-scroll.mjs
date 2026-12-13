import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const viewLinesSuffix = '/monaco-editor/esm/vs/editor/browser/viewParts/lines/viewLines.js';
const marginSuffix = '/monaco-editor/esm/vs/editor/browser/viewParts/margin/margin.js';
const textAreaHandlerSuffix = '/monaco-editor/esm/vs/editor/browser/controller/textAreaHandler.js';

const viewLinesOriginal = `        // (3) handle scrolling
        this._linesContent.setLayerHinting(this._canUseLayerHinting);
        this._linesContent.setContain('strict');
        const adjustedScrollTop = this._context.viewLayout.getCurrentScrollTop() - viewportData.bigNumbersDelta;
        this._linesContent.setTop(-adjustedScrollTop);
        this._linesContent.setLeft(-this._context.viewLayout.getCurrentScrollLeft());`;

const viewLinesReplacement = `        // (3) handle scrolling
        this._linesContent.setContain('strict');
        const adjustedScrollTop = this._context.viewLayout.getCurrentScrollTop() - viewportData.bigNumbersDelta;
        const scrollX = -this._context.viewLayout.getCurrentScrollLeft() || 0;
        const scrollY = -adjustedScrollTop || 0;
        this._linesContent.setTop(0);
        this._linesContent.setLeft(0);
        const scrollTransform = \`translate3d(\${scrollX}px, \${scrollY}px, 0px)\`;
        if (this._linesContentTransform !== scrollTransform) {
            this._linesContentTransform = scrollTransform;
            this._linesContent.domNode.style.transform = scrollTransform;
        }`;

const marginOriginal = `        this._domNode.setLayerHinting(this._canUseLayerHinting);
        this._domNode.setContain('strict');
        const adjustedScrollTop = ctx.scrollTop - ctx.bigNumbersDelta;
        this._domNode.setTop(-adjustedScrollTop);`;

const marginReplacement = `        this._domNode.setContain('strict');
        const adjustedScrollTop = ctx.scrollTop - ctx.bigNumbersDelta;
        const marginY = -adjustedScrollTop || 0;
        this._domNode.setTop(0);
        const marginTransform = \`translate3d(0px, \${marginY}px, 0px)\`;
        if (this._marginScrollTransform !== marginTransform) {
            this._marginScrollTransform = marginTransform;
            this._domNode.domNode.style.transform = marginTransform;
        }`;

const textAreaOriginal = `        applyFontInfo(ta, this._fontInfo);
        ta.setTop(renderData.top);
        ta.setLeft(renderData.left);
        ta.setWidth(renderData.width);
        ta.setHeight(renderData.height);
        ta.setColor(renderData.color ? Color.Format.CSS.formatHex(renderData.color) : '');
        ta.setFontStyle(renderData.italic ? 'italic' : '');
        if (renderData.bold) {
            // fontWeight is also set by \`applyFontInfo\`, so only overwrite it if necessary
            ta.setFontWeight('bold');
        }
        ta.setTextDecoration(\`\${renderData.underline ? ' underline' : ''}\${renderData.strikethrough ? ' line-through' : ''}\`);
        tac.setTop(renderData.useCover ? renderData.top : 0);
        tac.setLeft(renderData.useCover ? renderData.left : 0);
        tac.setWidth(renderData.useCover ? renderData.width : 0);
        tac.setHeight(renderData.useCover ? renderData.height : 0);`;

const textAreaReplacement = `        applyFontInfo(ta, this._fontInfo);
        ta.setTop(0);
        ta.setLeft(0);
        const taTransform = \`translate3d(\${renderData.left || 0}px, \${renderData.top || 0}px, 0px)\`;
        if (this._textAreaTransform !== taTransform) {
            this._textAreaTransform = taTransform;
            ta.domNode.style.transform = taTransform;
        }
        ta.setWidth(renderData.width);
        ta.setHeight(renderData.height);
        ta.setColor(renderData.color ? Color.Format.CSS.formatHex(renderData.color) : '');
        ta.setFontStyle(renderData.italic ? 'italic' : '');
        if (renderData.bold) {
            // fontWeight is also set by \`applyFontInfo\`, so only overwrite it if necessary
            ta.setFontWeight('bold');
        }
        ta.setTextDecoration(\`\${renderData.underline ? ' underline' : ''}\${renderData.strikethrough ? ' line-through' : ''}\`);
        tac.setTop(0);
        tac.setLeft(0);
        const tacTransform = \`translate3d(\${renderData.useCover ? (renderData.left || 0) : 0}px, \${renderData.useCover ? (renderData.top || 0) : 0}px, 0px)\`;
        if (this._textAreaCoverTransform !== tacTransform) {
            this._textAreaCoverTransform = tacTransform;
            tac.domNode.style.transform = tacTransform;
        }
        tac.setWidth(renderData.useCover ? renderData.width : 0);
        tac.setHeight(renderData.useCover ? renderData.height : 0);`;

/** @param {string} source @param {string} original @param {string} replacement @param {string} label */
function replaceExact(source, original, replacement, label) {
    if (source.split(original).length !== 2) {
        throw new Error(`Monaco transform scroll (${label}): expected exactly one original block. Review the installed Monaco source before updating this patch.`);
    }
    return source.replace(original, replacement);
}

/** @param {string} source */
export function patchMonacoViewLinesScroll(source) {
    return replaceExact(source, viewLinesOriginal, viewLinesReplacement, 'viewLines');
}

/** @param {string} source */
export function patchMonacoMarginScroll(source) {
    return replaceExact(source, marginOriginal, marginReplacement, 'margin');
}

/** @param {string} source */
export function patchMonacoTextAreaPosition(source) {
    return replaceExact(source, textAreaOriginal, textAreaReplacement, 'textAreaHandler');
}

// Switch Monaco's virtual scroll containers and hidden textarea positioning
// from style.top/style.left to CSS transform translate3d(...) so wheel/sync
// scrolling never emits Layout Instability (CLS) shifts.
/** @returns {import('vite').Plugin} */
export function monacoTransformScrollPlugin() {
    return {
        name: 'json-tool-monaco-transform-scroll',
        enforce: 'pre',
        buildStart() {
            const { version } = require('monaco-editor/package.json');
            if (version !== '0.52.2') throw new Error(`Monaco transform scroll needs review for version ${version}`);
        },
        transform(source, id) {
            const filename = id.split('?')[0].replaceAll('\\', '/');
            if (filename.endsWith(viewLinesSuffix)) return { code: patchMonacoViewLinesScroll(source), map: null };
            if (filename.endsWith(marginSuffix)) return { code: patchMonacoMarginScroll(source), map: null };
            if (filename.endsWith(textAreaHandlerSuffix)) return { code: patchMonacoTextAreaPosition(source), map: null };
            return null;
        },
    };
}
