<template>
    <el-dialog
        :append-to="themeOverlayTarget"
        v-model="visible"
        class="json-tool-dialog path-help-dialog"
        width="680px"
        :close-on-click-modal="true"
        :show-close="false"
        align-center>
        <template #header="{ titleId }">
            <div class="dialog-header">
                <span :id="titleId" class="dialog-title">{{ maskTxt.pathHelpDialogTitle }}</span>
                <DialogCloseButton :aria-label="maskTxt.pathHelpCloseAria" @click="visible = false"></DialogCloseButton>
            </div>
        </template>
        <div class="path-help-doc">
            <p class="path-help-lead">{{ maskTxt.pathHelpLead }}</p>

            <section class="path-help-section">
                <h4 class="path-help-section-title">{{ maskTxt.pathRuleBasicTitle }}</h4>
                <div class="path-help-table-wrap">
                    <table class="path-help-compare-table">
                        <thead>
                            <tr>
                                <th>{{ maskTxt.pathRuleColSyntax }}</th>
                                <th>{{ maskTxt.pathRuleColDesc }}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>
                                    <div class="path-help-code-stack">
                                        <code>name</code>
                                        <code>user.password</code>
                                    </div>
                                </td>
                                <td>{{ maskTxt.pathRuleExactDesc }}</td>
                            </tr>
                            <tr>
                                <td>
                                    <div class="path-help-code-stack">
                                        <code>users[*].email</code>
                                        <code>tags[*]</code>
                                    </div>
                                </td>
                                <td>{{ maskTxt.pathRuleArrayDesc }}</td>
                            </tr>
                            <tr>
                                <td>
                                    <div class="path-help-code-stack">
                                        <code>*.password</code>
                                        <code>*phone*</code>
                                        <code>user.*</code>
                                    </div>
                                </td>
                                <td>{{ maskTxt.pathRuleWildcardDesc }}</td>
                            </tr>
                            <tr>
                                <td>
                                    <div class="path-help-code-stack">
                                        <code>A | B</code>
                                    </div>
                                </td>
                                <td>{{ maskTxt.pathRuleOrDesc }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </section>

            <section class="path-help-section">
                <h4 class="path-help-section-title">{{ maskTxt.pathRuleRecursiveTitle }}</h4>
                <p class="path-help-section-desc">{{ maskTxt.pathRuleRecursiveLead }}</p>
                <div class="path-help-table-wrap">
                    <table class="path-help-compare-table">
                        <thead>
                            <tr>
                                <th>{{ maskTxt.pathRuleCompareColSyntax }}</th>
                                <th>{{ maskTxt.pathRuleCompareColScope }}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td><code>menus[*]*.name</code></td>
                                <td>{{ maskTxt.pathRuleCompareTreeAll }}</td>
                            </tr>
                            <tr>
                                <td><code>menus[*].*.name</code></td>
                                <td>{{ maskTxt.pathRuleCompareTreeDeep }}</td>
                            </tr>
                            <tr>
                                <td><code>user*.name</code></td>
                                <td>{{ maskTxt.pathRuleCompareUserPrefix }}</td>
                            </tr>
                            <tr>
                                <td><code>user.name | user.*.name</code></td>
                                <td>{{ maskTxt.pathRuleCompareUserExactAll }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </section>

            <section class="path-help-section">
                <h4 class="path-help-section-title">{{ maskTxt.pathRuleTipsTitle }}</h4>
                <ul class="path-help-list">
                    <li>{{ maskTxt.pathRuleTipPriority }}</li>
                    <li>{{ maskTxt.pathRuleTipLimits }}</li>
                    <li>{{ maskTxt.pathRuleTipAutocomplete }}</li>
                </ul>
            </section>
        </div>
        <template #footer>
            <div class="dialog-footer">
                <el-button type="primary" @click="visible = false">{{ maskTxt.btnGotIt }}</el-button>
            </div>
        </template>
    </el-dialog>
</template>

<script setup lang="ts">
import { ElButton, ElDialog } from 'element-plus';
import { computed } from 'vue';

import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';

import { useJsonToolOverlayTarget } from '../../../themes/overlayTarget';
import type { MaskTxt } from '../../../utils/i18n/dataMasking';
import DialogCloseButton from '../DialogCloseButton.vue';

const props = defineProps<{
    modelValue: boolean;
    maskTxt: MaskTxt;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: boolean];
}>();

const themeOverlayTarget = useJsonToolOverlayTarget();

const visible = computed({
    get: () => props.modelValue,
    set: (value: boolean) => emit('update:modelValue', value),
});
</script>

<style scoped>
@layer dialogs {
    .path-help-doc {
        display: flex;
        flex-direction: column;
        gap: 14px;
        font-size: 13px;
        line-height: 1.65;
        color: var(--json-tool-text);
    }

    .path-help-lead {
        margin: 0;
        color: var(--json-tool-text-muted);
    }

    .path-help-section {
        padding: 12px 14px;
        border-radius: 6px;
        background-color: var(--json-tool-surface-soft);
        border: 1px solid var(--json-tool-border);
    }

    .path-help-section-title {
        margin: 0 0 8px 0;
        font-size: 14px;
        font-weight: 600;
        color: var(--theme-accent, #409eff);
    }

    .path-help-section-desc {
        margin: 0 0 8px 0;
        color: var(--json-tool-text);
    }

    .path-help-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        margin: 0;
        padding-left: 18px;
        font-size: 12px;
    }

    .path-help-code-stack {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
    }

    .path-help-table-wrap {
        overflow-x: auto;
    }

    .path-help-compare-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
        background-color: var(--json-tool-surface-raised);
    }

    .path-help-compare-table th,
    .path-help-compare-table td {
        padding: 8px 10px;
        text-align: left;
        vertical-align: top;
        border: 1px solid var(--json-tool-border);
    }

    .path-help-compare-table th {
        font-weight: 600;
        white-space: nowrap;
        background-color: var(--json-tool-surface-header, var(--json-tool-surface-soft));
        color: var(--json-tool-text);
    }

    .path-help-compare-table td:first-child {
        white-space: nowrap;
    }

    .path-help-doc code {
        padding: 1px 6px;
        font-family: var(--json-tool-font-code);
        font-size: 12px;
        background-color: var(--json-tool-code-bg);
        border-radius: 3px;
        border: 1px solid var(--json-tool-border-strong, var(--json-tool-border));
        color: var(--theme-accent, #409eff);
    }
}
</style>
