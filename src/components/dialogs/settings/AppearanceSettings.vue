<template>
    <section class="appearance-settings" :aria-label="txt.appearanceAria">
        <div class="appearance-settings-heading">
            <strong :id="modeLabelId">{{ txt.colorMode }}</strong>
            <div class="appearance-mode" role="group" :aria-labelledby="modeLabelId">
                <button v-for="mode in modes" :key="mode.id" type="button" :aria-pressed="themeMode === mode.id" @click="$emit('update:themeMode', mode.id)">{{ mode.label }}</button>
            </div>
        </div>
        <div class="appearance-style-section">
            <strong :id="styleLabelId">{{ txt.themeStyle }}</strong>
            <div class="appearance-style-list" role="group" :aria-labelledby="styleLabelId">
                <button
                    v-for="style in interfaceStyles"
                    :key="style.id"
                    type="button"
                    class="appearance-style-card"
                    :data-style="style.id"
                    :aria-pressed="interfaceStyle === style.id"
                    @pointerenter="prewarmTheme(style.id)"
                    @focus="prewarmTheme(style.id)"
                    @click="$emit('update:interfaceStyle', style.id)">
                    <span class="appearance-swatch" :class="`swatch-${style.id}`" :data-mode="themeMode" aria-hidden="true">
                        <span class="swatch-bar"><i></i><i></i><i></i></span>
                        <span class="swatch-panes">
                            <span class="swatch-pane"></span>
                            <span class="swatch-pane"></span>
                        </span>
                    </span>
                    <span class="appearance-style-name">{{ english ? style.en : style.zh }}</span>
                    <span class="appearance-style-description">{{ english ? style.descriptionEn : style.descriptionZh }}</span>
                </button>
            </div>
        </div>
    </section>
</template>
<script setup lang="ts">
import { computed, useId } from 'vue';

import type { AppearanceMode, InterfaceStyle } from '../../../themes/ids';
import { interfaceStyles } from '../../../themes/metadata';
import { loadThemeStyles } from '../../../themes/styles';
import { getSettingsSectionTxt } from '../../../utils/i18n/settings';

import '../../../themes/default/swatch.css';
import '../../../themes/ide/swatch.css';
import '../../../themes/glass/swatch.css';
import '../../../themes/brutal/swatch.css';
import '../../../themes/paper/swatch.css';

const props = defineProps<{ locale?: 'zh' | 'en'; interfaceStyle: InterfaceStyle; themeMode: AppearanceMode }>();
const english = computed(() => props.locale === 'en');
const txt = computed(() => getSettingsSectionTxt(props.locale));
const appearanceId = useId();
const modeLabelId = `${appearanceId}-mode`;
const styleLabelId = `${appearanceId}-style`;
const modes = computed(() => [
    { id: 'light', label: txt.value.modeLight },
    { id: 'dark', label: txt.value.modeDark },
] as const);
const prewarmTheme = (style: InterfaceStyle) => {
    if (style !== 'default') void loadThemeStyles(style);
};
defineEmits<{ 'update:interfaceStyle': [value: InterfaceStyle]; 'update:themeMode': [value: AppearanceMode] }>();
</script>
<style scoped>
@layer dialogs {
    .appearance-settings {
        display: grid;
        gap: 20px;
        margin-bottom: 20px;
    }

    .appearance-settings-heading {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
    }

    .appearance-style-section {
        display: grid;
        gap: 12px;
    }

    .appearance-style-list {
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 8px;
    }

    .appearance-style-card {
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 10px;
        text-align: left;
        font: inherit;
        border: 1px solid var(--json-tool-border-strong, var(--json-tool-border));
        border-radius: 6px;
        background: var(--json-tool-surface-raised, var(--json-tool-surface));
        color: var(--json-tool-text);
        cursor: pointer;
    }

    .appearance-style-card[aria-pressed="true"] {
        border-color: var(--theme-accent, var(--el-color-primary));
        box-shadow: inset 0 0 0 1px var(--theme-accent, var(--el-color-primary));
    }

    .appearance-style-card:not([aria-pressed="true"]):hover {
        background: var(--json-tool-hover-bg);
    }

    .appearance-style-card:focus-visible,
    .appearance-mode button:focus-visible {
        outline: 2px solid var(--theme-accent, var(--el-color-primary));
        outline-offset: 2px;
    }

    .appearance-style-name {
        font-size: 13px;
        font-weight: 600;
    }

    .appearance-style-description {
        font-size: 11px;
        line-height: 1.5;
        color: var(--json-tool-text-muted);
    }

    .appearance-swatch {
        position: relative;
        display: flex;
        flex-direction: column;
        height: 50px;
        box-sizing: border-box;
        overflow: hidden;
        background: var(--swatch-bg);
        border: 1px solid var(--swatch-border);
        border-radius: var(--swatch-radius, 4px);
        box-shadow: var(--swatch-shadow, none);
    }

    .swatch-bar {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        gap: 3px;
        height: 15px;
        padding: 0 6px;
        box-sizing: border-box;
        background: var(--swatch-bar-bg);
        border-bottom: 1px solid var(--swatch-bar-border);
    }

    .swatch-bar i {
        flex: 0 0 auto;
        display: block;
        width: 13px;
        height: 6px;
        box-sizing: border-box;
        background: var(--swatch-btn-bg);
        border: 1px solid var(--swatch-btn-border);
        border-radius: var(--swatch-btn-radius, 2px);
        box-shadow: var(--swatch-btn-shadow, none);
    }

    .swatch-bar i:first-child {
        width: 17px;
        background: var(--swatch-btn-primary-bg, var(--swatch-btn-bg));
        border-color: var(--swatch-btn-primary-border, var(--swatch-btn-border));
    }

    .swatch-panes {
        flex: 1;
        display: grid;
        grid-template-columns: 1fr 1fr;
        min-height: 0;
        background: var(--swatch-pane-bg);
    }

    .swatch-pane {
        position: relative;
        min-width: 0;
    }

    .swatch-pane:first-child {
        border-right: 1px solid var(--swatch-divider);
    }

    .swatch-pane::before {
        content: "";
        position: absolute;
        inset: 7px 6px 6px;
        background-repeat: no-repeat;
        background-image: linear-gradient(var(--swatch-line-1), var(--swatch-line-1)), linear-gradient(var(--swatch-line-2), var(--swatch-line-2)), linear-gradient(var(--swatch-line-3), var(--swatch-line-3));
        background-size: 58% 2px, 78% 2px, 44% 2px;
        background-position: 0 0, 4px 7px, 4px 14px;
    }

    .swatch-pane:last-child::before {
        background-size: 68% 2px, 50% 2px, 74% 2px;
        background-position: 0 0, 0 7px, 4px 14px;
    }

    .appearance-mode {
        display: flex;
        gap: 4px;
    }

    .appearance-mode button {
        padding: 4px 10px;
        font: inherit;
        border: 1px solid var(--json-tool-border-strong, var(--json-tool-border));
        border-radius: 4px;
        background: var(--json-tool-surface-raised, var(--json-tool-surface));
        color: var(--json-tool-text);
        cursor: pointer;
    }

    .appearance-mode button[aria-pressed="true"] {
        color: var(--json-tool-accent-soft-fg);
        border-color: var(--json-tool-accent-soft-border);
        background: var(--json-tool-accent-soft-bg);
    }

    @media (max-width: 700px) {
        .appearance-style-list {
            grid-template-columns: repeat(2, minmax(0, 1fr));
        }
    }
}
</style>
