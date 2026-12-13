<template>
    <div ref="rootRef" class="el-dropdown">
        <button
            ref="triggerRef"
            type="button"
            class="el-button el-button--primary"
            :class="{ 'is-disabled': disabled }"
            :disabled="disabled"
            aria-haspopup="menu"
            :aria-expanded="isOpen ? 'true' : 'false'"
            @click="toggle"
            @keydown="onTriggerKeydown">
            <slot></slot>
            <i class="el-icon el-icon--right" aria-hidden="true">
                <WorkbenchIcon name="arrow-down"></WorkbenchIcon>
            </i>
        </button>
        <Teleport :to="appendTo || 'body'">
            <div
                v-if="isOpen"
                ref="popperRef"
                class="el-popper is-light is-pure el-dropdown__popper"
                :style="popperStyle"
                :data-popper-placement="placement"
                @keydown="onMenuKeydown">
                <ul class="el-dropdown-menu" role="menu">
                    <slot name="dropdown"></slot>
                </ul>
                <span class="el-popper__arrow" :style="arrowStyle" data-popper-arrow></span>
            </div>
        </Teleport>
    </div>
</template>

<script setup lang="ts">
import { provide } from 'vue';

import WorkbenchIcon from './WorkbenchIcon.vue';
import { WORKBENCH_DROPDOWN_KEY } from './dropdownContext';
import { useFloatingMenu } from './useFloatingMenu';

const props = defineProps<{
    appendTo?: string | HTMLElement;
    disabled?: boolean;
}>();

const emit = defineEmits<{
    command: [value: string];
}>();

const getMenuItems = (): HTMLButtonElement[] =>
    Array.from(popperRef.value?.querySelectorAll<HTMLButtonElement>('.el-dropdown-menu__item:not(:disabled)') ?? []);

const focusItemAt = (index: number) => {
    const items = getMenuItems();
    if (items.length === 0) return;
    const wrapped = (index + items.length) % items.length;
    items[wrapped]?.focus();
};

const { isOpen, rootRef, triggerRef, popperRef, placement, popperStyle, arrowStyle, open, close, toggle } = useFloatingMenu({
    disabled: () => Boolean(props.disabled),
    align: 'center',
    onAfterOpen: () => focusItemAt(0),
    onCloseRestoreFocus: () => triggerRef.value?.focus(),
});

provide(WORKBENCH_DROPDOWN_KEY, {
    selectCommand: (command: string) => {
        close(false);
        emit('command', command);
    },
});

const onTriggerKeydown = (event: KeyboardEvent) => {
    if (props.disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
    }
};

const onMenuKeydown = (event: KeyboardEvent) => {
    const items = getMenuItems();
    if (items.length === 0) return;
    const currentIndex = items.findIndex((item) => item === document.activeElement);
    switch (event.key) {
        case 'ArrowDown':
            event.preventDefault();
            focusItemAt(currentIndex < 0 ? 0 : currentIndex + 1);
            break;
        case 'ArrowUp':
            event.preventDefault();
            focusItemAt(currentIndex <= 0 ? items.length - 1 : currentIndex - 1);
            break;
        case 'Home':
            event.preventDefault();
            focusItemAt(0);
            break;
        case 'End':
            event.preventDefault();
            focusItemAt(items.length - 1);
            break;
        case 'Tab':
            close(false);
            break;
    }
};
</script>
