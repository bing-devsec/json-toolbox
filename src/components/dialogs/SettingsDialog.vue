<template>
    <el-dialog
        append-to-body
        v-model="visibleModel"
        class="settings-dialog-wrapper"
        :class="{ 'has-guide': walkthroughActive }"
        :close-on-click-modal="false"
        :show-close="false"
        :align-center="false"
        :top="walkthroughActive ? '6vh' : '12vh'"
        :width="walkthroughActive ? 'min(850px, calc(100vw - 360px))' : '850px'">
        <template #header>
            <div class="dialog-header-with-close">
                <span class="dialog-title-with-close">{{ settingsTxt.dialogTitle }}</span>
                <DialogCloseButton :aria-label="settingsTxt.closeAria" @click="visibleModel = false" />
            </div>
        </template>
        <div class="settings-dialog-layout" :class="{ 'has-guide': walkthroughActive }">
        <div class="settings-dialog-content" :inert="walkthroughActive">
            <el-collapse v-model="activeNameModel" accordion>
                <el-collapse-item name="theme" data-guide-section="theme">
                    <template #title><div class="settings-collapse-title"><el-icon class="column-title-icon"><Brush /></el-icon><span>{{ sectionCopy.themeTitle }}</span><span class="settings-section-current">{{ currentThemeSummary }}</span></div></template>
                    <div class="settings-collapse-content interface-settings-content">
                        <div class="switch-card">
                            <div class="switch-card-head">
                                <span class="switch-card-title">{{ sectionCopy.language }}</span>
                                <el-radio-group :model-value="locale ?? 'zh'" class="switch-card-radio-group" :aria-label="sectionCopy.language" @change="$emit('switchLocale')">
                                    <el-radio value="zh" border>简体中文</el-radio>
                                    <el-radio value="en" border>English</el-radio>
                                </el-radio-group>
                            </div>
                            <span class="switch-card-desc">{{ sectionCopy.languageDescription }}</span>
                        </div>
                        <AppearanceSettings :locale="locale" :interface-style="interfaceStyle" :theme-mode="themeMode" @update:interface-style="$emit('update:interfaceStyle', $event)" @update:theme-mode="$emit('update:themeMode', $event)" />
                    </div>
                </el-collapse-item>

                <el-collapse-item v-if="!isDiffMode" name="settings" data-guide-section="settings">
                    <template #title>
                        <div class="settings-collapse-title"><el-icon class="column-title-icon"><Operation /></el-icon><span>{{ settingsTxt.sectionGeneral }}</span></div>
                    </template>
                    <div class="settings-collapse-content">
                        <div class="toolbar-settings-options"><div class="settings-subsection">
                                <div class="settings-subsection-title">{{ settingsTxt.menuVisibilityTitle }}</div>
                                <div class="button-visibility-list">
                                    <!-- 本地数据处理 -->
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.compress">{{ settingsTxt.btnCompress }}</el-checkbox>
                                    </div>
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.escape">{{ settingsTxt.btnEscape }}</el-checkbox>
                                    </div>
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.unescape">{{ settingsTxt.btnUnescape }}</el-checkbox>
                                    </div>
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.dataConvert">{{ settingsTxt.btnDataConvert }}</el-checkbox>
                                    </div>
                                    <!-- 第二行：数据处理与管理 -->
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.masking">{{ settingsTxt.btnMasking }}</el-checkbox>
                                    </div>
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.sort">{{ settingsTxt.btnSort }}</el-checkbox>
                                    </div>
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.archive">{{ settingsTxt.btnArchive }}</el-checkbox>
                                    </div>
                                    <div class="button-visibility-item">
                                        <el-checkbox v-model="buttonVisibilityModel.diff">{{ settingsTxt.btnDiff }}</el-checkbox>
                                    </div>
                                </div>
                            </div></div>
                    </div>
                </el-collapse-item>

                <el-collapse-item name="browser" data-guide-section="browser">
                    <template #title>
                        <div class="settings-collapse-title"><el-icon class="column-title-icon"><Compass /></el-icon><span>{{ sectionCopy.browserTitle }}</span></div>
                    </template>
                    <div class="settings-collapse-content">
                        <JsonResponseCaptureSwitch v-if="visible" :locale="locale" :active="activeName === 'browser'" />
                    </div>
                </el-collapse-item>

                <el-collapse-item name="editor" data-guide-section="editor">
                    <template #title><div class="settings-collapse-title"><el-icon class="column-title-icon"><Edit /></el-icon><span>{{ sectionCopy.editorTitle }}</span></div></template>
                    <div class="settings-collapse-content"><div class="settings-switch-grid"><div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">{{ settingsTxt.fontSizeTitleValue(fontSizeModel) }}</span>
                                    <el-radio-group v-model="fontSizeModel" class="switch-card-radio-group" :aria-label="settingsTxt.fontSizeLabel" @change="$emit('updateFontSize')">
                                        <el-radio :value="12" border>12</el-radio>
                                        <el-radio :value="13" border>13</el-radio>
                                        <el-radio :value="14" border>14</el-radio>
                                    </el-radio-group>
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.fontSizeStaticDesc }}</span>
                            </div><div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">
                                        {{ enableDiagnosticsModel ? settingsTxt.diagnosticsTitleOn : settingsTxt.diagnosticsTitleOff }}
                                    </span>
                                    <el-switch class="switch-card-toggle" v-model="enableDiagnosticsModel" size="default" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.diagnosticsStaticDesc }}</span>
                            </div><div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">
                                        {{ wordWrapModel ? settingsTxt.wordWrapTitleOff : settingsTxt.wordWrapTitleOn }}
                                    </span>
                                    <el-switch
                                        class="switch-card-toggle"
                                        v-model="wordWrapModel"
                                        :inactive-value="true"
                                        :active-value="false"
                                        size="default"
                                        @change="$emit('updateWordWrap')" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.wordWrapStaticDesc }}</span>
                            </div><div v-if="!isDiffMode" class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">
                                        {{ syncScrollEnabledModel ? settingsTxt.syncScrollTitleOn : settingsTxt.syncScrollTitleOff }}
                                    </span>
                                    <el-switch class="switch-card-toggle" v-model="syncScrollEnabledModel" size="default" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.syncScrollStaticDesc }}</span>
                            </div><div v-if="!isDiffMode" class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">
                                        {{ stickyScrollModel ? settingsTxt.stickyScrollTitleOn : settingsTxt.stickyScrollTitleOff }}
                                    </span>
                                    <el-switch class="switch-card-toggle" v-model="stickyScrollModel" size="default" @change="$emit('updateStickyScroll')" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.stickyScrollStaticDesc }}</span>
                            </div>

                            <!-- 缩略图（仅普通模式） -->
                            <div v-if="!isDiffMode" class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">{{ showMinimapModel ? settingsTxt.minimapTitleOn : settingsTxt.minimapTitleOff }}</span>
                                    <el-switch class="switch-card-toggle" v-model="showMinimapModel" size="default" @change="$emit('updateMinimap')" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.minimapStaticDesc }}</span>
                            </div></div></div>
                </el-collapse-item>

                <!-- 格式化设置 -->
                <el-collapse-item name="format" data-guide-section="format">
                    <template #title>
                        <div class="settings-collapse-title">
                            <el-icon class="column-title-icon">
                                <Document />
                            </el-icon>
                            <span>{{ settingsTxt.sectionFormat }}</span>
                        </div>
                    </template>
                    <div class="settings-collapse-content">
                        <div class="settings-switch-grid">
<div class="switch-card">
                                <div class="switch-card-head">
                                    <span :id="`${settingsLabelId}-indent`" class="switch-card-title">{{ settingsTxt.indentTitleValue(indentSizeModel) }}</span>
                                    <el-radio-group v-model="indentSizeModel" class="switch-card-radio-group" :aria-labelledby="`${settingsLabelId}-indent`">
                                        <el-radio :value="2" border>2</el-radio>
                                        <el-radio :value="4" border>4</el-radio>
                                        <el-radio :value="8" border>8</el-radio>
                                    </el-radio-group>
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.indentStaticDesc }}</span>
                            </div>
                            <div v-if="!isDiffMode" class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">{{ repairOnFormatModel ? settingsTxt.repairSettingTitleOn : settingsTxt.repairSettingTitleOff }}</span>
                                    <el-switch class="switch-card-toggle" v-model="repairOnFormatModel" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.repairSettingDesc }}</span>
                            </div>
                            <!-- 自动解码 -->
                            <div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">{{ encodingModeModel ? settingsTxt.encodingTitleOn : settingsTxt.encodingTitleOff }}</span>
                                    <el-switch class="switch-card-toggle" v-model="encodingModeModel" size="default" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.encodingStaticDesc }}</span>
                            </div>

                            <!-- 数组样式 -->
                            <div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">
                                        {{ arrayNewLineModel ? settingsTxt.arrayStyleTitleOn : settingsTxt.arrayStyleTitleOff }}
                                    </span>
                                    <el-switch class="switch-card-toggle" v-model="arrayNewLineModel" size="default" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.arrayStyleStaticDesc }}</span>
                            </div>
                        </div>
                    </div>
                </el-collapse-item>

                <!-- 去除转义设置 -->
                <el-collapse-item v-if="!isDiffMode" name="unescape" data-guide-section="unescape">
                    <template #title>
                        <div class="settings-collapse-title">
                            <el-icon class="column-title-icon">
                                <Refresh />
                            </el-icon>
                            <span>{{ settingsTxt.sectionUnescape }}</span>
                        </div>
                    </template>
                    <div class="settings-collapse-content">
                        <div class="settings-switch-grid">
                            <!-- 处理模式（递归 / 仅外层） -->
                            <div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">
                                        {{ recursiveUnescapeModel ? settingsTxt.unescapeTitleRecursive : settingsTxt.unescapeTitleShallow }}
                                    </span>
                                    <el-switch class="switch-card-toggle" v-model="recursiveUnescapeModel" size="default" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.unescapeStaticDesc }}</span>
                            </div>
                        </div>
                    </div>
                </el-collapse-item>

                <!-- 排序设置 -->
                <el-collapse-item name="sort" data-guide-section="sort">
                    <template #title>
                        <div class="settings-collapse-title">
                            <el-icon class="column-title-icon">
                                <Sort />
                            </el-icon>
                            <span>{{ settingsTxt.sectionSort }}</span>
                        </div>
                    </template>
                    <div class="settings-collapse-content">
                        <div v-if="isDiffMode" class="settings-switch-grid">
                            <!-- Diff 模式数组排序 -->
                            <div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">
                                        {{ diffSortArraysModel ? settingsTxt.diffSortArraysTitleOn : settingsTxt.diffSortArraysTitleOff }}
                                    </span>
                                    <el-switch class="switch-card-toggle" v-model="diffSortArraysModel" size="default" />
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.diffSortArraysStaticDesc }}</span>
                            </div>

                            <!-- 排序方向（与普通模式共用） -->
                            <div class="switch-card switch-card--wide">
                                <div class="switch-card-head">
                                    <span :id="`${settingsLabelId}-sort-order`" class="switch-card-title">{{ settingsTxt.sortOrderLabel }}</span>
                                    <el-radio-group v-model="sortOrderModel" class="switch-card-radio-group" :aria-labelledby="`${settingsLabelId}-sort-order`">
                                        <el-radio value="asc" border>{{ settingsTxt.sortOrderAsc }}</el-radio>
                                        <el-radio value="desc" border>{{ settingsTxt.sortOrderDesc }}</el-radio>
                                    </el-radio-group>
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.diffSortOrderStaticDesc }}</span>
                            </div>
                        </div>
                        <div v-else class="settings-switch-grid settings-switch-grid--values">
                            <!-- 排序方式 -->
                            <div class="switch-card switch-card--wide">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">{{ settingsTxt.sortMethodLabel }}</span>
                                    <el-select v-model="sortMethodModel" class="switch-card-select sort-method-select" popper-class="sort-method-select-popper">
                                        <el-option value="dictionary" :label="settingsTxt.sortMethodDictionary" />
                                        <el-option value="length" :label="settingsTxt.sortMethodLength" />
                                        <el-option value="field" :label="settingsTxt.sortMethodField" />
                                    </el-select>
                                </div>
                                <span class="switch-card-desc">{{ sortMethodDynamicDesc }}</span>
                            </div>

                            <!-- 排序方向 -->
                            <div class="switch-card switch-card--wide">
                                <div class="switch-card-head">
                                    <span :id="`${settingsLabelId}-sort-order`" class="switch-card-title">{{ settingsTxt.sortOrderLabel }}</span>
                                    <el-radio-group v-model="sortOrderModel" class="switch-card-radio-group" :aria-labelledby="`${settingsLabelId}-sort-order`">
                                        <el-radio value="asc" border>{{ settingsTxt.sortOrderAsc }}</el-radio>
                                        <el-radio value="desc" border>{{ settingsTxt.sortOrderDesc }}</el-radio>
                                    </el-radio-group>
                                </div>
                                <span class="switch-card-desc">{{ settingsTxt.sortOrderStaticDesc }}</span>
                            </div>
                        </div>
                    </div>
                </el-collapse-item>

            </el-collapse>
        </div>
        </div>
        <template #footer>
            <slot v-if="walkthroughActive" name="walkthrough" />
            <div v-if="!walkthroughActive" class="dialog-footer">
                <el-button @click="visibleModel = false">{{ settingsTxt.btnClose }}</el-button>
            </div>
        </template>
    </el-dialog>
</template>

<script setup lang="ts">
import { Brush, Compass, Document, Edit, Operation, Refresh, Sort } from '@element-plus/icons-vue';
import { ElButton, ElCheckbox, ElCollapse, ElCollapseItem, ElDialog, ElIcon, ElOption, ElRadio, ElRadioGroup, ElSelect, ElSwitch } from 'element-plus';
import { computed, useId } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/checkbox/style/css';
import 'element-plus/es/components/collapse/style/css';
import 'element-plus/es/components/collapse-item/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/icon/style/css';
import 'element-plus/es/components/option/style/css';
import 'element-plus/es/components/radio/style/css';
import 'element-plus/es/components/radio-group/style/css';
import 'element-plus/es/components/select/style/css';
import 'element-plus/es/components/switch/style/css';

import type { AppearanceMode, InterfaceStyle } from '../../themes/ids';
import { interfaceStyles } from '../../themes/metadata';
import JsonResponseCaptureSwitch from '../JsonResponseCaptureSwitch.vue';
import type { ButtonVisibility, SortMethod, SortOrder } from '../composables/useToolSettings';
import type { SettingsTxt } from '../utils/i18n';
import { getSettingsSectionTxt } from '../utils/i18n/settings';

import AppearanceSettings from './AppearanceSettings.vue';
import DialogCloseButton from './DialogCloseButton.vue';

import '../styles/option-group.css';
import './settingsLayout.css';

interface Props {
    walkthroughActive?: boolean;
    locale?: 'zh' | 'en';
    interfaceStyle: InterfaceStyle;
    themeMode: AppearanceMode;
    visible: boolean;
    activeName: string | number;
    settingsTxt: SettingsTxt;
    isDiffMode: boolean;
    buttonVisibility: ButtonVisibility;
    fontSize: number;
    indentSize: number;
    enableDiagnostics: boolean;
    wordWrap: boolean;
    syncScrollEnabled: boolean;
    stickyScroll: boolean;
    showMinimap: boolean;
    encodingMode: boolean;
    arrayNewLine: boolean;
    repairOnFormat: boolean;
    recursiveUnescape: boolean;
    sortMethod: SortMethod;
    sortOrder: SortOrder;
    diffSortArrays: boolean;
}

type ModelKey = Exclude<keyof Props, 'locale' | 'settingsTxt' | 'isDiffMode'>;

const props = defineProps<Props>();
const sectionCopy = computed(() => getSettingsSectionTxt(props.locale));
const currentThemeSummary = computed(() => {
    const style = interfaceStyles.find(item => item.id === props.interfaceStyle) ?? interfaceStyles[0];
    const english = props.locale === 'en';
    return `${english ? style.en : style.zh} · ${props.themeMode === 'dark' ? sectionCopy.value.modeDark : sectionCopy.value.modeLight}`;
});
const settingsLabelId = useId();
const emit = defineEmits<{
    switchLocale: [];
    'update:interfaceStyle': [value: InterfaceStyle];
    'update:themeMode': [value: AppearanceMode];
    'update:visible': [value: boolean];
    'update:activeName': [value: string | number];
    'update:buttonVisibility': [value: ButtonVisibility];
    'update:fontSize': [value: number];
    'update:indentSize': [value: number];
    'update:enableDiagnostics': [value: boolean];
    'update:wordWrap': [value: boolean];
    'update:syncScrollEnabled': [value: boolean];
    'update:stickyScroll': [value: boolean];
    'update:showMinimap': [value: boolean];
    'update:encodingMode': [value: boolean];
    'update:arrayNewLine': [value: boolean];
    'update:repairOnFormat': [value: boolean];
    'update:recursiveUnescape': [value: boolean];
    'update:sortMethod': [value: SortMethod];
    'update:sortOrder': [value: SortOrder];
    'update:diffSortArrays': [value: boolean];
    updateFontSize: [];
    updateWordWrap: [];
    updateMinimap: [];
    updateStickyScroll: [];
}>();

const createModel = <K extends ModelKey>(key: K) =>
    computed({
        get: () => props[key],
        set: (value) => {
            emit(`update:${key}` as keyof typeof emit, value as never);
        },
    });

const visibleModel = createModel('visible');
const activeNameModel = createModel('activeName');
const buttonVisibilityModel = createModel('buttonVisibility');
const fontSizeModel = createModel('fontSize');
const indentSizeModel = createModel('indentSize');
const enableDiagnosticsModel = createModel('enableDiagnostics');
const wordWrapModel = createModel('wordWrap');
const syncScrollEnabledModel = createModel('syncScrollEnabled');
const stickyScrollModel = createModel('stickyScroll');
const showMinimapModel = createModel('showMinimap');
const encodingModeModel = createModel('encodingMode');
const arrayNewLineModel = createModel('arrayNewLine');
const repairOnFormatModel = createModel('repairOnFormat');
const recursiveUnescapeModel = createModel('recursiveUnescape');
const sortMethodModel = createModel('sortMethod');
const sortOrderModel = createModel('sortOrder');
const diffSortArraysModel = createModel('diffSortArrays');

const sortMethodDynamicDesc = computed(() => {
    switch (props.sortMethod) {
        case 'length':
            return props.settingsTxt.sortMethodLengthDesc;
        case 'field':
            return props.settingsTxt.sortMethodFieldDesc;
        case 'dictionary':
        default:
            return props.settingsTxt.sortMethodDictionaryDesc;
    }
});
</script>

<style scoped>
@layer dialogs {
.dialog-header-with-close {
    gap: 12px;
}

.dialog-footer .el-button:first-child {
    margin-left: 20px;
}

.settings-dialog-content {
    padding: 0;
}

/* 手风琴样式 */
.settings-dialog-content :deep(.el-collapse) {
    border: none;
    background: transparent;
}

.settings-dialog-content :deep(.el-collapse-item) {
    border-radius: 4px;
    margin-bottom: 8px;
}

.settings-dialog-content :deep(.el-collapse-item:last-child) {
    margin-bottom: 0;
}

.settings-dialog-content :deep(.el-collapse-item__header) {
    box-sizing: border-box;
    /* 避免 padding 改变元素总宽度 */
    display: flex;
    /* 使用 flex 布局，标题在左，箭头在右 */
    align-items: center;
    justify-content: space-between;
    column-gap: 8px;
    padding: 0;
    /* 内边距交给内部容器 .settings-collapse-title 控制 */

    background-color: var(--json-tool-surface-soft);
    border-color: var(--json-tool-border);
    border-radius: 4px;
    font-size: 15px;
    font-weight: 600;
    color: var(--json-tool-text);
    height: auto;
    line-height: 1.4;
}

/* 覆盖 Element Plus 的右侧额外 padding，使左右间距由内部容器控制 */
.settings-dialog-content :deep(.el-collapse-icon-position-right .el-collapse-item__header) {
    padding-right: 24px;
}

.settings-dialog-content :deep(.el-collapse-item__header:hover) {
    background-color: var(--json-tool-hover-bg);
}

.settings-dialog-content :deep(.el-collapse-item__header.is-active) {
    background-color: var(--json-tool-hover-bg);
    border-bottom: 1px solid var(--json-tool-border-strong, var(--json-tool-border));
    border-radius: 4px 4px 0 0;
}

.settings-dialog-content :deep(.el-collapse-item__wrap) {
    background: var(--json-tool-surface);
    border: none;
}

.settings-dialog-content :deep(.el-collapse-item__content) {
    padding: 0;
    border-radius: 0 0 4px 4px;
    background: var(--json-tool-surface);
    color: var(--json-tool-text);
}

.settings-collapse-title {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
    flex: 1 1 auto;
    padding: 12px 12px 12px 24px;
    /* 与折叠项的内部间距一致，保证左右对称视觉 */
}

.settings-collapse-content {
    padding: 16px;
}

.column-title-icon {
    font-size: 18px;
    color: var(--theme-accent, var(--el-color-primary, #409eff));
}

.settings-subsection {
    margin-bottom: 16px;
}

.settings-subsection:last-child {
    margin-bottom: 0;
}

.settings-subsection-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--json-tool-text-muted);
    margin-bottom: 12px;
}

/* ===== 设置卡片网格布局 ===== */
.settings-switch-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
}

/* 抽屉较窄时回退到单列，避免文字与开关挤在一起 */
@media (max-width: 560px) {
    .settings-switch-grid {
        grid-template-columns: 1fr;
    }
}

.switch-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 12px;
    border: 1px solid var(--json-tool-border);
    border-radius: 8px;
    background: var(--json-tool-surface-raised);
    color: var(--json-tool-text);
    transition:
        border-color 0.2s ease,
        background 0.2s ease,
        box-shadow 0.2s ease;
    min-height: 70px;
}

.switch-card:hover {
    border-color: var(--json-tool-hover-border);
    background: var(--json-tool-hover-bg);
    box-shadow: 0 2px 6px rgba(64, 158, 255, 0.08);
}

/* 标题 + 开关同行：保证开关与标题垂直居中对齐 */
.switch-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
}

.switch-card-toggle {
    flex-shrink: 0;
}

.switch-card-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--json-tool-text);
    line-height: 1.35;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
    min-width: 0;
}

.switch-card-desc {
    font-size: 12px;
    color: var(--json-tool-text-muted);
    line-height: 1.55;
    display: block;
    white-space: normal;
    overflow-wrap: anywhere;
    min-height: calc(12px * 1.55 * 2);
}

/* 排序方式下拉框固定宽度，为标题预留空间；选项使用简短文案。 */
.switch-card-select {
    width: 180px;
    flex-shrink: 0;
}

/* 强制下拉面板宽度跟随触发器，避免英文下 popper 自适应撑宽 */
:global(.sort-method-select-popper.el-popper) {
    min-width: 180px !important;
    width: 180px !important;
}

/* 排序卡片的 radio 文案较长（如"按字段值"、"正序（升序）"），
   允许 wrap 防止挤压；该选择器仅作用于带有 .switch-card--wide 的卡片内的 radio 组 */
.switch-card--wide .switch-card-radio-group {
    flex-wrap: wrap;
    justify-content: flex-end;
}

.button-visibility-list {
    display: grid;
    grid-template-columns: repeat(5, max-content);
    justify-content: space-between;
    width: 100%;
    grid-auto-rows: min-content;
    gap: 8px 16px;
    align-items: start;
}

/* Adapt to the available settings width, keeping at most five aligned columns. */
@container (max-width: 480px) {
    .button-visibility-list { grid-template-columns: repeat(3, max-content); }
}
@container (max-width: 300px) {
    .button-visibility-list { grid-template-columns: repeat(2, max-content); }
}

.button-visibility-item {
    display: flex;
    align-items: center;
}

.button-visibility-item :deep(.el-checkbox) {
    width: 100%;
    margin: 0;
}

.button-visibility-item :deep(.el-checkbox__label) {
    font-size: 14px;
    color: var(--json-tool-text-muted);
}

/* 响应式设计 */
@media (max-width: 768px) {
    .settings-dialog-wrapper {
        width: 95vw;
        max-width: none;
    }

    .dialog-header-with-close {
        gap: 8px;
    }

}

/* The real settings dialog remains the focus owner; guidance controls sit in its footer. */
:global(.el-dialog.settings-dialog-wrapper.has-guide) {
    max-width: calc(100vw - 48px);
    height: min(760px, 84dvh);
    max-height: 84dvh;
    margin: 6vh 0 0 max(24px, calc((100vw - 1180px) / 2));
}
:global(.el-dialog.settings-dialog-wrapper.has-guide > .el-dialog__body) { min-height: 0; overflow-y: auto; }
.settings-dialog-layout.has-guide { display: block; }
}
</style>
