import { nextTick, ref, type Ref } from 'vue';

import { reorderFieldPaths, type MaskingRule } from '../utils/masking/maskingEngine';

export function useMaskingRuleDrag(
    currentRule: Ref<MaskingRule>,
    clearFieldPathInputCaches: () => void,
) {
    const dragReadyIndex = ref<number | null>(null);
    const draggingIndex = ref<number | null>(null);
    const dropIndicatorIndex = ref<number | null>(null);

    const clearDragReady = () => {
        dragReadyIndex.value = null;
    };

    const clearDragReadyListeners = () => {
        if (typeof window === 'undefined') return;
        window.removeEventListener('pointerup', clearDragReady);
        window.removeEventListener('mouseup', clearDragReady);
    };

    const clearDragState = () => {
        draggingIndex.value = null;
        dropIndicatorIndex.value = null;
        dragReadyIndex.value = null;
        clearDragReadyListeners();
    };

    const onDragHandlePressStart = (index: number) => {
        if (currentRule.value.fieldPaths.length <= 1) return;
        dragReadyIndex.value = index;
        if (typeof window !== 'undefined') {
            clearDragReadyListeners();
            window.addEventListener('pointerup', clearDragReady, { once: true });
            window.addEventListener('mouseup', clearDragReady, { once: true });
        }
    };

    const onFieldPathDragStart = (index: number, event: DragEvent) => {
        if (currentRule.value.fieldPaths.length <= 1 || dragReadyIndex.value !== index) {
            event.preventDefault();
            return;
        }
        draggingIndex.value = index;
        dropIndicatorIndex.value = index;
        if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', String(index));
        }
    };

    const onFieldPathDragOver = (index: number, event: DragEvent) => {
        if (draggingIndex.value === null) return;
        event.preventDefault();
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'move';
        }
        const target = event.currentTarget as HTMLElement | null;
        if (!target) {
            dropIndicatorIndex.value = index;
            return;
        }
        const rect = target.getBoundingClientRect();
        dropIndicatorIndex.value = event.clientY < rect.top + rect.height / 2 ? index : index + 1;
    };

    const onFieldPathsContainerDragOver = (event: DragEvent) => {
        if (draggingIndex.value === null) return;
        event.preventDefault();
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'move';
        }
        if (dropIndicatorIndex.value === null) {
            dropIndicatorIndex.value = currentRule.value.fieldPaths.length;
        }
    };

    const commitFieldPathReorder = (fromIndex: number, targetInsertIndex: number) => {
        const nextPaths = reorderFieldPaths(currentRule.value.fieldPaths, fromIndex, targetInsertIndex);
        const changed = nextPaths.some((item, idx) => item !== currentRule.value.fieldPaths[idx]);
        if (!changed) return;

        currentRule.value.fieldPaths = nextPaths;
        clearFieldPathInputCaches();
    };

    const onFieldPathDrop = (index: number, event: DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
        const fromIndex = draggingIndex.value;
        const targetInsertIndex = dropIndicatorIndex.value ?? index;
        clearDragState();
        if (fromIndex === null) return;
        commitFieldPathReorder(fromIndex, targetInsertIndex);
    };

    const onFieldPathsContainerDrop = (event: DragEvent) => {
        event.preventDefault();
        const fromIndex = draggingIndex.value;
        const targetInsertIndex = dropIndicatorIndex.value ?? currentRule.value.fieldPaths.length;
        clearDragState();
        if (fromIndex === null) return;
        commitFieldPathReorder(fromIndex, targetInsertIndex);
    };

    const onFieldPathDragEnd = () => {
        clearDragState();
    };

    const onDragHandleKeydown = (index: number, event: KeyboardEvent) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        if (currentRule.value.fieldPaths.length <= 1) return;

        event.preventDefault();
        const nextIndex = event.key === 'ArrowUp' ? Math.max(0, index - 1) : Math.min(currentRule.value.fieldPaths.length - 1, index + 1);
        if (nextIndex === index) return;

        const targetInsertIndex = event.key === 'ArrowUp' ? nextIndex : nextIndex + 1;
        commitFieldPathReorder(index, targetInsertIndex);

        nextTick(() => {
            if (typeof document !== 'undefined') {
                document.querySelector<HTMLButtonElement>(`.field-path-drag-handle[data-drag-handle-index="${nextIndex}"]`)?.focus();
            }
        });
    };

    return {
        dragReadyIndex,
        draggingIndex,
        dropIndicatorIndex,
        clearDragReadyListeners,
        clearDragState,
        onDragHandlePressStart,
        onFieldPathDragStart,
        onFieldPathDragOver,
        onFieldPathsContainerDragOver,
        onFieldPathDrop,
        onFieldPathsContainerDrop,
        onFieldPathDragEnd,
        onDragHandleKeydown,
    };
}
