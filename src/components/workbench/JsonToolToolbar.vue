<template>
            <div class="tool-bar-wrapper" ref="messageToolbarRef" :inert="!editorRuntimeReady || walkthrough.active.value">
                <!-- 左侧渐变遮罩和滚动按钮 -->
                <div v-if="canScrollLeft" class="scroll-indicator scroll-indicator-left">
                    <button
                        type="button"
                        class="el-button el-button--primary el-button--small is-circle scroll-btn scroll-btn-left"
                        :aria-label="settingsTxt.toolbarScrollLeftAria"
                        @click="scrollToolBar('left')">
                        <i class="el-icon" aria-hidden="true"><WorkbenchIcon name="arrow-left" /></i>
                    </button>
                    <div class="gradient-mask gradient-mask-left"></div>
                </div>

                <!-- Diff 模式工具栏 -->
                <div v-if="diffMode.isDiffMode.value" class="tool-bar diff-tool-bar" tabindex="-1">
                    <button
                        type="button"
                        class="el-button el-button--info settings-tool-button"
                        :class="{ 'is-disabled': repair.repairing.value }"
                        :aria-label="settingsTxt.dialogTitle"
                        :disabled="repair.repairing.value"
                        @click="openSettingsDialog">
                        <i class="el-icon" aria-hidden="true"><WorkbenchIcon name="setting" /></i>
                    </button>
                    <div class="diff-nav-group">
                        <div class="diff-nav-cluster" :class="{ 'is-disabled': diffMode.comparisonBusy.value || diffMode.diffCount.value === 0 }">
                            <button
                                type="button"
                                class="diff-nav-action diff-nav-action-prev"
                                :disabled="diffMode.comparisonBusy.value || diffMode.diffCount.value === 0"
                                @click="diffMode.goToPrevDiff">
                                <i class="el-icon" aria-hidden="true"><WorkbenchIcon name="arrow-left" /></i>
                                <span>{{ settingsTxt.diffPrev }}</span>
                            </button>
                            <span
                                class="diff-nav-status"
                                :class="{ 'is-jumpable': !diffJumpDisabled }"
                                :title="diffJumpDisabled ? undefined : settingsTxt.diffJumpHint"
                                @click="focusDiffJumpInput">
                                <template v-if="comparisonMode && comparisonLoading">{{ comparisonKind === 'masking' ? settingsTxt.maskingCompareLoading : settingsTxt.repairCompareLoading }}</template>
                                <template v-else-if="diffMode.comparisonBusy.value">{{ settingsTxt.repairDiffWorking }}</template>
                                <template v-else>{{ settingsTxt.diffCountSummary(diffMode.activeDiffIndex.value, diffMode.diffCount.value) }}</template>
                            </span>
                            <button
                                type="button"
                                class="diff-nav-action diff-nav-action-next"
                                :disabled="diffMode.comparisonBusy.value || diffMode.diffCount.value === 0"
                                @click="diffMode.goToNextDiff">
                                <span>{{ settingsTxt.diffNext }}</span>
                                <i class="el-icon" aria-hidden="true"><WorkbenchIcon name="arrow-right" /></i>
                            </button>
                        </div>
                        <div
                            class="diff-jump-control"
                            :class="{ 'is-disabled': diffJumpDisabled }"
                            role="group"
                            :aria-label="settingsTxt.diffJumpAria">
                            <input
                                ref="diffJumpInputRef"
                                :value="diffJumpInput"
                                type="text"
                                inputmode="numeric"
                                autocomplete="off"
                                spellcheck="false"
                                class="diff-jump-input"
                                :disabled="diffJumpDisabled"
                                :placeholder="diffJumpPlaceholder"
                                :aria-label="settingsTxt.diffJumpInputAria"
                                @input="handleDiffJumpInput"
                                @keydown.enter.prevent="submitDiffJump"
                                @keydown.escape.stop="cancelDiffJump" />
                            <button
                                type="button"
                                class="diff-jump-action"
                                :disabled="diffJumpDisabled"
                                @click="submitDiffJump">
                                {{ settingsTxt.diffJumpGo }}
                            </button>
                        </div>
                    </div>
                    <button type="button" class="el-button el-button--info diff-exit-button" @click="exitComparisonMode">{{ settingsTxt.diffExit }}</button>
                </div>

                <!-- 普通模式工具栏 -->
                <div v-else class="tool-bar" ref="toolBarRef" tabindex="-1" @scroll="handleToolBarScroll">
                    <button
                        type="button"
                        class="el-button el-button--info settings-tool-button"
                        :class="{ 'is-disabled': repair.repairing.value }"
                        :aria-label="settingsTxt.dialogTitle"
                        :disabled="repair.repairing.value"
                        @click="openSettingsDialog">
                        <i class="el-icon" aria-hidden="true">
                            <WorkbenchIcon name="setting" />
                        </i>
                    </button>

                    <!-- 演示模式下，除"设置"按钮外的所有功能暂时禁用，避免用户误操作打断引导流程 -->
                    <div class="toolbar-actions" :class="{ 'demo-locked-area': isDemoMode }" :inert="repair.repairing.value">
                        <div class="el-button-group main-action-group" role="group">
                            <button
                                v-if="buttonVisibility.format || walkthrough.active.value"
                                type="button"
                                data-guide-tool="format"
                                class="el-button el-button--primary json-format-button"
                                :class="{ 'is-loading': repair.showLoading.value, 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                :aria-busy="repair.repairing.value"
                                @click="formatJSON">
                                <i v-if="repair.showLoading.value" class="el-icon is-loading" aria-hidden="true"><WorkbenchIcon name="loading" /></i>
                                <span>{{ settingsTxt.toolFormat }}</span>
                            </button>
                            <button
                                v-if="buttonVisibility.compress"
                                type="button"
                                data-guide-tool="compress"
                                class="el-button el-button--primary"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                @click="compressJSON">
                                {{ settingsTxt.toolCompress }}
                            </button>
                            <button
                                v-if="buttonVisibility.escape"
                                type="button"
                                data-guide-tool="escape"
                                class="el-button el-button--primary"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                @click="compressAndEscapeJSON">
                                {{ settingsTxt.toolEscape }}
                            </button>
                            <button
                                v-if="buttonVisibility.unescape"
                                type="button"
                                data-guide-tool="unescape"
                                class="el-button el-button--primary"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                @click="unescapeJSON()">
                                {{ settingsTxt.toolUnescape }}
                            </button>
                            <button
                                v-if="buttonVisibility.masking"
                                type="button"
                                data-guide-tool="masking"
                                class="el-button el-button--primary"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                @click="openDataMaskingDialog">
                                {{ settingsTxt.toolMasking }}
                            </button>
                            <button
                                v-if="buttonVisibility.sort"
                                type="button"
                                data-guide-tool="sort"
                                class="el-button el-button--primary"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                @click="handleAdvancedCommand('sort')">
                                {{ settingsTxt.toolSort }}
                            </button>
                            <button
                                v-if="buttonVisibility.archive"
                                type="button"
                                data-guide-tool="archive"
                                class="el-button el-button--primary"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                @click="handleSaveArchive">
                                {{ settingsTxt.toolArchive }}
                            </button>
                            <button
                                v-if="buttonVisibility.diff"
                                type="button"
                                data-guide-tool="diff"
                                class="el-button el-button--primary"
                                :class="{ 'is-disabled': repair.repairing.value }"
                                :disabled="repair.repairing.value"
                                @click="diffMode.enterDiffMode">
                                {{ settingsTxt.toolDiff }}
                            </button>

                            <WorkbenchDropdown
                                v-if="buttonVisibility.dataConvert"
                                data-guide-tool="convert"
                                class="data-convert-dropdown"
                                :disabled="repair.repairing.value"
                                @command="handleConvert">
                                {{ settingsTxt.toolDataConvert }}
                                <template #dropdown>
                                    <WorkbenchDropdownItem command="yaml">{{ settingsTxt.convertYaml }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="toml">{{ settingsTxt.convertToml }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="xml">{{ settingsTxt.convertXml }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="go">{{ settingsTxt.convertGo }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="typescript">{{ settingsTxt.convertTypeScript }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="java">{{ settingsTxt.convertJava }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="python">{{ settingsTxt.convertPython }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="cpp">{{ settingsTxt.convertCpp }}</WorkbenchDropdownItem>
                                    <WorkbenchDropdownItem command="cookie">{{ settingsTxt.convertCookie }}</WorkbenchDropdownItem>
                                </template>
                            </WorkbenchDropdown>
                        </div>

                        <div v-if="buttonVisibility.collapse" data-guide-tool="fold" class="collapse-control" role="group" :aria-disabled="repair.repairing.value || maxLevel === 0" :aria-label="settingsTxt.foldingControlsAria">
                            <WorkbenchLevelSelect
                                v-model="selectedLevel"
                                :max-level="maxLevel"
                                :placeholder="settingsTxt.levelPlaceholder"
                                :ariaLabel="settingsTxt.levelAriaLabel"
                                :level-label="settingsTxt.levelLabel"
                                :is-option-disabled="isFoldLevelDisabled"
                                :disabled="repair.repairing.value || maxLevel === 0" />
                            <button
                                type="button"
                                class="el-button el-button--primary level-action-button"
                                :class="{ 'level-action-button-disabled-by-level': isSelectedFoldLevelDisabled, 'is-disabled': repair.repairing.value || maxLevel === 0 || isSelectedFoldLevelDisabled }"
                                @click="handleLevelAction"
                                :disabled="repair.repairing.value || maxLevel === 0 || isSelectedFoldLevelDisabled">
                                {{ settingsTxt.collapse }}
                            </button>
                        </div>
                    </div>
                </div>

                <!-- 右侧渐变遮罩和滚动按钮 -->
                <div v-if="canScrollRight" class="scroll-indicator scroll-indicator-right">
                    <div class="gradient-mask gradient-mask-right"></div>
                    <button
                        type="button"
                        class="el-button el-button--primary el-button--small is-circle scroll-btn scroll-btn-right"
                        :aria-label="settingsTxt.toolbarScrollRightAria"
                        @click="scrollToolBar('right')">
                        <i class="el-icon" aria-hidden="true"><WorkbenchIcon name="arrow-right" /></i>
                    </button>
                </div>
            </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import WorkbenchDropdown from './WorkbenchDropdown.vue';
import WorkbenchDropdownItem from './WorkbenchDropdownItem.vue';
import WorkbenchIcon from './WorkbenchIcon.vue';
import WorkbenchLevelSelect from './WorkbenchLevelSelect.vue';
import { useWorkbenchContext } from './context';

const {
    settingsTxt,
    repair,
    diffMode,
    buttonVisibility,
    editorRuntimeReady,
    maxLevel,
    selectedLevel,
    toolBarRef,
    messageToolbarRef,
    canScrollLeft,
    canScrollRight,
    comparisonMode,
    comparisonKind,
    comparisonLoading,
    isDemoMode,
    walkthrough,
    scrollToolBar,
    handleToolBarScroll,
    openSettingsDialog,
    exitComparisonMode,
    formatJSON,
    compressJSON,
    compressAndEscapeJSON,
    unescapeJSON,
    openDataMaskingDialog,
    handleAdvancedCommand,
    handleSaveArchive,
    handleConvert,
    isFoldLevelDisabled,
    isSelectedFoldLevelDisabled,
    handleLevelAction,
} = useWorkbenchContext();

const diffJumpInputRef = ref<HTMLInputElement | null>(null);
const diffJumpInput = ref('');
const diffJumpDisabled = computed(
    () => (comparisonMode.value && comparisonLoading.value) || diffMode.comparisonBusy.value || diffMode.diffCount.value <= 1,
);
const diffJumpPlaceholder = computed(
    () => (diffMode.diffCount.value > 1 ? `1 ~ ${diffMode.diffCount.value}` : settingsTxt.value.diffJumpPlaceholder),
);

watch([() => diffMode.isDiffMode.value, () => diffMode.diffCount.value], () => {
    diffJumpInput.value = '';
});

const focusDiffJumpInput = () => {
    if (diffJumpDisabled.value) return;
    diffJumpInputRef.value?.focus();
    diffJumpInputRef.value?.select();
};

const handleDiffJumpInput = (event: Event) => {
    const input = event.target as HTMLInputElement | null;
    if (!input) return;
    const digitsOnly = input.value.replace(/\D+/g, '');
    const maxLen = Math.max(1, String(diffMode.diffCount.value).length + 1);
    const bounded = digitsOnly.slice(0, maxLen);
    diffJumpInput.value = bounded;
    if (input.value !== bounded) input.value = bounded;
};

const cancelDiffJump = () => {
    diffJumpInput.value = '';
    diffJumpInputRef.value?.blur();
};

const submitDiffJump = () => {
    if (diffJumpDisabled.value) return;
    const raw = diffJumpInput.value.trim();
    if (!raw) {
        diffJumpInputRef.value?.focus();
        return;
    }
    const target = Number.parseInt(raw, 10);
    if (!Number.isFinite(target)) {
        diffJumpInput.value = '';
        return;
    }
    const clamped = Math.max(1, Math.min(diffMode.diffCount.value, target));
    diffMode.goToDiff(clamped - 1);
    diffJumpInput.value = '';
    diffJumpInputRef.value?.blur();
};
</script>

<style scoped src="./styles/toolbar.css"></style>
