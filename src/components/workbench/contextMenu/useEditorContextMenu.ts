// 右键菜单注册：把 5 类菜单项 + 批量前后缀对话框的菜单壳与权限上下文抽出来，
// 具体执行逻辑延迟到首次点击对应菜单项时由 editorContextMenuHandlers.ts 按需加载，
// 不持有业务数据状态：所有 ref 与工具函数均由 ctx 注入。
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { onBeforeUnmount, type Ref } from 'vue';

import type { SettingsTxt } from '../../../utils/i18n';
import { createRetryableModuleLoader } from '../../../utils/jsonToolLoadController';
import { captureEditorSnapshot, HIDDEN_CONTEXT_MENU_COMMAND_IDS, LARGE_JSON_PATH_LIMIT } from '../../../utils/monaco/editorSnapshot';
import type { SortMethod, SortOrder } from '../../../utils/sort/jsonSort';

export { HIDDEN_CONTEXT_MENU_COMMAND_IDS };

type ContextMenuHandlersModule = typeof import('./editorContextMenuHandlers');

const loadContextMenuHandlers = createRetryableModuleLoader<ContextMenuHandlersModule>(() => import('./editorContextMenuHandlers'));

export type AffixMode = 'none' | 'add' | 'remove';

export interface PreprocessJsonResult {
    data: unknown;
    escapeMap: Map<string, string>;
}

interface EditorSelectedSource {
    text: string;
    replaceRange: monaco.Range | null;
    isSelection: boolean;
}

export interface EditorContextMenuCtx {
    // i18n
    settingsTxt: Ref<SettingsTxt>;

    // 编辑器引用（用 getter 避免循环引用，主文件还没创建编辑器时 composable 也能初始化）
    getInputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    getOutputEditor: () => monaco.editor.IStandaloneCodeEditor | null;

    // 排序设置（与设置面板共用）
    sortMethod: Ref<SortMethod>;
    sortOrder: Ref<SortOrder>;

    // 批量前后缀对话框状态
    affix: {
        dialogVisible: Ref<boolean>;
        prefixMode: Ref<AffixMode>;
        suffixMode: Ref<AffixMode>;
        prefixValue: Ref<string>;
        suffixValue: Ref<string>;
    };

    // 通知
    showMessageSuccess: (msg: string) => void;
    showMessageWarning: (msg: string) => void;
    showMessageError: (msg: string) => void;

    // 共享工具：写出口与基础工具
    writeProcessingResultToOutput: (text: string, outputKind: 'json' | 'text') => boolean;
    getEditorSelectedOrFullSource: (editor: monaco.editor.IStandaloneCodeEditor) => EditorSelectedSource | null;
    transformLines: (raw: string, transform: (line: string) => string) => string;
    buildArrayFromTextLines: (raw: string) => string;
    preprocessJSON: (input: string, options?: { preserveNumberLiterals?: boolean; encodingMode?: boolean }) => PreprocessJsonResult;
    formatJsonValueForContextAction: (data: unknown, escapeMap?: Map<string, string>, compressed?: boolean) => string;
    dedupeSimpleArray: (arr: unknown[], escapeMap?: ReadonlyMap<string, string>) => unknown[];
    extractValuesByKey: (data: unknown, targetKey: string) => { values: unknown[]; skippedComplex: number };
    sendInputContentToDiff: (side: 'left' | 'right') => void | Promise<void>;
    sendContentToDiff: (side: 'left' | 'right', content: string, emptyMessage?: string) => void | Promise<void>;
    setInputSendToDiffContextKeys: (left: { set: (v: boolean) => void } | null, right: { set: (v: boolean) => void } | null) => void;
    getJsonPathAtPosition: (model: monaco.editor.ITextModel, position: monaco.Position) => string | null;
    copyToClipboard: (text: string) => void | Promise<void>;
}

interface MonacoContextMenuActionLike {
    id?: string;
    label?: string;
    class?: string;
    actions?: MonacoContextMenuActionLike[];
}

interface MonacoContextMenuContributionLike {
    _getMenuActions?: (model: monaco.editor.ITextModel, menuId: unknown) => MonacoContextMenuActionLike[];
}

const hiddenContextMenuIdsByContribution = new WeakMap<MonacoContextMenuContributionLike, readonly string[]>();

/**
 * 为普通/Diff Monaco 注册项目自定义右键菜单。
 * 只负责注册 action 与权限上下文，具体 JSON/文本变换由 ctx 注入并按需加载执行器。
 */
export function useEditorContextMenu(ctx: EditorContextMenuCtx) {
    let disposed = false;
    let extractionRequest = 0;
    let activeExtraction: AbortController | null = null;
    const cancelPendingExtraction = () => {
        extractionRequest++;
        activeExtraction?.abort();
        activeExtraction = null;
    };
    const beginExtraction = () => {
        cancelPendingExtraction();
        const request = extractionRequest;
        const controller = new AbortController();
        activeExtraction = controller;
        return {
            controller,
            isRequestCurrent: () => !disposed && !controller.signal.aborted && request === extractionRequest,
            finish: () => {
                if (activeExtraction === controller) activeExtraction = null;
            },
        };
    };
    onBeforeUnmount(() => { disposed = true; cancelPendingExtraction(); });

    const {
        settingsTxt,
        affix,
        sendInputContentToDiff,
        sendContentToDiff,
        setInputSendToDiffContextKeys,
    } = ctx;

    const createActionRegistrar = (editor: monaco.editor.IStandaloneCodeEditor) => {
        const disposables: monaco.IDisposable[] = [];
        const addAction = (action: monaco.editor.IActionDescriptor) => {
            const disposable = editor.addAction(action);
            if (disposable && typeof disposable.dispose === 'function') disposables.push(disposable);
        };
        return { disposables, addAction };
    };

    const runWithHandlers = async (editor: monaco.editor.IStandaloneCodeEditor, runner: (handlers: ContextMenuHandlersModule) => void | Promise<void>) => {
        const isEditorCurrent = captureEditorSnapshot(() => editor);
        const isOutputCurrent = captureEditorSnapshot(() => ctx.getOutputEditor());
        const handlers = await loadContextMenuHandlers();
        if (disposed || !isEditorCurrent() || !isOutputCurrent()) return;
        await runner(handlers);
    };

    const captureSelectionSnapshot = (editor: monaco.editor.ICodeEditor) => {
        const model = editor.getModel();
        return {
            selection: editor.getSelection(),
            model,
            version: model?.getVersionId(),
        };
    };

    const captureCopyPathSnapshot = (editor: monaco.editor.ICodeEditor) => {
        const model = editor.getModel();
        return {
            model,
            version: model?.getVersionId(),
            position: editor.getPosition(),
        };
    };

    const runJwtDecodeAction = async (ed: monaco.editor.ICodeEditor) => {
        const snapshot = captureSelectionSnapshot(ed);
        const isOutputCurrent = captureEditorSnapshot(() => ctx.getOutputEditor());
        const handlers = await loadContextMenuHandlers();
        if (disposed || !isOutputCurrent()) return;
        handlers.runDecodeJwt(ctx, ed, snapshot);
    };

    /**
     * 文本处理 + 数组处理：注册到普通模式 inputEditor 的右键菜单。
     * 数组组（4_array）：数组排序、数组去重、数组转文本行、按 key 提取 value
     * 文本组（5_text）：文本行排序、文本行去重、文本行转数组、去除空行、去除每行前后空格、批量添加 / 移除前后缀
     */
    const registerProcessingActions = (editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable[] => {
        const { disposables, addAction } = createActionRegistrar(editor);

        addAction({
            id: 'json-tool-text-to-array',
            label: settingsTxt.value.ctxTextToArray,
            contextMenuGroupId: '5_text',
            contextMenuOrder: 3,
            run: () => runWithHandlers(editor, (handlers) => handlers.runTextToArray(ctx, editor)),
        });

        addAction({
            id: 'json-tool-batch-affix',
            label: settingsTxt.value.ctxBatchAffix,
            contextMenuGroupId: '5_text',
            contextMenuOrder: 6,
            run: () => {
                const model = editor.getModel() as { getValueLength?: () => number } | null;
                const valueLength = typeof model?.getValueLength === 'function' ? model.getValueLength() : null;
                if (valueLength === 0) {
                    ctx.showMessageError(settingsTxt.value.msgContextNoContent);
                    return;
                }
                if (valueLength === null || valueLength <= LARGE_JSON_PATH_LIMIT) {
                    const source = ctx.getEditorSelectedOrFullSource(editor);
                    if (!source || !source.text.trim()) {
                        ctx.showMessageError(settingsTxt.value.msgContextNoContent);
                        return;
                    }
                }
                // 打开对话框前不预填上次的值，也不默认选择操作，避免误处理。
                affix.prefixMode.value = 'none';
                affix.suffixMode.value = 'none';
                affix.prefixValue.value = '';
                affix.suffixValue.value = '';
                affix.dialogVisible.value = true;
            },
        });

        addAction({
            id: 'json-tool-remove-blank-lines',
            label: settingsTxt.value.ctxRemoveBlankLines,
            contextMenuGroupId: '5_text',
            contextMenuOrder: 4,
            run: () => runWithHandlers(editor, (handlers) => handlers.runRemoveBlankLines(ctx, editor)),
        });

        addAction({
            id: 'json-tool-trim-lines',
            label: settingsTxt.value.ctxTrimLines,
            contextMenuGroupId: '5_text',
            contextMenuOrder: 5,
            run: () => runWithHandlers(editor, (handlers) => handlers.runTrimLines(ctx, editor)),
        });

        addAction({
            id: 'json-tool-line-sort',
            label: settingsTxt.value.ctxLineSort,
            contextMenuGroupId: '5_text',
            contextMenuOrder: 1,
            run: () => runWithHandlers(editor, (handlers) => handlers.runLineSort(ctx, editor)),
        });

        addAction({
            id: 'json-tool-line-dedupe',
            label: settingsTxt.value.ctxLineDedupe,
            contextMenuGroupId: '5_text',
            contextMenuOrder: 2,
            run: () => runWithHandlers(editor, (handlers) => handlers.runLineDedupe(ctx, editor)),
        });

        addAction({
            id: 'json-tool-array-sort',
            label: settingsTxt.value.ctxArraySort,
            contextMenuGroupId: '4_array',
            contextMenuOrder: 1,
            run: () => runWithHandlers(editor, (handlers) => handlers.runArraySort(ctx, editor)),
        });

        addAction({
            id: 'json-tool-array-dedupe',
            label: settingsTxt.value.ctxArrayDedupe,
            contextMenuGroupId: '4_array',
            contextMenuOrder: 2,
            run: () => runWithHandlers(editor, (handlers) => handlers.runArrayDedupe(ctx, editor)),
        });

        addAction({
            id: 'json-tool-array-to-text',
            label: settingsTxt.value.ctxArrayToText,
            contextMenuGroupId: '4_array',
            contextMenuOrder: 3,
            run: () => runWithHandlers(editor, (handlers) => handlers.runArrayToText(ctx, editor)),
        });

        addAction({
            id: 'json-tool-extract-values-by-key',
            label: settingsTxt.value.ctxExtractValuesByKey,
            contextMenuGroupId: '4_array',
            contextMenuOrder: 4,
            run: async () => {
                const extraction = beginExtraction();
                try {
                    const handlers = await loadContextMenuHandlers();
                    if (!extraction.isRequestCurrent()) return;
                    await handlers.runExtractValuesByKey(ctx, editor, extraction);
                } finally {
                    extraction.finish();
                }
            },
        });
        return disposables;
    };

    const applyBatchAffix = async (): Promise<void> => {
        const handlers = await loadContextMenuHandlers();
        if (disposed) return;
        handlers.runApplyBatchAffix(ctx);
    };

    /**
     * 「发送当前内容到 Diff 左 / 右」两项菜单：仅在普通模式 inputEditor 注册。
     * 普通模式下始终显示；若目标 diff 草稿已有内容，执行时由 useDiffMode 弹窗确认是否覆盖并清除原数据。
     * ContextKey 仅依赖是否处于 Diff 模式，不读取输入区全文，避免大文件编辑卡顿。
     */
    const registerInputDiffTransferActions = (editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable[] => {
        const { disposables, addAction } = createActionRegistrar(editor);
        const leftKey = editor.createContextKey<boolean>('jsonToolCanSendToDiffLeft', false);
        const rightKey = editor.createContextKey<boolean>('jsonToolCanSendToDiffRight', false);
        setInputSendToDiffContextKeys(leftKey, rightKey);

        addAction({
            id: 'json-tool-send-to-diff-left',
            label: settingsTxt.value.ctxSendToDiffLeft,
            contextMenuGroupId: '2_diff',
            contextMenuOrder: 1,
            precondition: 'jsonToolCanSendToDiffLeft',
            run: () => sendInputContentToDiff('left'),
        });

        addAction({
            id: 'json-tool-send-to-diff-right',
            label: settingsTxt.value.ctxSendToDiffRight,
            contextMenuGroupId: '2_diff',
            contextMenuOrder: 2,
            precondition: 'jsonToolCanSendToDiffRight',
            run: () => sendInputContentToDiff('right'),
        });
        return disposables;
    };

    const registerOutputDiffTransferActions = (editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable[] => {
        const { disposables, addAction } = createActionRegistrar(editor);
        const leftKey = editor.createContextKey<boolean>('jsonToolCanSendToDiffLeft', false);
        const rightKey = editor.createContextKey<boolean>('jsonToolCanSendToDiffRight', false);
        setInputSendToDiffContextKeys(leftKey, rightKey);

        addAction({
            id: 'json-tool-output-send-to-diff-left',
            label: settingsTxt.value.ctxSendToDiffLeft,
            contextMenuGroupId: '2_diff',
            contextMenuOrder: 1,
            precondition: 'jsonToolCanSendToDiffLeft',
            run: (ed) => sendContentToDiff('left', ctx.getEditorSelectedOrFullSource(ed as monaco.editor.IStandaloneCodeEditor)?.text ?? '', settingsTxt.value.msgTransferOutputEmpty),
        });

        addAction({
            id: 'json-tool-output-send-to-diff-right',
            label: settingsTxt.value.ctxSendToDiffRight,
            contextMenuGroupId: '2_diff',
            contextMenuOrder: 2,
            precondition: 'jsonToolCanSendToDiffRight',
            run: (ed) => sendContentToDiff('right', ctx.getEditorSelectedOrFullSource(ed as monaco.editor.IStandaloneCodeEditor)?.text ?? '', settingsTxt.value.msgTransferOutputEmpty),
        });
        return disposables;
    };

    /**
     * 注册始终显示的剪贴板菜单项，文案走本地 i18n；
     * 实际执行仍复用 Monaco 内置 cut/copy/paste 命令，避免重复维护浏览器兼容细节。
     */
    const registerClipboardActions = (editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable[] => {
        const { disposables, addAction } = createActionRegistrar(editor);
        const runClipboardCommand = (commandId: string) => {
            editor.focus();
            editor.trigger('json-tool-context-menu', commandId, null);
        };

        addAction({
            id: 'json-tool-cut',
            label: settingsTxt.value.ctxCut,
            contextMenuGroupId: '1_clipboard',
            contextMenuOrder: 1,
            run: () => runClipboardCommand('editor.action.clipboardCutAction'),
        });

        addAction({
            id: 'json-tool-copy',
            label: settingsTxt.value.ctxCopy,
            contextMenuGroupId: '1_clipboard',
            contextMenuOrder: 2,
            run: () => runClipboardCommand('editor.action.clipboardCopyAction'),
        });

        addAction({
            id: 'json-tool-copy-path',
            label: settingsTxt.value.ctxCopyPath,
            contextMenuGroupId: '1_clipboard',
            contextMenuOrder: 2.5,
            run: async (ed) => {
                const snapshot = captureCopyPathSnapshot(ed);
                const handlers = await loadContextMenuHandlers();
                if (disposed) return;
                await handlers.runCopyJsonPath(ctx, ed, snapshot);
            },
        });

        addAction({
            id: 'json-tool-paste',
            label: settingsTxt.value.ctxPaste,
            contextMenuGroupId: '1_clipboard',
            contextMenuOrder: 3,
            run: () => runClipboardCommand('editor.action.clipboardPasteAction'),
        });
        return disposables;
    };

    const registerReadonlyClipboardActions = (editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable[] => {
        const { disposables, addAction } = createActionRegistrar(editor);
        const runClipboardCommand = (commandId: string) => {
            editor.focus();
            editor.trigger('json-tool-context-menu', commandId, null);
        };

        addAction({
            id: 'json-tool-readonly-copy',
            label: settingsTxt.value.ctxCopy,
            contextMenuGroupId: '1_clipboard',
            contextMenuOrder: 1,
            run: () => runClipboardCommand('editor.action.clipboardCopyAction'),
        });

        addAction({
            id: 'json-tool-readonly-copy-path',
            label: settingsTxt.value.ctxCopyPath,
            contextMenuGroupId: '1_clipboard',
            contextMenuOrder: 2,
            run: async (ed) => {
                const snapshot = captureCopyPathSnapshot(ed);
                const handlers = await loadContextMenuHandlers();
                if (disposed) return;
                await handlers.runCopyJsonPath(ctx, ed, snapshot);
            },
        });

        addAction({
            id: 'json-tool-readonly-decode-jwt',
            label: settingsTxt.value.ctxDecodeJwt,
            contextMenuGroupId: '3_encoding',
            contextMenuOrder: 1,
            precondition: 'editorHasSelection',
            run: (ed) => runJwtDecodeAction(ed),
        });
        return disposables;
    };

    /**
     * 给编辑器注册「Base64 编解码 / URL 编解码（以及普通模式下的解析 JWT）」右键菜单 action。
     * 普通模式与 Diff 模式（左右两个 Monaco）共用此函数，
     * 文案使用 settingsTxt 计算属性，自动根据 props.locale 切换中英文。
     */
    const registerEncodingActions = (editor: monaco.editor.IStandaloneCodeEditor, options?: { includeJwtDecode?: boolean }): monaco.IDisposable[] => {
        const { disposables, addAction } = createActionRegistrar(editor);
        const runBase64Action = async (ed: monaco.editor.ICodeEditor, mode: 'encode' | 'decode') => {
            const snapshot = captureSelectionSnapshot(ed);
            const handlers = await loadContextMenuHandlers();
            if (disposed) return;
            await handlers.runBase64Transform(ctx, ed, mode, snapshot);
        };
        const runUrlAction = async (ed: monaco.editor.ICodeEditor, mode: 'encode' | 'decode') => {
            const snapshot = captureSelectionSnapshot(ed);
            const handlers = await loadContextMenuHandlers();
            if (disposed) return;
            handlers.runUrlTransform(ctx, ed, mode, snapshot);
        };

        addAction({
            id: 'base64-encode',
            label: settingsTxt.value.ctxBase64Encode,
            contextMenuGroupId: '3_encoding',
            contextMenuOrder: 1,
            precondition: 'editorHasSelection',
            run: (ed) => runBase64Action(ed, 'encode'),
        });

        addAction({
            id: 'base64-decode',
            label: settingsTxt.value.ctxBase64Decode,
            contextMenuGroupId: '3_encoding',
            contextMenuOrder: 2,
            precondition: 'editorHasSelection',
            run: (ed) => runBase64Action(ed, 'decode'),
        });

        addAction({
            id: 'url-encode',
            label: settingsTxt.value.ctxUrlEncode,
            contextMenuGroupId: '3_encoding',
            contextMenuOrder: 3,
            precondition: 'editorHasSelection',
            run: (ed) => runUrlAction(ed, 'encode'),
        });

        addAction({
            id: 'url-decode',
            label: settingsTxt.value.ctxUrlDecode,
            contextMenuGroupId: '3_encoding',
            contextMenuOrder: 4,
            precondition: 'editorHasSelection',
            run: (ed) => runUrlAction(ed, 'decode'),
        });

        if (options?.includeJwtDecode) {
            addAction({
                id: 'jwt-decode',
                label: settingsTxt.value.ctxDecodeJwt,
                contextMenuGroupId: '3_encoding',
                contextMenuOrder: 5,
                precondition: 'editorHasSelection',
                run: (ed) => runJwtDecodeAction(ed),
            });
        }
        return disposables;
    };

    /**
     * Monaco 暂无公开 API 可按命令 id 隐藏单个内置右键菜单项，
     * 这里在 editor 实例级别包装私有 _getMenuActions，仅过滤指定命令。
     */
    const filterBuiltinContextMenuActions = (editor: monaco.editor.IStandaloneCodeEditor, hiddenCommandIds: readonly string[]) => {
        if (hiddenCommandIds.length === 0) return;

        const contribution = editor.getContribution('editor.contrib.contextmenu') as MonacoContextMenuContributionLike | null;
        if (!contribution || typeof contribution._getMenuActions !== 'function') return;

        const previousHiddenIds = hiddenContextMenuIdsByContribution.get(contribution);
        const nextHiddenIds = Array.from(new Set([...(previousHiddenIds ?? []), ...hiddenCommandIds]));
        if (
            previousHiddenIds &&
            nextHiddenIds.length === previousHiddenIds.length &&
            nextHiddenIds.every((id) => previousHiddenIds.includes(id))
        ) {
            return;
        }

        const originalGetMenuActions = contribution._getMenuActions.bind(contribution);
        hiddenContextMenuIdsByContribution.set(contribution, nextHiddenIds);

        const isSeparator = (action: MonacoContextMenuActionLike) => action.class === 'separator' || action.label === '';

        const trimSeparators = (actions: MonacoContextMenuActionLike[]) => {
            const trimmed: MonacoContextMenuActionLike[] = [];

            actions.forEach((action) => {
                if (isSeparator(action)) {
                    if (trimmed.length === 0 || isSeparator(trimmed[trimmed.length - 1])) {
                        return;
                    }
                }
                trimmed.push(action);
            });

            while (trimmed.length > 0 && isSeparator(trimmed[trimmed.length - 1])) {
                trimmed.pop();
            }

            return trimmed;
        };

        const filterActions = (actions: MonacoContextMenuActionLike[]): MonacoContextMenuActionLike[] => {
            const filtered = actions
                .filter((action) => !nextHiddenIds.includes(action.id ?? ''))
                .map((action) => {
                    if (!action.actions) return action;
                    return {
                        ...action,
                        actions: filterActions(action.actions),
                    };
                });

            return trimSeparators(filtered);
        };

        contribution._getMenuActions = (model, menuId) => filterActions(originalGetMenuActions(model, menuId));
    };

    return {
        registerProcessingActions,
        cancelPendingExtraction,
        registerInputDiffTransferActions,
        registerOutputDiffTransferActions,
        registerClipboardActions,
        registerReadonlyClipboardActions,
        registerEncodingActions,
        filterBuiltinContextMenuActions,
        applyBatchAffix,
    };
}
