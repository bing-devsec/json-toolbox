import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';

import { showMessageWarning } from '@/utils/jsonToolMessage';

import type { SettingsTxt } from '../utils/i18n';
import { getChangedLineRanges } from '../utils/monaco/changedLineRanges';
import { JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD } from '../utils/monaco/editorWordWrap';

import type { WorkbenchRuntimeState } from './context';

export type LongLineEditorSide = 'input' | 'output';

export interface UseEditorLongLineGuardDeps {
    props: { locale?: 'zh' | 'en' };
    runtime: WorkbenchRuntimeState;
    settingsTxt: ComputedRef<SettingsTxt>;
    wordWrap: Ref<boolean>;
    scheduleTrackedEditorTimer: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
    onSyncWordWrap: () => void;
}

/**
 * 超长单行保护与视图单行/自动换行切换。
 */
export function useEditorLongLineGuard(deps: UseEditorLongLineGuardDeps) {
    const {
        props,
        runtime,
        settingsTxt,
        wordWrap,
        scheduleTrackedEditorTimer,
        onSyncWordWrap,
    } = deps;

    const isLongLineWrapLocked = ref(false);
    const inputHasUnsafeLongLine = ref(false);
    const outputHasUnsafeLongLine = ref(false);
    // Detection alone keeps Monaco's native single-line + Show more behavior.
    // Wrapping is requested only when the user explicitly expands an unsafe line.
    const inputLongLineWrapRequested = ref(false);
    const outputLongLineWrapRequested = ref(false);
    // wordWrap=true 的历史语义是“单行显示”。保护状态只覆盖被展开的一侧，
    // 另一侧继续使用用户偏好；这也是左右状态栏独立恢复按钮的基础。
    const inputEffectiveSingleLine = computed(() => (inputLongLineWrapRequested.value ? false : wordWrap.value));
    const outputEffectiveSingleLine = computed(() => (outputLongLineWrapRequested.value ? false : wordWrap.value));

    const longLineDetectionRevision: Record<LongLineEditorSide, number> = { input: 0, output: 0 };
    const longLineScannedModels: Record<LongLineEditorSide, monaco.editor.ITextModel | null> = { input: null, output: null };

    const syncLongLineWrapLock = () => {
        const shouldLock = inputLongLineWrapRequested.value || outputLongLineWrapRequested.value;
        const wasLocked = isLongLineWrapLocked.value;
        isLongLineWrapLocked.value = shouldLock;
        // Even when the global lock was already on, the newly requested side still
        // needs its own forced-wrap options applied. Only the warning is transition-based.
        onSyncWordWrap();

        if (shouldLock && !wasLocked) {
            const locale = props.locale === 'en' ? 'en-US' : 'zh-CN';
            showMessageWarning(settingsTxt.value.msgLongLineWrapForced(JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD.toLocaleString(locale)), 7000);
        }
    };

    const restoreLongLinePreview = (side: LongLineEditorSide) => {
        const requested = side === 'input' ? inputLongLineWrapRequested : outputLongLineWrapRequested;
        if (!requested.value) return;
        requested.value = false;
        syncLongLineWrapLock();
    };

    const setUnsafeLongLinePresence = (side: LongLineEditorSide, hasUnsafeLongLine: boolean) => {
        const target = side === 'input' ? inputHasUnsafeLongLine : outputHasUnsafeLongLine;
        const requested = side === 'input' ? inputLongLineWrapRequested : outputLongLineWrapRequested;
        const clearsRequest = !hasUnsafeLongLine && requested.value;
        if (!hasUnsafeLongLine) requested.value = false;
        if (target.value === hasUnsafeLongLine && !clearsRequest) return;
        target.value = hasUnsafeLongLine;
        syncLongLineWrapLock();
    };

    const requestLongLineWrap = (side: LongLineEditorSide) => {
        const requested = side === 'input' ? inputLongLineWrapRequested : outputLongLineWrapRequested;
        requested.value = true;
        syncLongLineWrapLock();
    };

    // 大文件按时间片扫描，避免为了判断是否存在一条超长行而阻塞百万行文件的主线程。
    // 单行转义结果走同步快路径，因此会在 Monaco 首次渲染前立即开启保护。
    const scheduleUnsafeLongLineDetection = (side: LongLineEditorSide, editor: monaco.editor.IStandaloneCodeEditor | null, event?: monaco.editor.IModelContentChangedEvent) => {
        const revision = ++longLineDetectionRevision[side];
        const model = editor?.getModel();
        if (!model || model.isDisposed()) {
            longLineScannedModels[side] = null;
            setUnsafeLongLinePresence(side, false);
            return;
        }

        if (model.getValueLength() <= JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) {
            longLineScannedModels[side] = model;
            setUnsafeLongLinePresence(side, false);
            return;
        }

        const lineCount = model.getLineCount();
        if (lineCount === 1) {
            longLineScannedModels[side] = model;
            setUnsafeLongLinePresence(side, model.getLineLength(1) > JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD);
            return;
        }

        const hadUnsafeLine = side === 'input' ? inputHasUnsafeLongLine.value : outputHasUnsafeLongLine.value;
        const canScanChanges = event && !event.isFlush && longLineScannedModels[side] === model && !hadUnsafeLine;
        const ranges = canScanChanges ? getChangedLineRanges(event.changes, lineCount) : [{ start: 1, end: lineCount }];
        longLineScannedModels[side] = null;
        let rangeIndex = 0;
        let lineNumber = ranges[0]?.start ?? lineCount + 1;
        const scanTimeSlice = () => {
            if (longLineDetectionRevision[side] !== revision || model.isDisposed() || editor?.getModel() !== model) return;

            const startedAt = performance.now();
            let inspected = 0;
            while (rangeIndex < ranges.length && inspected < 50000) {
                if (model.getLineLength(lineNumber) > JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) {
                    longLineScannedModels[side] = model;
                    setUnsafeLongLinePresence(side, true);
                    return;
                }
                lineNumber++;
                if (lineNumber > ranges[rangeIndex].end) {
                    rangeIndex++;
                    lineNumber = ranges[rangeIndex]?.start ?? lineCount + 1;
                }
                inspected++;
                if (inspected % 1024 === 0 && performance.now() - startedAt >= 8) break;
            }

            if (rangeIndex >= ranges.length) {
                longLineScannedModels[side] = model;
                setUnsafeLongLinePresence(side, false);
                return;
            }
            scheduleTrackedEditorTimer(scanTimeSlice, 0);
        };

        scanTimeSlice();
    };

    // 异步扫描尚未完成前，用户也可能点击 Monaco 的 “Show more”。捕获危险长度并立即进入
    // 强制换行保护；安全长度继续交给 Monaco 原生 longLinesHelper 展开。
    const handleUnsafeLongLineMouseDown = (event: MouseEvent, side: LongLineEditorSide) => {
        const element = event.target instanceof Element ? event.target : null;
        if (!element?.closest('.mtkoverflow')) return;

        const editor = side === 'input' ? runtime.inputEditor : runtime.outputEditor;
        const model = editor?.getModel();
        if (!editor || !model || model.isDisposed()) return;

        const mouseTarget = editor.getTargetAtClientPoint(event.clientX, event.clientY);
        const lineNumber = mouseTarget?.position?.lineNumber;
        const lineLength = lineNumber ? model.getLineLength(lineNumber) : model.getLineCount() === 1 ? model.getLineLength(1) : model.getValueLength();
        // Monaco's longLinesHelper does not expand only this line: it sets the
        // editor-wide stopRenderingLineAfter option. If any line in this editor is
        // unsafe, clicking *any* Show more must be intercepted; otherwise a short
        // line's button can expand an unsafe line elsewhere without protection.
        const editorHasUnsafeLine = side === 'input' ? inputHasUnsafeLongLine.value : outputHasUnsafeLongLine.value;
        if (!editorHasUnsafeLine && lineLength <= JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD) return;

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        // Expanding this line is the explicit opt-in to wrapping. Until this click,
        // the editor keeps Monaco's native single-line preview + Show more control.
        setUnsafeLongLinePresence(side, true);
        requestLongLineWrap(side);
    };

    const resetLongLineGuardSide = (side: LongLineEditorSide) => {
        longLineDetectionRevision[side]++;
        longLineScannedModels[side] = null;
        if (side === 'input') {
            inputHasUnsafeLongLine.value = false;
            inputLongLineWrapRequested.value = false;
        } else {
            outputHasUnsafeLongLine.value = false;
            outputLongLineWrapRequested.value = false;
        }
        isLongLineWrapLocked.value = inputLongLineWrapRequested.value || outputLongLineWrapRequested.value;
    };

    watch(wordWrap, () => {
        inputLongLineWrapRequested.value = false;
        outputLongLineWrapRequested.value = false;
        isLongLineWrapLocked.value = false;
    });

    return {
        inputHasUnsafeLongLine,
        outputHasUnsafeLongLine,
        inputLongLineWrapRequested,
        outputLongLineWrapRequested,
        inputEffectiveSingleLine,
        outputEffectiveSingleLine,
        restoreLongLinePreview,
        scheduleUnsafeLongLineDetection,
        handleUnsafeLongLineMouseDown,
        resetLongLineGuardSide,
    };
}
