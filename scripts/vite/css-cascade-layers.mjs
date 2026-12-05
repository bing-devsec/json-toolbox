export const CSS_CASCADE_LAYER_ORDER = '@layer reset, vendor, base, dialogs, workbench, themes-foundation, themes-contract, themes-variant, roles;';

const LAYERED_VENDOR_CSS = /\/node_modules\/(?:element-plus|monaco-editor|overlayscrollbars)\/.*\.css$/;

/**
 * Wrap vendor CSS (Element Plus, Monaco Editor, and OverlayScrollbars) in `@layer vendor` so our
 * layered workbench, dialog, and theme stylesheets override vendor defaults
 * cleanly according to W3C CSS Cascade Level 5 without `!important`.
 *
 * Leading `@charset` and `@import` rules stay outside `@layer` as required by
 * CSS syntax.
 *
 * @param {string} code
 * @param {string} id
 * @returns {string | null}
 */
export function wrapVendorCssInLayer(code, id) {
    const cleanId = id.split('?')[0].replaceAll('\\', '/');
    if (!LAYERED_VENDOR_CSS.test(cleanId)) return null;
    if (/^\s*@layer\s+vendor\b/.test(code)) return null;

    // Extract any leading @charset and top-level @import statements.
    const prefixPattern = /^(\s*(?:(?:@charset|@import)\b[^;]*;\s*)*)([\s\S]*)$/;
    const match = code.match(prefixPattern);
    const prefix = match?.[1] ?? '';
    const body = match?.[2] ?? code;
    if (!body.trim()) return null;

    return `${prefix}@layer vendor {\n${body}\n}\n`;
}

/** @returns {import('vite').Plugin} */
export function cssCascadeLayersPlugin() {
    return {
        name: 'css-cascade-layers',
        enforce: 'pre',
        transform(code, id) {
            const wrapped = wrapVendorCssInLayer(code, id);
            return wrapped === null ? null : { code: wrapped, map: null };
        },
    };
}
