import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { getJsonToolOverlayTarget } from '../../../themes/overlayTarget';
import { runCancellableExtractionPrompt } from '../../../utils/cancellableExtractionPrompt';
import { getErrorMessage } from '../../../utils/common';
import { createRetryableModuleLoader } from '../../../utils/jsonToolLoadController';
import { loadJsonToolMessageBox } from '../../../utils/loadJsonToolMessageBox';
import { buildJwtDecodeResult, resolveJwtReplacementSpan } from '../../../utils/monaco/editorJwt';
import { captureEditorSnapshot, MAX_JSON_PATH_SCAN_LIMIT } from '../../../utils/monaco/editorSnapshot';

import type { EditorContextMenuCtx, PreprocessJsonResult } from './useEditorContextMenu';

type Base64Module = typeof import('js-base64');
type JsonSortModule = typeof import('../../../utils/sort/jsonSort');
type JsonDiffSortModule = typeof import('../../../utils/sort/jsonDiffSort');

const loadBase64Module = createRetryableModuleLoader<Base64Module>(() => import('js-base64'));
const loadJsonSortModule = createRetryableModuleLoader<JsonSortModule>(() => import('../../../utils/sort/jsonSort'));
const loadJsonDiffSortModule = createRetryableModuleLoader<JsonDiffSortModule>(() => import('../../../utils/sort/jsonDiffSort'));

interface ExtractionSession {
    controller: AbortController;
    isRequestCurrent: () => boolean;
}

interface SelectionTransformSnapshot {
    selection: monaco.Selection | null;
    model: monaco.editor.ITextModel | null;
    version: number | undefined;
}

interface CopyPathSnapshot {
    model: monaco.editor.ITextModel | null;
    version: number | undefined;
    position: monaco.Position | null;
}

const getValidSnapshotSelection = (editor: monaco.editor.ICodeEditor, snapshot: SelectionTransformSnapshot): string | null => {
    const { selection, model, version } = snapshot;
    if (!selection || !model || version === undefined || model.isDisposed() || editor.getModel() !== model || model.getVersionId() !== version) return null;
    const selectedText = model.getValueInRange(selection);
    return selectedText || null;
};

const parseJsonActionSource = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor, shouldUseSelectedData: (data: unknown) => boolean): PreprocessJsonResult => {
    const source = ctx.getEditorSelectedOrFullSource(editor);
    if (!source) {
        throw new Error(ctx.settingsTxt.value.msgNoAvailableEditor);
    }
    if (!source.text.trim()) {
        throw new Error(ctx.settingsTxt.value.msgContextNoContent);
    }

    if (source.isSelection) {
        try {
            const selectedResult = ctx.preprocessJSON(source.text, { preserveNumberLiterals: true, encodingMode: false });
            if (shouldUseSelectedData(selectedResult.data)) {
                return selectedResult;
            }
        } catch {
            // 选区可能只是双击字符串后的片段；结构类动作此时应回退到全文。
        }

        const model = editor.getModel();
        const fullText = model?.getValue() || '';
        if (!fullText.trim()) {
            throw new Error(ctx.settingsTxt.value.msgContextNoContent);
        }
        return ctx.preprocessJSON(fullText, { preserveNumberLiterals: true, encodingMode: false });
    }

    return ctx.preprocessJSON(source.text, { preserveNumberLiterals: true, encodingMode: false });
};

const parseArrayActionSource = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): PreprocessJsonResult =>
    parseJsonActionSource(ctx, editor, (data) => Array.isArray(data));

const runArrayAction = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor, handler: (array: unknown[], escapeMap: Map<string, string>) => { data: unknown; successMessage: string }): void => {
    try {
        // 不再要求数组同质或仅含原始值；混合类型由各 handler 自行处理。
        const result = parseArrayActionSource(ctx, editor);
        if (!Array.isArray(result.data)) {
            throw new Error(ctx.settingsTxt.value.msgArrayExpected);
        }
        const { data, successMessage } = handler(result.data, result.escapeMap);
        const nextText = ctx.formatJsonValueForContextAction(data, result.escapeMap);
        if (!ctx.writeProcessingResultToOutput(nextText, 'json')) return;
        ctx.showMessageSuccess(successMessage);
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runTextToArray = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): void => {
    const source = ctx.getEditorSelectedOrFullSource(editor);
    if (!source) return;
    if (!source.text.trim()) {
        ctx.showMessageError(ctx.settingsTxt.value.msgContextNoContent);
        return;
    }

    try {
        const nextText = ctx.buildArrayFromTextLines(source.text);
        if (!ctx.writeProcessingResultToOutput(nextText, 'json')) return;
        ctx.showMessageSuccess(ctx.settingsTxt.value.msgTextToArraySuccess);
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runRemoveBlankLines = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): void => {
    const source = ctx.getEditorSelectedOrFullSource(editor);
    if (!source) return;
    if (!source.text.trim()) {
        ctx.showMessageError(ctx.settingsTxt.value.msgContextNoContent);
        return;
    }

    try {
        const lines = source.text.split(/\r?\n/);
        // 仅整行为空（含纯空白）算作空行；保留尾部换行的空字符串本身不计入"被去除"。
        const trailingEmpty = lines.length > 1 && lines[lines.length - 1] === '';
        const body = trailingEmpty ? lines.slice(0, -1) : lines;
        const kept = body.filter((line) => line.trim() !== '');
        const removed = body.length - kept.length;
        if (removed === 0) {
            ctx.showMessageWarning(ctx.settingsTxt.value.msgRemoveBlankLinesNone);
            return;
        }
        const nextText = kept.join('\n') + (trailingEmpty ? '\n' : '');
        if (!ctx.writeProcessingResultToOutput(nextText, 'text')) return;
        ctx.showMessageSuccess(ctx.settingsTxt.value.msgRemoveBlankLinesSuccess(removed));
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runTrimLines = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): void => {
    const source = ctx.getEditorSelectedOrFullSource(editor);
    if (!source) return;
    if (!source.text.trim()) {
        ctx.showMessageError(ctx.settingsTxt.value.msgContextNoContent);
        return;
    }

    try {
        const nextText = ctx.transformLines(source.text, (line) => line.trim());
        if (nextText === source.text) {
            ctx.showMessageWarning(ctx.settingsTxt.value.msgTrimLinesNone);
            return;
        }
        if (!ctx.writeProcessingResultToOutput(nextText, 'text')) return;
        ctx.showMessageSuccess(ctx.settingsTxt.value.msgTrimLinesSuccess);
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runLineSort = async (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): Promise<void> => {
    const source = ctx.getEditorSelectedOrFullSource(editor);
    if (!source) return;
    if (!source.text.trim()) {
        ctx.showMessageError(ctx.settingsTxt.value.msgContextNoContent);
        return;
    }
    const isSourceCurrent = captureEditorSnapshot(() => editor);
    const isOutputCurrent = captureEditorSnapshot(() => ctx.getOutputEditor());
    try {
        const { sortStringLines } = await loadJsonSortModule();
        if (!isSourceCurrent() || !isOutputCurrent()) return;
        // 复用设置面板里的"排序方式 / 方向"。当设置选的是"按字段"，
        // 文本行没有字段概念，降级到 mixed：纯数字行按数值，其余按字典序，
        // 升序时数字组在前、字符串组在后；降序则反过来。
        const method: 'dictionary' | 'length' | 'mixed' = ctx.sortMethod.value === 'field' ? 'mixed' : ctx.sortMethod.value;
        const sorted = sortStringLines(source.text, method, ctx.sortOrder.value);
        if (!ctx.writeProcessingResultToOutput(sorted, 'text')) return;
        ctx.showMessageSuccess(ctx.settingsTxt.value.msgLineSortSuccess);
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runLineDedupe = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): void => {
    const source = ctx.getEditorSelectedOrFullSource(editor);
    if (!source) return;
    if (!source.text.trim()) {
        ctx.showMessageError(ctx.settingsTxt.value.msgContextNoContent);
        return;
    }

    try {
        // 保留首次出现的行；末尾换行产生的空字符串单独处理，避免破坏文本结尾。
        const lines = source.text.split(/\r?\n/);
        const trailingEmpty = lines.length > 1 && lines[lines.length - 1] === '';
        const body = trailingEmpty ? lines.slice(0, -1) : lines;

        const seen = new Set<string>();
        const kept: string[] = [];
        for (const line of body) {
            if (seen.has(line)) continue;
            seen.add(line);
            kept.push(line);
        }
        const removed = body.length - kept.length;
        if (removed === 0) {
            ctx.showMessageWarning(ctx.settingsTxt.value.msgLineDedupeNone);
            return;
        }
        const nextText = kept.join('\n') + (trailingEmpty ? '\n' : '');
        if (!ctx.writeProcessingResultToOutput(nextText, 'text')) return;
        ctx.showMessageSuccess(ctx.settingsTxt.value.msgLineDedupeSuccess(removed));
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runArraySort = async (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): Promise<void> => {
    const isSourceCurrent = captureEditorSnapshot(() => editor);
    const isOutputCurrent = captureEditorSnapshot(() => ctx.getOutputEditor());
    const { sortJsonArrayByCanonicalKey } = await loadJsonDiffSortModule();
    if (!isSourceCurrent() || !isOutputCurrent()) return;
    runArrayAction(ctx, editor, (array, escapeMap) => {
        const sorted = sortJsonArrayByCanonicalKey(array, ctx.sortOrder.value, escapeMap);
        const orderText = ctx.sortOrder.value === 'asc' ? ctx.settingsTxt.value.sortOrderAsc : ctx.settingsTxt.value.sortOrderDesc;
        return {
            data: sorted,
            successMessage: ctx.settingsTxt.value.msgArraySortSuccess(orderText),
        };
    });
};

export const runArrayDedupe = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): void =>
    runArrayAction(ctx, editor, (array, escapeMap) => ({
        data: ctx.dedupeSimpleArray(array, escapeMap),
        successMessage: ctx.settingsTxt.value.msgArrayDedupeSuccess,
    }));

export const runArrayToText = (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor): void => {
    try {
        const result = parseArrayActionSource(ctx, editor);
        if (!Array.isArray(result.data)) {
            throw new Error(ctx.settingsTxt.value.msgArrayExpected);
        }
        // 数组每项变一行：字符串输出为 JSON 字符串字面量，null 输出空字符串；
        // 其他值使用项目 JSON formatter 紧凑序列化。
        const lines = result.data.map((item: unknown) =>
            item === null || item === undefined ? '' : ctx.formatJsonValueForContextAction(item, result.escapeMap, true),
        );
        const nextText = lines.join('\n');
        if (!ctx.writeProcessingResultToOutput(nextText, 'text')) return;
        ctx.showMessageSuccess(ctx.settingsTxt.value.msgArrayToTextSuccess(lines.length));
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runExtractValuesByKey = async (ctx: EditorContextMenuCtx, editor: monaco.editor.IStandaloneCodeEditor, extraction: ExtractionSession): Promise<void> => {
    const inputIsCurrent = captureEditorSnapshot(() => ctx.getInputEditor());
    const outputIsCurrent = captureEditorSnapshot(() => ctx.getOutputEditor());
    const isCurrent = () => extraction.isRequestCurrent() && ctx.getInputEditor() === editor && inputIsCurrent() && outputIsCurrent();
    if (!isCurrent()) return;
    const source = ctx.getEditorSelectedOrFullSource(editor);
    if (!source) return;
    if (!source.text.trim()) {
        ctx.showMessageError(ctx.settingsTxt.value.msgContextNoContent);
        return;
    }

    // 先解析 JSON：如果连解析都失败，没必要再让用户输入 key。
    let parsed: unknown;
    let escapeMap: Map<string, string>;
    try {
        const result = parseJsonActionSource(ctx, editor, (data) => data !== null && typeof data === 'object');
        parsed = result.data;
        escapeMap = result.escapeMap;
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
        return;
    }

    // 弹窗让用户输入要提取的 key 名。
    let targetKey = '';
    try {
        const messageBox = await loadJsonToolMessageBox();
        if (!isCurrent()) return;
        const { value } = await runCancellableExtractionPrompt(hooks => messageBox.prompt(
            ctx.settingsTxt.value.promptExtractValuesByKeyMessage,
            ctx.settingsTxt.value.promptExtractValuesByKeyTitle,
            {
                appendTo: getJsonToolOverlayTarget(),
                ...hooks,
                confirmButtonText: ctx.settingsTxt.value.btnConfirm,
                cancelButtonText: ctx.settingsTxt.value.btnCancel,
                inputPlaceholder: ctx.settingsTxt.value.promptExtractValuesByKeyPlaceholder,
                inputValidator: (input: string) => (input && input.trim().length > 0 ? true : ctx.settingsTxt.value.promptExtractValuesByKeyEmpty),
            },
        ), extraction.controller.signal);
        if (!isCurrent()) return;
        targetKey = (value || '').trim();
    } catch (error) {
        if (!isCurrent()) return;
        // 取消弹窗属于预期交互；失败的导入应保持可见以便重试。
        if (error !== 'cancel' && error !== 'close') ctx.showMessageError(ctx.settingsTxt.value.msgUnknownError);
        return;
    }
    if (!targetKey) return;

    try {
        const { values, skippedComplex } = ctx.extractValuesByKey(parsed, targetKey);
        if (values.length === 0 && skippedComplex === 0) {
            ctx.showMessageWarning(ctx.settingsTxt.value.msgExtractValuesByKeyNotFound(targetKey));
            return;
        }
        if (values.length === 0 && skippedComplex > 0) {
            ctx.showMessageWarning(ctx.settingsTxt.value.msgExtractValuesByKeyAllComplex(targetKey, skippedComplex));
            return;
        }
        const nextText = ctx.formatJsonValueForContextAction(values, escapeMap);
        if (!ctx.writeProcessingResultToOutput(nextText, 'json')) return;
        if (skippedComplex > 0) {
            ctx.showMessageSuccess(ctx.settingsTxt.value.msgExtractValuesByKeyPartial(values.length, skippedComplex));
        } else {
            ctx.showMessageSuccess(ctx.settingsTxt.value.msgExtractValuesByKeySuccess(values.length));
        }
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, ctx.settingsTxt.value.msgUnknownError));
    }
};

export const runApplyBatchAffix = (ctx: EditorContextMenuCtx): void => {
    const { affix, settingsTxt } = ctx;
    const prefixMode = affix.prefixMode.value;
    const suffixMode = affix.suffixMode.value;
    const prefix = affix.prefixValue.value;
    const suffix = affix.suffixValue.value;
    const hasPrefixOperation = prefixMode !== 'none' && prefix !== '';
    const hasSuffixOperation = suffixMode !== 'none' && suffix !== '';

    if (!hasPrefixOperation && !hasSuffixOperation) {
        affix.dialogVisible.value = false;
        return;
    }

    const inputEditor = ctx.getInputEditor();
    if (!inputEditor) {
        ctx.showMessageError(settingsTxt.value.msgNoAvailableEditor);
        return;
    }
    const source = ctx.getEditorSelectedOrFullSource(inputEditor);
    if (!source || !source.text.trim()) {
        ctx.showMessageError(settingsTxt.value.msgContextNoContent);
        return;
    }

    try {
        const result = ctx.transformLines(source.text, (line) => {
            let next = line;
            if (hasPrefixOperation && prefixMode === 'add') next = prefix + next;
            else if (hasPrefixOperation && prefixMode === 'remove' && next.startsWith(prefix)) next = next.slice(prefix.length);
            if (hasSuffixOperation && suffixMode === 'add') next = next + suffix;
            else if (hasSuffixOperation && suffixMode === 'remove' && next.endsWith(suffix)) next = next.slice(0, -suffix.length);
            return next;
        });
        if (result === source.text) {
            ctx.showMessageWarning(settingsTxt.value.msgAffixNoChange);
            return;
        }
        if (!ctx.writeProcessingResultToOutput(result, 'text')) return;
        ctx.showMessageSuccess(settingsTxt.value.msgAffixApplied);
        affix.dialogVisible.value = false;
    } catch (error: unknown) {
        ctx.showMessageError(getErrorMessage(error, settingsTxt.value.msgUnknownError));
    }
};

export const runCopyJsonPath = async (ctx: EditorContextMenuCtx, editor: monaco.editor.ICodeEditor, snapshot?: CopyPathSnapshot): Promise<void> => {
    const model = snapshot ? snapshot.model : editor.getModel();
    const position = snapshot ? snapshot.position : editor.getPosition();
    if (!model || !position || model.isDisposed() || editor.getModel() !== model) return;
    if (snapshot && snapshot.version !== undefined && model.getVersionId() !== snapshot.version) return;

    if (model.getLanguageId() !== 'json') {
        ctx.showMessageError(ctx.settingsTxt.value.msgCopyPathJsonOnly);
        return;
    }

    const offset = typeof model.getOffsetAt === 'function' ? model.getOffsetAt(position) : 0;
    if (offset > MAX_JSON_PATH_SCAN_LIMIT) {
        ctx.showMessageWarning(ctx.settingsTxt.value.msgCopyPathTooLarge);
        return;
    }

    const path = ctx.getJsonPathAtPosition(model, position);
    if (!path) {
        ctx.showMessageError(ctx.settingsTxt.value.msgCopyPathUnavailable);
        return;
    }

    try {
        await ctx.copyToClipboard(path);
        ctx.showMessageSuccess(ctx.settingsTxt.value.msgCopyPathSuccess);
    } catch {
        ctx.showMessageError(ctx.settingsTxt.value.msgCopyFail);
    }
};

export const runBase64Transform = async (ctx: EditorContextMenuCtx, editor: monaco.editor.ICodeEditor, mode: 'encode' | 'decode', snapshot: SelectionTransformSnapshot): Promise<void> => {
    const selectedText = getValidSnapshotSelection(editor, snapshot);
    if (!selectedText || !snapshot.selection) return;
    try {
        const { Base64 } = await loadBase64Module();
        if (!getValidSnapshotSelection(editor, snapshot)) return;
        const nextText = mode === 'encode' ? Base64.encode(selectedText) : Base64.decode(selectedText);
        editor.executeEdits(`base64-${mode}`, [{ range: snapshot.selection, text: nextText }]);
        ctx.showMessageSuccess(mode === 'encode' ? ctx.settingsTxt.value.msgBase64EncodeOk : ctx.settingsTxt.value.msgBase64DecodeOk);
    } catch {
        ctx.showMessageError(mode === 'encode' ? ctx.settingsTxt.value.msgBase64EncodeFail : ctx.settingsTxt.value.msgBase64DecodeFail);
    }
};

export const runUrlTransform = (ctx: EditorContextMenuCtx, editor: monaco.editor.ICodeEditor, mode: 'encode' | 'decode', snapshot: SelectionTransformSnapshot): void => {
    const selectedText = getValidSnapshotSelection(editor, snapshot);
    if (!selectedText || !snapshot.selection) return;
    try {
        const nextText = mode === 'encode' ? encodeURIComponent(selectedText) : decodeURIComponent(selectedText);
        editor.executeEdits(`url-${mode}`, [{ range: snapshot.selection, text: nextText }]);
        ctx.showMessageSuccess(mode === 'encode' ? ctx.settingsTxt.value.msgUrlEncodeOk : ctx.settingsTxt.value.msgUrlDecodeOk);
    } catch {
        ctx.showMessageError(mode === 'encode' ? ctx.settingsTxt.value.msgUrlEncodeFail : ctx.settingsTxt.value.msgUrlDecodeFail);
    }
};

export const runDecodeJwt = (ctx: EditorContextMenuCtx, editor: monaco.editor.ICodeEditor, snapshot: SelectionTransformSnapshot): void => {
    const selectedText = getValidSnapshotSelection(editor, snapshot);
    const model = snapshot.model;
    if (!selectedText || !snapshot.selection || !model || model.isDisposed()) return;
    const decoded = buildJwtDecodeResult(selectedText, { parseJson: (text) => ctx.preprocessJSON(text, { preserveNumberLiterals: true, encodingMode: false }) });
    if (!decoded) {
        ctx.showMessageError(ctx.settingsTxt.value.msgDecodeJwtFail);
        return;
    }
    const decodedObjectJson = ctx.formatJsonValueForContextAction(decoded.data, decoded.escapeMap);
    const fullText = model.getValue();
    const startOffset = model.getOffsetAt(snapshot.selection.getStartPosition());
    const endOffset = model.getOffsetAt(snapshot.selection.getEndPosition());
    const span = resolveJwtReplacementSpan(fullText, startOffset, endOffset);
    const mergedRaw = `${fullText.slice(0, span.startOffset)}${decodedObjectJson}${fullText.slice(span.endOffset)}`;
    let nextText = mergedRaw;
    let outputKind: 'json' | 'text' = 'text';
    try {
        const reparsed = ctx.preprocessJSON(mergedRaw, { preserveNumberLiterals: true, encodingMode: false });
        nextText = ctx.formatJsonValueForContextAction(reparsed.data, reparsed.escapeMap);
        outputKind = 'json';
    } catch {
        // 外围文档不是合法 JSON 或部分残缺时，保留拼接后的原始文本输出。
    }
    if (!ctx.writeProcessingResultToOutput(nextText, outputKind)) return;
    ctx.showMessageSuccess(ctx.settingsTxt.value.msgDecodeJwtSuccess);
};
