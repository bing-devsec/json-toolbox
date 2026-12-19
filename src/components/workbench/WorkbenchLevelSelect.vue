<template>
    <div ref="rootRef" class="el-select level-select" :class="{ 'is-disabled': disabled }">
        <button
            ref="triggerRef"
            type="button"
            class="el-select__wrapper"
            :class="{ 'is-focused': isOpen, 'is-disabled': disabled }"
            role="combobox"
            aria-haspopup="listbox"
            :aria-expanded="isOpen ? 'true' : 'false'"
            :aria-label="ariaLabel"
            :disabled="disabled"
            @click="toggle"
            @keydown="onTriggerKeydown">
            <span class="el-select__selection">
                <span class="el-select__selected-item" :class="{ 'el-select__placeholder': showPlaceholder }">
                    {{ displayLabel }}
                </span>
            </span>
            <span class="el-select__suffix" aria-hidden="true">
                <i class="el-icon el-select__caret" :class="{ 'is-reverse': isOpen }">
                    <WorkbenchIcon name="arrow-down"></WorkbenchIcon>
                </i>
            </span>
        </button>

        <Teleport :to="appendTo || 'body'">
            <div
                v-if="isOpen"
                ref="popperRef"
                class="el-popper is-light is-pure el-select__popper level-select-dropdown"
                :style="popperStyle"
                :data-popper-placement="placement">
                <div class="el-select-dropdown">
                    <div class="el-select-dropdown__wrap" data-overlay-scrollbar>
                        <ul ref="listRef" class="el-select-dropdown__list" role="listbox" :aria-label="ariaLabel">
                            <li v-if="maxLevel === 0" class="el-select-dropdown__item is-disabled" role="option" aria-disabled="true">
                                <span>{{ levelLabel(0) }}</span>
                            </li>
                            <li
                                v-for="n in maxLevel"
                                :key="n"
                                class="el-select-dropdown__item"
                                :class="{
                                    'is-selected': modelValue === n,
                                    'is-disabled': isOptionDisabled(n),
                                    'is-hovering': hoveredLevel === n,
                                }"
                                role="option"
                                :aria-selected="modelValue === n"
                                :aria-disabled="isOptionDisabled(n)"
                                @mouseenter="hoveredLevel = n"
                                @mouseleave="hoveredLevel = null"
                                @click="selectLevel(n)">
                                <span>{{ levelLabel(n) }}</span>
                            </li>
                        </ul>
                    </div>
                </div>
                <span class="el-popper__arrow" :style="arrowStyle" data-popper-arrow></span>
            </div>
        </Teleport>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';

import WorkbenchIcon from './WorkbenchIcon.vue';
import { useFloatingMenu } from './useFloatingMenu';

const props = defineProps<{
    modelValue: number;
    maxLevel: number;
    placeholder: string;
    ariaLabel: string;
    disabled?: boolean;
    appendTo?: string | HTMLElement;
    levelLabel: (level: number) => string;
    isOptionDisabled: (level: number) => boolean;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: number];
}>();

const listRef = ref<HTMLElement | null>(null);
const hoveredLevel = ref<number | null>(null);

const showPlaceholder = computed(() => props.maxLevel > 0 && (props.modelValue < 1 || props.modelValue > props.maxLevel));

const displayLabel = computed(() => {
    if (props.maxLevel === 0) return props.levelLabel(0);
    if (props.modelValue >= 1 && props.modelValue <= props.maxLevel) return props.levelLabel(props.modelValue);
    return props.placeholder;
});

const enabledLevels = (): number[] => {
    const list: number[] = [];
    for (let n = 1; n <= props.maxLevel; n++) {
        if (!props.isOptionDisabled(n)) list.push(n);
    }
    return list;
};

const { isOpen, rootRef, triggerRef, popperRef, placement, popperStyle, arrowStyle, open, close, toggle } = useFloatingMenu({
    disabled: () => Boolean(props.disabled),
    matchTriggerWidth: true,
    minWidth: 88,
    onAfterOpen: () => {
        hoveredLevel.value = props.modelValue >= 1 && props.modelValue <= props.maxLevel ? props.modelValue : enabledLevels()[0] ?? null;
        const selected = listRef.value?.querySelector<HTMLElement>('.el-select-dropdown__item.is-selected');
        selected?.scrollIntoView?.({ block: 'nearest' });
    },
    onCloseRestoreFocus: () => triggerRef.value?.focus(),
});

const selectLevel = (level: number) => {
    if (props.disabled || props.isOptionDisabled(level)) return;
    emit('update:modelValue', level);
    close(true);
};

const moveHover = (delta: number) => {
    const levels = enabledLevels();
    if (levels.length === 0) return;
    const current = hoveredLevel.value ?? props.modelValue;
    const idx = levels.indexOf(current);
    const nextIdx = idx < 0 ? (delta > 0 ? 0 : levels.length - 1) : (idx + delta + levels.length) % levels.length;
    hoveredLevel.value = levels[nextIdx];
};

const onTriggerKeydown = (event: KeyboardEvent) => {
    if (props.disabled) return;
    switch (event.key) {
        case 'ArrowDown':
            event.preventDefault();
            if (!isOpen.value) open();
            else moveHover(1);
            break;
        case 'ArrowUp':
            event.preventDefault();
            if (!isOpen.value) open();
            else moveHover(-1);
            break;
        case 'Enter':
        case ' ':
            event.preventDefault();
            if (isOpen.value && hoveredLevel.value !== null) selectLevel(hoveredLevel.value);
            else toggle();
            break;
        case 'Tab':
            close(false);
            break;
    }
};
</script>
