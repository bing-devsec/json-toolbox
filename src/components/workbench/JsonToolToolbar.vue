<template>
            <div class="tool-bar-wrapper" ref="messageToolbarRef" :inert="!editorRuntimeReady || walkthrough.active.value">
                <!-- 左侧渐变遮罩和滚动按钮 -->
                <div v-if="canScrollLeft" class="scroll-indicator scroll-indicator-left">
                    <el-button type="primary" circle size="small" class="scroll-btn scroll-btn-left" :aria-label="settingsTxt.toolbarScrollLeftAria" @click="scrollToolBar('left')" :icon="ArrowLeft" />
                    <div class="gradient-mask gradient-mask-left"></div>
                </div>

                <!-- Diff 模式工具栏 -->
                <div v-if="diffMode.isDiffMode.value" class="tool-bar diff-tool-bar" tabindex="-1">
                    <el-button type="info" class="settings-tool-button" :aria-label="settingsTxt.dialogTitle" :disabled="repair.repairing.value" @click="openSettingsDialog">
                        <el-icon><Setting /></el-icon>
                    </el-button>
                    <div class="diff-nav-group">
                        <div class="diff-nav-cluster">
                            <button
                                type="button"
                                class="diff-nav-action diff-nav-action-prev"
                                :disabled="diffMode.comparisonBusy.value || diffMode.diffCount.value === 0"
                                @click="diffMode.goToPrevDiff">
                                <el-icon><ArrowLeft /></el-icon>
                                <span>{{ settingsTxt.diffPrev }}</span>
                            </button>
                            <span class="diff-nav-status">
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
                                <el-icon><ArrowRight /></el-icon>
                            </button>
                        </div>
                    </div>
                    <el-button type="info" class="diff-exit-button" @click="exitComparisonMode">{{ settingsTxt.diffExit }}</el-button>
                </div>

                <!-- 普通模式工具栏 -->
                <div v-else class="tool-bar" ref="toolBarRef" tabindex="-1" @scroll="handleToolBarScroll">
                    <el-button type="info" class="settings-tool-button" :aria-label="settingsTxt.dialogTitle" :disabled="repair.repairing.value" @click="openSettingsDialog">
                        <el-icon>
                            <Setting />
                        </el-icon>
                    </el-button>

                    <!-- 演示模式下，除"设置"按钮外的所有功能暂时禁用，避免用户误操作打断引导流程 -->
                    <div class="toolbar-actions" :class="{ 'demo-locked-area': isDemoMode }" :inert="repair.repairing.value">
                        <el-button-group class="main-action-group">
                            <el-button v-if="buttonVisibility.format || walkthrough.active.value" data-guide-tool="format" class="json-format-button" type="primary" :loading="repair.showLoading.value" :disabled="repair.repairing.value" :aria-busy="repair.repairing.value" @click="formatJSON">
                                {{ settingsTxt.toolFormat }}
                            </el-button>
                            <el-button v-if="buttonVisibility.compress" data-guide-tool="compress" type="primary" :disabled="repair.repairing.value" @click="compressJSON">
                                {{ settingsTxt.toolCompress }}
                            </el-button>
                            <el-button v-if="buttonVisibility.escape" data-guide-tool="escape" type="primary" :disabled="repair.repairing.value" @click="compressAndEscapeJSON">
                                {{ settingsTxt.toolEscape }}
                            </el-button>
                            <el-button v-if="buttonVisibility.unescape" data-guide-tool="unescape" type="primary" :disabled="repair.repairing.value" @click="handleEscapeCommand('unescape')">
                                {{ settingsTxt.toolUnescape }}
                            </el-button>
                            <el-button v-if="buttonVisibility.masking" data-guide-tool="masking" type="primary" :disabled="repair.repairing.value" @click="openDataMaskingDialog">
                                {{ settingsTxt.toolMasking }}
                            </el-button>
                            <el-button v-if="buttonVisibility.sort" data-guide-tool="sort" type="primary" :disabled="repair.repairing.value" @click="handleAdvancedCommand('sort')">
                                {{ settingsTxt.toolSort }}
                            </el-button>
                            <el-button v-if="buttonVisibility.archive" data-guide-tool="archive" type="primary" :disabled="repair.repairing.value" @click="handleSaveArchive">
                                {{ settingsTxt.toolArchive }}
                            </el-button>
                            <el-button v-if="buttonVisibility.diff" data-guide-tool="diff" type="primary" :disabled="repair.repairing.value" @click="diffMode.enterDiffMode">{{ settingsTxt.toolDiff }}</el-button>

                            <el-dropdown v-if="buttonVisibility.dataConvert" data-guide-tool="convert" class="data-convert-dropdown" trigger="click" :disabled="repair.repairing.value" @command="handleConvert">
                                <el-button type="primary" :disabled="repair.repairing.value">
                                    {{ settingsTxt.toolDataConvert }}
                                    <el-icon class="el-icon--right">
                                        <ArrowDown />
                                    </el-icon>
                                </el-button>
                                <template #dropdown>
                                    <el-dropdown-menu>
                                        <el-dropdown-item command="yaml">{{ settingsTxt.convertYaml }}</el-dropdown-item>
                                        <el-dropdown-item command="toml">{{ settingsTxt.convertToml }}</el-dropdown-item>
                                        <el-dropdown-item command="xml">{{ settingsTxt.convertXml }}</el-dropdown-item>
                                        <el-dropdown-item command="go">{{ settingsTxt.convertGo }}</el-dropdown-item>
                                        <el-dropdown-item command="typescript">{{ settingsTxt.convertTypeScript }}</el-dropdown-item>
                                        <el-dropdown-item command="java">{{ settingsTxt.convertJava }}</el-dropdown-item>
                                        <el-dropdown-item command="python">{{ settingsTxt.convertPython }}</el-dropdown-item>
                                        <el-dropdown-item command="cpp">{{ settingsTxt.convertCpp }}</el-dropdown-item>
                                        <el-dropdown-item command="cookie">{{ settingsTxt.convertCookie }}</el-dropdown-item>
                                    </el-dropdown-menu>
                                </template>
                            </el-dropdown>
                        </el-button-group>

                        <div v-if="buttonVisibility.collapse" data-guide-tool="fold" class="collapse-control" role="group" :aria-disabled="repair.repairing.value || maxLevel === 0" :aria-label="settingsTxt.foldingControlsAria">
                            <el-select
                                v-model="selectedLevel"
                                fit-input-width
                                :placeholder="settingsTxt.levelPlaceholder"
                                :aria-label="settingsTxt.levelAriaLabel"
                                class="level-select"
                                popper-class="level-select-dropdown"
                                :disabled="repair.repairing.value || maxLevel === 0">
                                <el-option v-if="maxLevel === 0" :label="settingsTxt.levelLabel(0)" :value="0" :disabled="true" />
                                <el-option v-for="n in maxLevel" :key="n" :label="getFoldLevelOptionLabel(n)" :data-guide-fold-level="n" :value="n" :disabled="isFoldLevelDisabled(n)" />
                            </el-select>
                            <el-button
                                type="primary"
                                class="level-action-button"
                                :class="{ 'level-action-button-disabled-by-level': isSelectedFoldLevelDisabled }"
                                @click="handleLevelAction"
                                :disabled="repair.repairing.value || maxLevel === 0 || isSelectedFoldLevelDisabled">
                                {{ settingsTxt.collapse }}
                            </el-button>
                        </div>
                    </div>
                </div>

                <!-- 右侧渐变遮罩和滚动按钮 -->
                <div v-if="canScrollRight" class="scroll-indicator scroll-indicator-right">
                    <div class="gradient-mask gradient-mask-right"></div>
                    <el-button type="primary" circle size="small" class="scroll-btn scroll-btn-right" :aria-label="settingsTxt.toolbarScrollRightAria" @click="scrollToolBar('right')" :icon="ArrowRight" />
                </div>
            </div>
</template>

<script setup lang="ts">
import { ArrowDown, ArrowLeft, ArrowRight, Setting } from '@element-plus/icons-vue';
import { ElButton, ElButtonGroup, ElDropdown, ElDropdownItem, ElDropdownMenu, ElIcon, ElOption, ElSelect } from 'element-plus';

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
    handleEscapeCommand,
    openDataMaskingDialog,
    handleAdvancedCommand,
    handleSaveArchive,
    handleConvert,
    getFoldLevelOptionLabel,
    isFoldLevelDisabled,
    isSelectedFoldLevelDisabled,
    handleLevelAction,
} = useWorkbenchContext();
</script>

<style scoped src="./styles/toolbar.css"></style>
