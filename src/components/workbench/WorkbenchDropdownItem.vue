<template>
    <li role="none">
        <button
            type="button"
            role="menuitem"
            class="el-dropdown-menu__item"
            :class="{ 'is-disabled': disabled }"
            :disabled="disabled"
            @click="onClick">
            <slot />
        </button>
    </li>
</template>

<script setup lang="ts">
import { inject } from 'vue';

import { WORKBENCH_DROPDOWN_KEY } from './dropdownContext';

const props = defineProps<{
    command: string;
    disabled?: boolean;
}>();

const dropdown = inject(WORKBENCH_DROPDOWN_KEY);

const onClick = () => {
    if (props.disabled) return;
    dropdown?.selectCommand(props.command);
};
</script>
