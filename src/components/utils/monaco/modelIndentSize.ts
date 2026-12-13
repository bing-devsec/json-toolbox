import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { detectIndentSize } from './indentUtils';

// 仅保存数字，绝不保存 model 文本；0 作为哨兵值，使各个调用方无需重扫未变更文档即可应用各自当前的回退值。
const indents = new WeakMap<monaco.editor.ITextModel, { version: number; detected: number }>();

export const getModelDisplayIndentSize = (model: monaco.editor.ITextModel | null, language: string, fallback: number = 4, change?: monaco.editor.IModelContentChangedEvent): number => {
    if (language !== 'json' || !model) return fallback;
    const version = model.getVersionId();
    const cached = indents.get(model);
    if (!model.isDisposed() && cached) {
        // 只有行首前 9 个 UTF-16 字符能提供 1–8 个 ASCII 空格后接非空白字符；
        // 仅修改行内主体或变更 EOL 不会影响该结果。调用方必须传入当前 model 的变更事件。
        if (change && cached.version + 1 === version && change.versionId === version && !change.isFlush
            && (change.isEolChange || change.changes.every(edit =>
                edit.range.startLineNumber === edit.range.endLineNumber
                && edit.range.startColumn >= 10 && !/[\r\n]/.test(edit.text)))) {
            cached.version = version;
        }
        if (cached.version === version) return cached.detected || fallback;
    }

    // model 访问器保留 Monaco 对已销毁 model 的异常语义；编辑、撤销/重做与 EOL 变更会在通知内容监听器前先递增版本号。
    const detected = detectIndentSize(model.getValue(), 0);
    indents.set(model, { version, detected });
    return detected || fallback;
};

export const getCachedModelIndentSize = (model: monaco.editor.ITextModel | null): number | null => {
    if (!model || model.isDisposed?.()) return null;
    const cached = indents.get(model);
    return cached && cached.version === model.getVersionId() && cached.detected > 0 ? cached.detected : null;
};
