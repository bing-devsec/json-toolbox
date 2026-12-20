import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Ref } from 'vue';

import { resolveSelectedFoldLevel } from '../components/workbench/folding/useJsonFoldingLevels';
import { detectInputLanguage, type EditorContentLanguage } from '../utils/common';
import { getEffectiveLargeCharThreshold } from '../utils/jsonComplexity';
import type { JsonFormatterOptions } from '../utils/jsonEngine/types';
import { cleanJsonLevelAnalysisInput, getJsonLevelAnalysisPlan, type JsonLevelAnalysisResponse } from '../utils/structure/jsonLevelCore';
import { calculateMaxLevel, JSON_MAX_NESTING_LEVEL } from '../utils/structure/jsonStructure';
import { hasLoneSurrogate } from '../utils/workerTransfer';
import JsonLevelAnalysisWorker from '../workers/jsonLevelAnalysis.worker?worker';

interface UseJsonLevelAnalysisOptions {
    maxLevel: Ref<number>;
    selectedLevel: Ref<number>;
    inputContentLanguage: Ref<EditorContentLanguage>;
    getInputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    getOutputEditor: () => monaco.editor.IStandaloneCodeEditor | null;
    updateInputEditorConfig: (language: EditorContentLanguage) => void;
    preprocessJson: (input: string) => unknown;
    getParserOptions?: () => JsonFormatterOptions;
    resetPrecomputedFoldingInfo: () => void;
    clearOutputFoldingInfo: () => void;
    clearOutputEditor: () => void;
    showDepthLimitError: () => void;
}

/**
 * 管理输入 JSON 的层级分析调度、Worker 生命周期和层级状态。
 * options 提供编辑器访问器、解析函数与状态回调；返回值用于安排、取消及销毁分析任务。
 */
export const useJsonLevelAnalysis = (options: UseJsonLevelAnalysisOptions) => {
    let disposed = false;
    let worker: Worker | null = null;
    let timer: number | null = null;
    let depthLimitTimer: number | null = null;
    let requestId = 0;
    interface AnalysisContext { id: number; model: monaco.editor.ITextModel; version: number; }
    let activeRequest: AnalysisContext | null = null;

    const isCurrent = (request: AnalysisContext) => !disposed && request.id === requestId && !request.model.isDisposed()
        && options.getInputEditor()?.getModel() === request.model && request.model.getVersionId() === request.version;

    /** 只读取模型开头少量行/字符，用于快速判断语言类型，避免复制整份大文件。 */
    const getModelSampleValue = (model: monaco.editor.ITextModel, maxLines: number = 80, maxChars: number = 20000): string => {
        const lineCount = Math.min(model.getLineCount(), maxLines);
        let sample = '';
        for (let line = 1; line <= lineCount && sample.length < maxChars; line++) {
            if (line > 1) sample += '\n';
            sample += model.getLineContent(line);
        }
        return sample.slice(0, maxChars);
    };

    const detachAndTerminateWorker = (target: Worker) => {
        target.onmessage = null;
        target.onerror = null;
        target.onmessageerror = null;
        target.terminate();
    };

    /** 取消当前防抖任务和正在运行的 Worker；无输入参数，也不返回结果。 */
    const cancelPendingLevelAnalysis = () => {
        requestId++;
        if (timer !== null) {
            window.clearTimeout(timer);
            timer = null;
        }
        if (depthLimitTimer !== null) {
            window.clearTimeout(depthLimitTimer);
            depthLimitTimer = null;
        }
        activeRequest = null;
        if (worker) {
            detachAndTerminateWorker(worker);
            worker = null;
        }
    };

    /** 将分析结果写回层级状态；超过 99 层时提示并清空输入/输出。 */
    const applyLevelAnalysisResult = (level: number, request: AnalysisContext) => {
        if (!isCurrent(request)) return;
        if (level > JSON_MAX_NESTING_LEVEL) {
            options.showDepthLimitError();
            options.maxLevel.value = 0;
            options.selectedLevel.value = 0;
            depthLimitTimer = window.setTimeout(() => {
                depthLimitTimer = null;
                if (!isCurrent(request)) return;
                const inputEditor = options.getInputEditor();
                const model = request.model;
                if (inputEditor && model) {
                    const fullRange = model.getFullModelRange();
                    if (!fullRange.isEmpty()) {
                        inputEditor.executeEdits('clear-input-depth-limit', [{ range: fullRange, text: '' }]);
                    }
                }
                if (options.getInputEditor()?.getModel() === model && options.getOutputEditor()) {
                    options.clearOutputFoldingInfo();
                    options.clearOutputEditor();
                }
            }, 100);
            return;
        }

        options.maxLevel.value = level;
        options.selectedLevel.value = resolveSelectedFoldLevel(level, options.selectedLevel.value);
    };

    /** 重置层级选择；clearOutput 为 true 时同时清理折叠统计与预览。 */
    const resetLevelAnalysisState = (clearOutput: boolean = false) => {
        options.maxLevel.value = 0;
        options.selectedLevel.value = 0;
        if (!clearOutput) return;
        options.resetPrecomputedFoldingInfo();
        options.clearOutputEditor();
    };

    /** 懒创建层级分析 Worker，并为失败/消息错误统一回收状态。 */
    const getWorker = () => {
        if (!worker) {
            const ownWorker = new JsonLevelAnalysisWorker();
            worker = ownWorker;
            ownWorker.onmessage = (event: MessageEvent<JsonLevelAnalysisResponse>) => {
                if (worker !== ownWorker) return;
                const { id, level, error } = event.data;
                const request = activeRequest;
                if (!request || id !== request.id) return;
                activeRequest = null;
                detachAndTerminateWorker(ownWorker);
                worker = null;
                if (!isCurrent(request)) return;
                if (error || typeof level !== 'number' || !Number.isInteger(level) || level < 0) {
                    resetLevelAnalysisState();
                    return;
                }
                applyLevelAnalysisResult(level, request);
            };
            const handleWorkerFailure = () => {
                if (worker !== ownWorker) return;
                const request = activeRequest;
                detachAndTerminateWorker(ownWorker);
                worker = null;
                activeRequest = null;
                if (request && isCurrent(request)) resetLevelAnalysisState();
            };
            ownWorker.onerror = handleWorkerFailure;
            ownWorker.onmessageerror = handleWorkerFailure;
        }
        return worker;
    };

    /** 终止并释放层级分析 Worker；无输入参数，也不返回结果。 */
    const destroyLevelAnalysisWorker = () => {
        disposed = true;
        cancelPendingLevelAnalysis();
        if (worker) {
            detachAndTerminateWorker(worker);
            worker = null;
        }
    };

    /**
     * 根据输入模型是否有内容安排一次层级分析。
     * hasModelContent 表示 Monaco 模型是否非空；函数只更新层级状态，不返回结果。
     */
    const scheduleInputLevelAnalysis = (hasModelContent: boolean) => {
        if (disposed) return;
        cancelPendingLevelAnalysis();

        if (!hasModelContent) {
            resetLevelAnalysisState(true);
            return;
        }

        const inputEditor = options.getInputEditor();
        const model = inputEditor?.getModel();
        if (!model || model.isDisposed()) return;
        const request: AnalysisContext = { id: requestId, model, version: model.getVersionId() };
        const plan = getJsonLevelAnalysisPlan(model.getValueLength(), model.getLineCount());

        timer = window.setTimeout(() => {
            timer = null;
            if (!isCurrent(request)) return;

            const languageSample = getModelSampleValue(model);
            if (!languageSample.trim() && model.getValueLength() === 0) {
                resetLevelAnalysisState(true);
                return;
            }

            const detectedLanguage = detectInputLanguage(languageSample);
            if (detectedLanguage !== options.inputContentLanguage.value) {
                options.updateInputEditorConfig(detectedLanguage);
            }
            if (!isCurrent(request)) return;
            if (detectedLanguage !== 'json') {
                resetLevelAnalysisState();
                return;
            }

            let value = model.getValue();
            if (!value) {
                resetLevelAnalysisState(true);
                return;
            }

            try {
                if (plan.useWorker) {
                    activeRequest = request;
                    const targetWorker = getWorker();
                    if (value.length >= getEffectiveLargeCharThreshold() && typeof TextEncoder !== 'undefined' && (plan.mode === 'structural' || !hasLoneSurrogate(value))) {
                        const bytes = new TextEncoder().encode(value);
                        value = '';
                        targetWorker.postMessage({ id: request.id, inputBuffer: bytes.buffer, mode: plan.mode, options: options.getParserOptions?.() }, [bytes.buffer]);
                    } else {
                        const payload = { id: request.id, input: value, mode: plan.mode, options: options.getParserOptions?.() };
                        value = '';
                        targetWorker.postMessage(payload);
                    }
                    return;
                }
                const parsed = options.preprocessJson(cleanJsonLevelAnalysisInput(value));
                value = '';
                applyLevelAnalysisResult(calculateMaxLevel(parsed), request);
            } catch {
                if (activeRequest === request) {
                    if (worker) detachAndTerminateWorker(worker);
                    worker = null;
                    activeRequest = null;
                }
                if (isCurrent(request)) resetLevelAnalysisState();
            }
        }, plan.delay);
    };

    return {
        cancelPendingLevelAnalysis,
        destroyLevelAnalysisWorker,
        scheduleInputLevelAnalysis,
    };
};
