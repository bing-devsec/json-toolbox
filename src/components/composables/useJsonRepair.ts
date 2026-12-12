import { onBeforeUnmount, ref } from 'vue';

import { startCompressTask, startFormatTask, startUnescapeTask, type FormatTask, type UnescapeTask } from '../utils/formatWorkerClient';
import type { JsonFormatterOptions } from '../utils/jsonEngine/types';

/**
 * 管理一次格式化/修复任务的生命周期。
 * 新任务会取消旧任务；requestId 防止已取消任务的进度和结果回写。
 */
export function useJsonRepair(createTask: typeof startFormatTask = startFormatTask, createCompressTask: typeof startCompressTask = startCompressTask, createUnescapeTask: typeof startUnescapeTask = startUnescapeTask) {
    const busy = ref(false);
    const repairing = ref(false);
    const showLoading = ref(false);
    const comparisonId = ref('');
    let task: FormatTask | UnescapeTask | undefined;
    let requestId = 0;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    function clearRepairState() {
        clearTimeout(progressTimer);
        progressTimer = undefined;
        repairing.value = false;
        showLoading.value = false;
    }
    /** 取消当前任务并清理忙碌/修复进度，不抛错。 */
    function cancel() { requestId++; task?.cancel(); task = undefined; busy.value = false; clearRepairState(); }
    /** 启动可取消的格式化任务；busy、阶段和 comparisonId 仅由最新请求更新。 */
    async function format(input: string, options: JsonFormatterOptions, repairEnabled: boolean) {
        cancel();
        const id = ++requestId;
        busy.value = true;
        try {
            task = createTask(input, options, repairEnabled, (next) => {
                if (id !== requestId) return;
                // Only a failed compatible parse can enter repair. Keep this state through reparse/format/save.
                if (repairEnabled && next === 'repairing' && !repairing.value) {
                    repairing.value = true;
                    progressTimer = setTimeout(() => {
                        progressTimer = undefined;
                        if (id === requestId && busy.value) showLoading.value = true;
                    }, 300);
                }
            });
            input = '';
            const result = await task.promise;
            if (id !== requestId) return;
            comparisonId.value = result.comparisonId || '';
            return result;
        } finally {
            if (id === requestId) { task = undefined; busy.value = false; clearRepairState(); }
        }
    }
    async function compress(input: string, options: JsonFormatterOptions, escapeOutput: boolean = false) {
        cancel();
        const id = ++requestId;
        busy.value = true;
        try {
            task = createCompressTask(input, options, escapeOutput);
            input = '';
            const result = await task.promise;
            if (id !== requestId) return;
            return result;
        } finally {
            if (id === requestId) { task = undefined; busy.value = false; clearRepairState(); }
        }
    }
    async function unescape(input: string, options: JsonFormatterOptions, recursive: boolean = true) {
        cancel();
        const id = ++requestId;
        busy.value = true;
        try {
            task = createUnescapeTask(input, options, recursive);
            input = '';
            const result = await task.promise;
            if (id !== requestId) return;
            return result;
        } finally {
            if (id === requestId) { task = undefined; busy.value = false; clearRepairState(); }
        }
    }
    onBeforeUnmount(cancel);
    return { busy, repairing, showLoading, comparisonId, format, compress, unescape, cancel };
}
