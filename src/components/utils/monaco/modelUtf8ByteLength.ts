import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

// Cache only numeric results, never a snapshot, selected string or model text.
// Versions change on edits, undo/redo and EOL changes; weak keys do not keep a
// replaced model alive, and no disposal/content listeners are needed.
const byteLengths = new WeakMap<monaco.editor.ITextModel, { version: number; bytes: number }>();

/** UTF-8 size of the model's selectable text, matching new Blob([text]).size. */
export function getModelUtf8ByteLength(model: monaco.editor.ITextModel): number {
    if (model.isDisposed()) throw new Error('Cannot count bytes of a disposed text model');
    const version = model.getVersionId();
    const cached = byteLengths.get(model);
    if (cached?.version === version) return cached.bytes;

    // The status previously used getValueInRange, which excludes a file BOM.
    // Preserve the current EOL without getValue/getValueInRange, substring
    // slicing or TextEncoder.encodeInto (whose WebIDL USVString conversion in
    // Chromium copies the full tail string on every call for huge chunks).
    const snapshot = model.createSnapshot(false);
    let bytes = 0;
    let trailingHighSurrogate = false;
    for (let chunk = snapshot.read(); chunk !== null; chunk = snapshot.read()) {
        const len = chunk.length;
        if (len === 0) continue;
        let i = 0;
        if (trailingHighSurrogate) {
            trailingHighSurrogate = false;
            const first = chunk.charCodeAt(0);
            // Previous chunk's trailing high surrogate was counted as 3 bytes
            // (U+FFFD). Paired with this low surrogate it is one 4-byte scalar.
            if (first >= 0xdc00 && first <= 0xdfff) {
                bytes += 1;
                i = 1;
            }
        }
        for (; i < len; i++) {
            const code = chunk.charCodeAt(i);
            if (code < 0x80) {
                bytes += 1;
            } else if (code < 0x800) {
                bytes += 2;
            } else if (code >= 0xd800 && code <= 0xdbff) {
                if (i + 1 < len) {
                    const next = chunk.charCodeAt(i + 1);
                    if (next >= 0xdc00 && next <= 0xdfff) {
                        bytes += 4;
                        i++;
                        continue;
                    }
                } else {
                    trailingHighSurrogate = true;
                }
                bytes += 3;
            } else {
                bytes += 3;
            }
        }
    }
    byteLengths.set(model, { version, bytes });
    return bytes;
}
