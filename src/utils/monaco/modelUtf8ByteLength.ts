import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

// 仅缓存数值结果，绝不持有 snapshot、选区字符串或 model 文本。
// 编辑、撤销/重做与 EOL 变更都会更新版本号；弱引用键不会阻止已替换的 model 被回收，因此无需注册销毁或内容监听器。
const byteLengths = new WeakMap<monaco.editor.ITextModel, { version: number; bytes: number }>();

/** 计算 model 可选文本的 UTF-8 字节大小，与 new Blob([text]).size 一致。 */
export function getModelUtf8ByteLength(model: monaco.editor.ITextModel): number {
    if (model.isDisposed()) throw new Error('Cannot count bytes of a disposed text model');
    const version = model.getVersionId();
    const cached = byteLengths.get(model);
    if (cached?.version === version) return cached.bytes;

    // 状态栏此前使用 getValueInRange，会排除文件 BOM；此处保留当前 EOL，同时避免
    // getValue/getValueInRange、子串切片或 TextEncoder.encodeInto（在 Chromium 中其 WebIDL USVString
    // 转换会在每次调用时拷贝大块文本的完整尾部字符串）。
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
            // 上一块末尾的单独高代理此前已按 3 字节（U+FFFD）计入；
            // 与当前低代理配对后整体为一个 4 字节标量。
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
