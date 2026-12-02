import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const moduleSuffix = '/monaco-editor/esm/vs/editor/browser/controller/textAreaInput.js';
const original = `            this._textArea.setIgnoreSelectionChangeTime('received paste event');
            e.preventDefault();
            if (!e.clipboardData) {
                return;
            }
            let [text, metadata] = ClipboardEventUtils.getTextData(e.clipboardData);`;
const replacement = `            this._textArea.setIgnoreSelectionChangeTime('received paste event');
            if (!e.clipboardData) {
                return;
            }
            e.preventDefault();
            let [text, metadata] = ClipboardEventUtils.getTextData(e.clipboardData);`;

/** @param {string} source */
export function patchMonacoPasteGuard(source) {
  if (source.split(original).length !== 2) {
    throw new Error('Monaco paste guard: expected exactly one original handler. Review the installed Monaco source before updating this patch.');
  }
  return source.replace(original, replacement);
}

// Ignore payload-less paste events before cancelling browser defaults.
// Keep all real clipboard handling, metadata and editor operations unchanged.
// No user-agent, isTrusted, Lighthouse detection or global event monkey-patch.
/** @returns {import('vite').Plugin} */
export function monacoPasteGuardPlugin() {
  return {
    name: 'json-tool-monaco-paste-guard',
    enforce: 'pre',
    buildStart() {
      const { version } = require('monaco-editor/package.json');
      if (version !== '0.52.2') throw new Error(`Monaco paste guard needs review for version ${version}`);
    },
    transform(source, id) {
      const filename = id.split('?')[0].replaceAll('\\', '/');
      if (!filename.endsWith(moduleSuffix)) return null;
      return { code: patchMonacoPasteGuard(source), map: null };
    },
  };
}
