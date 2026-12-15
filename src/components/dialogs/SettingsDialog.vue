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
                <DialogCloseButton :aria-label="settingsTxt.closeAria" @click="visibleModel = false"></DialogCloseButton>
            </div>
        </template>
        <div class="settings-dialog-layout" :class="{ 'has-guide': walkthroughActive }">
            <div class="settings-dialog-content" :inert="walkthroughActive">
                <el-collapse v-model="activeNameModel" accordion>
                    <el-collapse-item name="theme" data-guide-section="theme">
                        <template #title><div class="settings-collapse-title"><el-icon class="column-title-icon"><Brush></Brush></el-icon><span>{{ sectionCopy.themeTitle }}</span><span class="settings-section-current">{{ currentThemeSummary }}</span></div></template>
                        <div class="settings-collapse-content interface-settings-content">
                            <div class="switch-card">
                                <div class="switch-card-head">
                                    <span class="switch-card-title">{{ sectionCopy.language }}</span>
                                    <el-radio-group
                                        :model-value="locale ?? 'zh'"
                                        class="switch-card-radio-group"
                                        :aria-label="sectionCopy.language"
                                        @change="$emit('switchLocale')">
                                        <el-radio value="zh" border>简体中文</el-radio>
                                        <el-radio value="en" border>English</el-radio>
                                    </el-radio-group>
                                </div>
                                <span class="switch-card-desc">{{ sectionCopy.languageDescription }}</span>
                            </div>
                            <AppearanceSettings
                                :locale="locale"
                                v-model:interface-style="interfaceStyleModel"
                                v-model:theme-mode="themeModeModel">
                            </AppearanceSettings>
                        </div>
                    </el-collapse-item>

                    <el-collapse-item v-if="!isDiffMode" name="settings" data-guide-section="settings">
                        <template #title>
                            <div class="settings-collapse-title"><el-icon class="column-title-icon"><Operation></Operation></el-icon><span>{{ settingsTxt.sectionGeneral }}</span></div>
                        </template>
                        <div class="settings-collapse-content">
                            <div class="toolbar-settings-options">
                                <div class="settings-subsection">
                                    <div class="settings-subsection-title">{{ settingsTxt.menuVisibilityTitle }}</div>
                                    <div class="button-visibility-list">
                                        <!-- 本地数据处理 -->
                                        <div class="button-visibility-item">
                                            <el-checkbox
                                                id="toolbar-visibility-compress"
                                                name="toolbar-visibility-compress"
                                                v-model="buttonVisibilityModel.compress">
                                                {{ settingsTxt.btnCompress }}
                                            </el-checkbox>
                                        </div>
                                        <div class="button-visibility-item">
                                            <el-checkbox id="toolbar-visibility-escape" name="toolbar-visibility-escape" v-model="buttonVisibilityModel.escape">{{ settingsTxt.btnEscape }}</el-checkbox>
                                        </div>
                                        <div class="button-visibility-item">
                                            <el-checkbox
                                                id="toolbar-visibility-unescape"
                                                name="toolbar-visibility-unescape"
                                                v-model="buttonVisibilityModel.unescape">
                                                {{ settingsTxt.btnUnescape }}
                                            </el-checkbox>
                                        </div>
                                        <div class="button-visibility-item">
                                            <el-checkbox
                                                id="toolbar-visibility-data-convert"
                                                name="toolbar-visibility-data-convert"
                                                v-model="buttonVisibilityModel.dataConvert">
                                                {{ settingsTxt.btnDataConvert }}
                                            </el-checkbox>
                                        </div>
                                        <!-- 第二行：数据处理与管理 -->
                                        <div class="button-visibility-item">
                                            <el-checkbox
                                                id="toolbar-visibility-masking"
                                                name="toolbar-visibility-masking"
                                                v-model="buttonVisibilityModel.masking">
                                                {{ settingsTxt.btnMasking }}
                                            </el-checkbox>
                                        </div>
                                        <div class="button-visibility-item">
                                            <el-checkbox id="toolbar-visibility-sort" name="toolbar-visibility-sort" v-model="buttonVisibilityModel.sort">{{ settingsTxt.btnSort }}</el-checkbox>
                                        </div>
                                        <div class="button-visibility-item">
                                            <el-checkbox
                                                id="toolbar-visibility-archive"
                                                name="toolbar-visibility-archive"
                                                v-model="buttonVisibilityModel.archive">
                                                {{ settingsTxt.btnArchive }}
                                            </el-checkbox>
                                        </div>
                                        <div class="button-visibility-item">
                                            <el-checkbox id="toolbar-visibility-diff" name="toolbar-visibility-diff" v-model="buttonVisibilityModel.diff">{{ settingsTxt.btnDiff }}</el-checkbox>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </el-collapse-item>

                    <el-collapse-item name="browser" data-guide-section="browser">
                        <template #title>
                            <div class="settings-collapse-title"><el-icon class="column-title-icon"><Compass></Compass></el-icon><span>{{ sectionCopy.browserTitle }}</span></div>
                        </template>
                        <div class="settings-collapse-content">
                            <JsonResponseCaptureSwitch v-if="visibleModel" :locale="locale" :active="activeNameModel === 'browser'"></JsonResponseCaptureSwitch>
                        </div>
                    </el-collapse-item>

                    <el-collapse-item name="editor" data-guide-section="editor">
                        <template #title><div class="settings-collapse-title"><el-icon class="column-title-icon"><Edit></Edit></el-icon><span>{{ sectionCopy.editorTitle }}</span></div></template>
                        <div class="settings-collapse-content">
                            <div class="settings-switch-grid">
                                <div class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">{{ settingsTxt.fontSizeTitleValue(fontSizeModel) }}</span>
                                        <el-radio-group v-model="fontSizeModel" class="switch-card-radio-group" :aria-label="settingsTxt.fontSizeLabel">
                                            <el-radio :value="12" border>12</el-radio>
                                            <el-radio :value="13" border>13</el-radio>
                                            <el-radio :value="14" border>14</el-radio>
                                        </el-radio-group>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.fontSizeStaticDesc }}</span>
                                </div>
                                <div class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">
                                            {{ wordWrapModel ? settingsTxt.wordWrapTitleOff : settingsTxt.wordWrapTitleOn }}
                                        </span>
                                        <el-switch
                                            class="switch-card-toggle"
                                            v-model="wordWrapModel"
                                            :inactive-value="true"
                                            :active-value="false"
                                            size="default">
                                        </el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.wordWrapStaticDesc }}</span>
                                </div>
                                <div class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">
                                            {{ enableDiagnosticsModel ? settingsTxt.diagnosticsTitleOn : settingsTxt.diagnosticsTitleOff }}
                                        </span>
                                        <el-switch class="switch-card-toggle" v-model="enableDiagnosticsModel" size="default"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.diagnosticsStaticDesc }}</span>
                                </div>
                                <div class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">
                                            {{ doubleClickSelectStringModel ? settingsTxt.doubleClickSelectStringTitleOn : settingsTxt.doubleClickSelectStringTitleOff }}
                                        </span>
                                        <el-switch class="switch-card-toggle" v-model="doubleClickSelectStringModel" size="default"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.doubleClickSelectStringStaticDesc }}</span>
                                </div>
                                <div v-if="!isDiffMode" class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">
                                            {{ syncScrollEnabledModel ? settingsTxt.syncScrollTitleOn : settingsTxt.syncScrollTitleOff }}
                                        </span>
                                        <el-switch class="switch-card-toggle" v-model="syncScrollEnabledModel" size="default"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.syncScrollStaticDesc }}</span>
                                </div>
                                <div v-if="!isDiffMode" class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">
                                            {{ stickyScrollModel ? settingsTxt.stickyScrollTitleOn : settingsTxt.stickyScrollTitleOff }}
                                        </span>
                                        <el-switch class="switch-card-toggle" v-model="stickyScrollModel" size="default"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.stickyScrollStaticDesc }}</span>
                                </div>

                                <!-- 缩略图（仅普通模式） -->
                                <div v-if="!isDiffMode" class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">{{ showMinimapModel ? settingsTxt.minimapTitleOn : settingsTxt.minimapTitleOff }}</span>
                                        <el-switch class="switch-card-toggle" v-model="showMinimapModel" size="default"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.minimapStaticDesc }}</span>
                                </div>
                            </div>
                        </div>
                    </el-collapse-item>

                    <!-- 格式化设置 -->
                    <el-collapse-item name="format" data-guide-section="format">
                        <template #title>
                            <div class="settings-collapse-title">
                                <el-icon class="column-title-icon">
                                    <Document></Document>
                                </el-icon>
                                <span>{{ settingsTxt.sectionFormat }}</span>
                            </div>
                        </template>
                        <div class="settings-collapse-content">
                            <div class="settings-switch-grid">
                                <div class="switch-card">
                                    <div class="switch-card-head">
                                        <span :id="`${settingsLabelId}-indent`" class="switch-card-title">{{ settingsTxt.indentTitleValue(indentSizeModel) }}</span>
                                        <el-radio-group
                                            v-model="indentSizeModel"
                                            class="switch-card-radio-group"
                                            :aria-labelledby="`${settingsLabelId}-indent`">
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
                                        <el-switch class="switch-card-toggle" v-model="repairOnFormatModel"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.repairSettingDesc }}</span>
                                </div>
                                <!-- 自动解码 -->
                                <div class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">{{ encodingModeModel ? settingsTxt.encodingTitleOn : settingsTxt.encodingTitleOff }}</span>
                                        <el-switch class="switch-card-toggle" v-model="encodingModeModel" size="default"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.encodingStaticDesc }}</span>
                                </div>

                                <!-- 数组样式 -->
                                <div class="switch-card">
                                    <div class="switch-card-head">
                                        <span class="switch-card-title">
                                            {{ arrayNewLineModel ? settingsTxt.arrayStyleTitleOn : settingsTxt.arrayStyleTitleOff }}
                                        </span>
                                        <el-switch
                                            class="switch-card-toggle"
                                            v-model="arrayNewLineModel"
                                            :inactive-value="true"
                                            :active-value="false"
                                            size="default">
                                        </el-switch>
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
                                    <Refresh></Refresh>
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
                                        <el-switch class="switch-card-toggle" v-model="recursiveUnescapeModel" size="default"></el-switch>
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
                                    <Sort></Sort>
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
                                        <el-switch class="switch-card-toggle" v-model="diffSortArraysModel" size="default"></el-switch>
                                    </div>
                                    <span class="switch-card-desc">{{ settingsTxt.diffSortArraysStaticDesc }}</span>
                                </div>

                                <!-- 排序方向（与普通模式共用） -->
                                <div class="switch-card switch-card--wide">
                                    <div class="switch-card-head">
                                        <span :id="`${settingsLabelId}-sort-order`" class="switch-card-title">{{ settingsTxt.sortOrderLabel }}</span>
                                        <el-radio-group
                                            v-model="sortOrderModel"
                                            class="switch-card-radio-group"
                                            :aria-labelledby="`${settingsLabelId}-sort-order`">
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
                                        <span :id="`${settingsLabelId}-sort-method`" class="switch-card-title">{{ settingsTxt.sortMethodLabel }}</span>
                                        <el-radio-group
                                            v-model="sortMethodModel"
                                            class="switch-card-radio-group"
                                            :aria-labelledby="`${settingsLabelId}-sort-method`">
                                            <el-radio value="dictionary" border>{{ settingsTxt.sortMethodDictionary }}</el-radio>
                                            <el-radio value="length" border>{{ settingsTxt.sortMethodLength }}</el-radio>
                                            <el-radio value="field" border>{{ settingsTxt.sortMethodField }}</el-radio>
                                        </el-radio-group>
                                    </div>
                                    <span class="switch-card-desc">{{ sortMethodDynamicDesc }}</span>
                                </div>

                                <!-- 排序方向 -->
                                <div class="switch-card switch-card--wide">
                                    <div class="switch-card-head">
                                        <span :id="`${settingsLabelId}-sort-order`" class="switch-card-title">{{ settingsTxt.sortOrderLabel }}</span>
                                        <el-radio-group
                                            v-model="sortOrderModel"
                                            class="switch-card-radio-group"
                                            :aria-labelledby="`${settingsLabelId}-sort-order`">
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
            <slot v-if="walkthroughActive" name="walkthrough"></slot>
            <div v-if="!walkthroughActive" class="dialog-footer">
                <el-button @click="visibleModel = false">{{ settingsTxt.btnClose }}</el-button>
            </div>
        </template>
    </el-dialog>
</template>

<script setup lang="ts">
import { Brush, Compass, Document, Edit, Operation, Refresh, Sort } from '@element-plus/icons-vue';
import { ElButton, ElCheckbox, ElCollapse, ElCollapseItem, ElDialog, ElIcon, ElRadio, ElRadioGroup, ElSwitch } from 'element-plus';
import { computed, useId } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/checkbox/style/css';
import 'element-plus/es/components/collapse/style/css';
import 'element-plus/es/components/collapse-item/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/icon/style/css';
import 'element-plus/es/components/radio/style/css';
import 'element-plus/es/components/radio-group/style/css';
import 'element-plus/es/components/switch/style/css';

import { interfaceStyles } from '../../themes/metadata';
import JsonResponseCaptureSwitch from '../JsonResponseCaptureSwitch.vue';
import type { SettingsDialogModel } from '../composables/useToolSettings';
import type { SettingsTxt } from '../utils/i18n';
import { getSettingsSectionTxt } from '../utils/i18n/settings';

import AppearanceSettings from './AppearanceSettings.vue';
import DialogCloseButton from './DialogCloseButton.vue';

import '../styles/option-group.css';
import './settingsLayout.css';

interface Props {
    walkthroughActive?: boolean;
    locale?: 'zh' | 'en';
    settings: SettingsDialogModel;
    settingsTxt: SettingsTxt;
    isDiffMode: boolean;
}

const props = defineProps<Props>();
const visibleModel = defineModel<boolean>('visible', { required: true });
const activeNameModel = defineModel<string | number>('activeName', { required: true });
defineEmits<{ switchLocale: [] }>();

const {
    buttonVisibility: buttonVisibilityModel,
    interfaceStyle: interfaceStyleModel,
    themeMode: themeModeModel,
    fontSize: fontSizeModel,
    indentSize: indentSizeModel,
    enableDiagnostics: enableDiagnosticsModel,
    wordWrap: wordWrapModel,
    doubleClickSelectString: doubleClickSelectStringModel,
    syncScrollEnabled: syncScrollEnabledModel,
    stickyScroll: stickyScrollModel,
    showMinimap: showMinimapModel,
    encodingMode: encodingModeModel,
    arrayNewLine: arrayNewLineModel,
    repairOnFormat: repairOnFormatModel,
    recursiveUnescape: recursiveUnescapeModel,
    sortMethod: sortMethodModel,
    sortOrder: sortOrderModel,
    diffSortArrays: diffSortArraysModel,
} = props.settings;

const sectionCopy = computed(() => getSettingsSectionTxt(props.locale));
const currentThemeSummary = computed(() => {
    const style = interfaceStyles.find(item => item.id === interfaceStyleModel.value) ?? interfaceStyles[0];
    const english = props.locale === 'en';
    return `${english ? style.en : style.zh} · ${themeModeModel.value === 'dark' ? sectionCopy.value.modeDark : sectionCopy.value.modeLight}`;
});
const settingsLabelId = useId();

const sortMethodDynamicDesc = computed(() => {
    switch (sortMethodModel.value) {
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

/* 设置卡片网格布局 */
.settings-switch-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
}

.settings-switch-grid.settings-switch-grid--values {
    grid-template-columns: 1fr;
}

.settings-switch-grid--values .switch-card-desc {
    min-height: auto;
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

/* 排序卡片的选项文案较长：窄屏或双列（Diff 模式）下优先换行而非把标题挤成省略号 */
.switch-card--wide .switch-card-head {
    flex-wrap: wrap;
    row-gap: 8px;
}

.switch-card--wide .switch-card-title {
    flex: 0 0 auto;
    overflow: visible;
    text-overflow: clip;
}

.switch-card--wide .switch-card-radio-group {
    flex: 0 1 auto;
    min-width: 0;
    flex-wrap: wrap;
    justify-content: flex-start;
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

/* 适应可用的设置面板宽度，最多保持五列对齐。 */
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

/* 焦点仍归属于真实的设置弹窗；引导控制按钮位于其页脚中。 */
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
