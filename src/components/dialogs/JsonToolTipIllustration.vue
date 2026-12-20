<template>
    <div class="tip-illustration" :data-tip-visual="tipId" :data-tip-locale="locale" aria-hidden="true">
        <TipSceneTabs v-if="tipId === 'tabs'" :visual-txt="visualTxt" :locale="locale"></TipSceneTabs>
        <TipSceneShortcuts v-else-if="tipId === 'shortcuts'" :visual-txt="visualTxt"></TipSceneShortcuts>
        <TipSceneContextMenu v-else-if="tipId === 'context-menu'" :visual-txt="visualTxt"></TipSceneContextMenu>
        <TipSceneTransfer v-else-if="tipId === 'transfer'" :visual-txt="visualTxt"></TipSceneTransfer>
        <TipSceneLayoutSplit v-else :visual-txt="visualTxt"></TipSceneLayoutSplit>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { getTipVisualTxt, type UsageTipId } from '../../utils/i18n/tips';

import TipSceneContextMenu from './tipIllustrations/TipSceneContextMenu.vue';
import TipSceneLayoutSplit from './tipIllustrations/TipSceneLayoutSplit.vue';
import TipSceneShortcuts from './tipIllustrations/TipSceneShortcuts.vue';
import TipSceneTabs from './tipIllustrations/TipSceneTabs.vue';
import TipSceneTransfer from './tipIllustrations/TipSceneTransfer.vue';

const props = withDefaults(defineProps<{ tipId: UsageTipId; locale?: 'zh' | 'en'; isMac?: boolean }>(), {
    locale: 'zh',
    isMac: false,
});

const visualTxt = computed(() => getTipVisualTxt(props.locale, props.isMac));
</script>

<style scoped>
@layer dialogs {
    .tip-illustration {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        height: 100%;
        user-select: none;
    }
}
</style>
