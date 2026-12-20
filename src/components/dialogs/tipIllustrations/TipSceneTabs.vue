<template>
    <svg :data-tip-locale="locale" class="tip-svg" viewBox="0 0 460 156" fill="none">
        <rect class="svg-frame-pane" x="24" y="10" width="412" height="136"></rect>
        <rect class="svg-sidebar" x="24" y="10" width="111" height="136"></rect>
        <rect class="svg-header" x="24" y="10" width="111" height="29"></rect>
        <rect class="svg-divider-v" x="135" y="10" width="1.5" height="136"></rect>
        <rect class="svg-btn-soft svg-anim-tabs-newbtn" x="33" y="16" width="94" height="18" rx="4"></rect>
        <text class="svg-text-muted" x="80" y="28.5" text-anchor="middle">{{ visualTxt.newTab }}</text>

        <!-- 标签页 1：初始唯一且处于激活状态，拖动排序时顺滑下移让位 -->
        <g class="svg-anim-tabs-t1">
            <rect class="svg-tab-active svg-anim-tabs-t1-active" x="32" y="47" width="96" height="24" rx="4"></rect>
            <text class="svg-text-muted" x="42" y="62.5">1</text>
            <text class="svg-text-accent svg-anim-tabs-t1-active" x="42" y="62.5">1</text>
            <g class="svg-trash-icon svg-anim-tabs-t1-trash" transform="translate(113, 54)">
                <path d="M 1 2.5 L 8 2.5"></path>
                <path d="M 3 2.5 L 3 1.3 L 6 1.3 L 6 2.5"></path>
                <path d="M 2 2.5 L 2.5 8.8 L 6.5 8.8 L 7 2.5"></path>
                <path d="M 3.8 4.4 L 3.8 7 M 5.2 4.4 L 5.2 7"></path>
            </g>
        </g>

        <!-- 标签页 2：点击「+ 新建标签页」后出现并激活 -->
        <g class="svg-anim-tabs-t2">
            <rect class="svg-tab-idle" x="32" y="76" width="96" height="24" rx="4"></rect>
            <rect class="svg-tab-active svg-anim-tabs-t2-active" x="32" y="76" width="96" height="24" rx="4"></rect>
            <text class="svg-text-muted" x="42" y="91.5">2</text>
            <text class="svg-text-accent svg-anim-tabs-t2-active" x="42" y="91.5">2</text>
            <g class="svg-trash-icon" transform="translate(113, 83)">
                <path d="M 1 2.5 L 8 2.5"></path>
                <path d="M 3 2.5 L 3 1.3 L 6 1.3 L 6 2.5"></path>
                <path d="M 2 2.5 L 2.5 8.8 L 6.5 8.8 L 7 2.5"></path>
                <path d="M 3.8 4.4 L 3.8 7 M 5.2 4.4 L 5.2 7"></path>
            </g>
        </g>

        <!-- 标签页 3（副本）：右键复制后出现，双击后逐字删去旧名并逐字输入新名 -->
        <g class="svg-anim-tabs-t3">
            <rect class="svg-tab-active" x="32" y="105" width="96" height="24" rx="4"></rect>
            <rect class="svg-tab-editing svg-anim-tabs-t3-edit" x="32" y="105" width="96" height="24" rx="4"></rect>
            <rect class="svg-tab-dragging svg-anim-tabs-t3-drag" x="32" y="105" width="96" height="24" rx="4"></rect>
            <text class="svg-text-accent svg-anim-del-0" x="42" y="120.5">{{ deleteFrames[0] }}</text>
            <text class="svg-text-accent svg-anim-del-1" x="42" y="120.5">{{ deleteFrames[1] }}</text>
            <text class="svg-text-accent svg-anim-del-2" x="42" y="120.5">{{ deleteFrames[2] }}</text>
            <text class="svg-text-accent svg-anim-type-1" x="42" y="120.5">{{ typeFrames[0] }}</text>
            <text class="svg-text-accent svg-anim-type-2" x="42" y="120.5">{{ typeFrames[1] }}</text>
            <text class="svg-text-accent svg-anim-type-3" x="42" y="120.5">{{ typeFrames[2] }}</text>
            <text class="svg-text-accent svg-anim-type-4" x="42" y="120.5">{{ typeFrames[3] }}</text>
            <g class="svg-anim-caret-pos">
                <rect class="svg-caret svg-anim-caret-blink" x="42" y="111" width="1.5" height="12"></rect>
            </g>
            <g class="svg-trash-icon" transform="translate(113, 112)">
                <path d="M 1 2.5 L 8 2.5"></path>
                <path d="M 3 2.5 L 3 1.3 L 6 1.3 L 6 2.5"></path>
                <path d="M 2 2.5 L 2.5 8.8 L 6.5 8.8 L 7 2.5"></path>
                <path d="M 3.8 4.4 L 3.8 7 M 5.2 4.4 L 5.2 7"></path>
            </g>
        </g>

        <line class="svg-drop-line svg-anim-tabs-dropline" x1="32" y1="44.5" x2="128" y2="44.5"></line>

        <rect class="svg-header" x="136.5" y="10" width="299.5" height="29"></rect>
        <line class="svg-line" x1="136.5" y1="39" x2="436" y2="39"></line>
        <text class="svg-text-muted" x="150" y="28.5">{{ visualTxt.editorPane }}</text>

        <g class="svg-anim-save-pill">
            <rect class="svg-pill-success" x="364" y="16" width="60" height="18" rx="9"></rect>
            <text class="svg-text-success" x="394" y="28.5" text-anchor="middle">{{ visualTxt.autoSaved }}</text>
        </g>

        <rect class="svg-code-dim" x="152" y="54" width="126" height="8" rx="3"></rect>
        <rect class="svg-code-accent" x="166" y="70" width="174" height="8" rx="3"></rect>
        <rect class="svg-code-dim" x="166" y="86" width="142" height="8" rx="3"></rect>
        <rect class="svg-code-dim" x="152" y="102" width="98" height="8" rx="3"></rect>
        <rect class="svg-frame-stroke" x="24" y="10" width="412" height="136"></rect>

        <!-- 标签页 2 右键菜单 -->
        <g class="svg-anim-ctx-pop">
            <rect class="svg-popover" x="104" y="78" width="110" height="72" rx="6"></rect>
            <rect class="svg-popover-hover svg-anim-ctx-hover" x="109" y="104" width="100" height="21" rx="4"></rect>
            <g class="svg-menu-icon" transform="translate(114, 88.5)">
                <path d="M 1.2 6.8 L 1.6 4.8 L 5.4 1 L 7 2.6 L 3.2 6.4 Z"></path>
            </g>
            <text class="svg-text-main" x="127" y="96">{{ visualTxt.menuRename }}</text>
            <g class="svg-menu-icon-accent" transform="translate(114, 110.5)">
                <rect x="2.6" y="1" width="4.4" height="5.2" rx="0.8"></rect>
                <path d="M 1.2 2.8 L 1.2 7.2 L 5.2 7.2"></path>
            </g>
            <text class="svg-text-accent" x="127" y="118">{{ visualTxt.menuDuplicate }}</text>
            <g class="svg-trash-icon" transform="translate(113.5, 131.5)">
                <path d="M 1 2.2 L 7.5 2.2"></path>
                <path d="M 2.8 2.2 L 2.8 1.2 L 5.7 1.2 L 5.7 2.2"></path>
                <path d="M 1.9 2.2 L 2.3 7.8 L 6.2 7.8 L 6.6 2.2"></path>
                <path d="M 3.6 3.9 L 3.6 6.2 M 4.9 3.9 L 4.9 6.2"></path>
            </g>
            <text class="svg-text-danger" x="127" y="139.5">{{ visualTxt.menuDelete }}</text>
        </g>

        <!-- 点击波纹与动作提示气泡 -->
        <circle class="svg-ripple svg-anim-tabs-r-new" cx="82" cy="25" r="9"></circle>
        <circle class="svg-ripple-right svg-anim-tabs-r-rclick" cx="78" cy="88" r="10"></circle>
        <circle class="svg-ripple svg-anim-tabs-r-dup" cx="154" cy="114" r="9"></circle>
        <circle class="svg-ripple svg-anim-tabs-r-dbl1" cx="72" cy="117" r="9"></circle>
        <circle class="svg-ripple svg-anim-tabs-r-dbl2" cx="72" cy="117" r="12"></circle>

        <g class="svg-anim-tabs-pill-rclick">
            <rect class="svg-action-pill" x="88" y="65" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="107" y="76" text-anchor="middle">{{ visualTxt.rightClickHint }}</text>
        </g>
        <g class="svg-anim-tabs-pill-dbl">
            <rect class="svg-action-pill" x="86" y="92" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="105" y="103" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
        </g>
        <g class="svg-anim-tabs-pill-drag">
            <rect class="svg-action-pill" x="86" y="76" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="105" y="87" text-anchor="middle">{{ visualTxt.dragHint }}</text>
        </g>

        <!-- 鼠标指针 -->
        <g class="svg-cursor svg-anim-tabs-cursor">
            <g class="svg-cursor-body svg-anim-tabs-press">
                <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
            </g>
        </g>
    </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import type { TipVisualTxt } from '../../../utils/i18n/tips';

const props = defineProps<{
    visualTxt: TipVisualTxt;
    locale: 'zh' | 'en';
}>();

const deleteFrames = computed((): readonly [string, string, string] => {
    const chars = Array.from(props.visualTxt.duplicateTab);
    if (chars.length <= 3) {
        return [props.visualTxt.duplicateTab, chars.slice(0, 2).join(''), chars[0] ?? ''];
    }
    return [
        props.visualTxt.duplicateTab,
        chars.slice(0, Math.ceil((chars.length * 2) / 3)).join('').trimEnd(),
        chars[0] ?? '',
    ];
});

const typeFrames = computed((): readonly [string, string, string, string] => {
    const chars = Array.from(props.visualTxt.renamedTab);
    const total = chars.length;
    return [
        chars.slice(0, Math.max(1, Math.round(total * 0.25))).join(''),
        chars.slice(0, Math.max(2, Math.round(total * 0.5))).join(''),
        chars.slice(0, Math.max(3, Math.round(total * 0.75))).join(''),
        props.visualTxt.renamedTab,
    ];
});
</script>

<style scoped src="./tipIllustrationBase.css"></style>
<style scoped>
@layer dialogs {
    .tip-svg {
        --tip-caret-del0: 30px;
        --tip-caret-del1: 20px;
        --tip-caret-del2: 7px;
        --tip-caret-type1: 11px;
        --tip-caret-type2: 21px;
        --tip-caret-type3: 31px;
        --tip-caret-type4: 41px;
    }

    .tip-svg[data-tip-locale='en'] {
        --tip-caret-del0: 34px;
        --tip-caret-del1: 23px;
        --tip-caret-del2: 7px;
        --tip-caret-type1: 11px;
        --tip-caret-type2: 26px;
        --tip-caret-type3: 35px;
        --tip-caret-type4: 46px;
    }

    /* 动画 1：侧边栏标签页全流程（新建 2 → 右键复制 → 双击副本逐字删旧输新 → 按住拖动排序） */
    .svg-anim-tabs-cursor {
        animation: tip-tabs-cursor 15s cubic-bezier(0.25, 0.1, 0.25, 1) infinite;
    }

    .svg-anim-tabs-press {
        animation: tip-tabs-press 15s ease-in-out infinite;
    }

    .svg-anim-tabs-newbtn {
        animation: tip-tabs-newbtn 15s ease-in-out infinite;
    }

    .svg-anim-tabs-t1 {
        animation: tip-tabs-t1 15s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }

    .svg-anim-tabs-t1-active {
        animation: tip-tabs-t1-active 15s ease-in-out infinite;
    }

    .svg-anim-tabs-t1-trash {
        animation: tip-tabs-t1-trash 15s ease-in-out infinite;
    }

    .svg-anim-tabs-t2 {
        animation: tip-tabs-t2 15s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }

    .svg-anim-tabs-t2-active {
        animation: tip-tabs-t2-active 15s ease-in-out infinite;
    }

    .svg-anim-tabs-t3 {
        animation: tip-tabs-t3 15s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }

    .svg-anim-tabs-t3-edit {
        animation: tip-tabs-t3-edit 15s ease-in-out infinite;
    }

    .svg-anim-tabs-t3-drag {
        animation: tip-tabs-t3-drag 15s ease-in-out infinite;
    }

    .svg-anim-tabs-dropline {
        animation: tip-tabs-dropline 15s ease-in-out infinite;
    }

    .svg-anim-del-0 {
        animation: tip-del-0 15s steps(1, end) infinite;
    }

    .svg-anim-del-1 {
        animation: tip-del-1 15s steps(1, end) infinite;
    }

    .svg-anim-del-2 {
        animation: tip-del-2 15s steps(1, end) infinite;
    }

    .svg-anim-type-1 {
        animation: tip-type-1 15s steps(1, end) infinite;
    }

    .svg-anim-type-2 {
        animation: tip-type-2 15s steps(1, end) infinite;
    }

    .svg-anim-type-3 {
        animation: tip-type-3 15s steps(1, end) infinite;
    }

    .svg-anim-type-4 {
        animation: tip-type-4 15s steps(1, end) infinite;
    }

    .svg-anim-caret-pos {
        animation: tip-caret-pos 15s steps(1, end) infinite;
    }

    .svg-anim-caret-blink {
        animation: tip-caret-blink 15s steps(1, end) infinite;
    }

    .svg-anim-ctx-pop {
        transform-origin: 104px 86px;
        animation: tip-ctx-pop 15s ease-in-out infinite;
    }

    .svg-anim-ctx-hover {
        animation: tip-ctx-hover 15s ease-in-out infinite;
    }

    .svg-anim-save-pill {
        animation: tip-save-pill 15s ease-in-out infinite;
    }

    .svg-anim-tabs-r-new {
        transform-origin: 82px 25px;
        animation: tip-tabs-r-new 15s ease-out infinite;
    }

    .svg-anim-tabs-r-rclick {
        transform-origin: 78px 88px;
        animation: tip-tabs-r-rclick 15s ease-out infinite;
    }

    .svg-anim-tabs-r-dup {
        transform-origin: 154px 114px;
        animation: tip-tabs-r-dup 15s ease-out infinite;
    }

    .svg-anim-tabs-r-dbl1 {
        transform-origin: 72px 117px;
        animation: tip-tabs-r-dbl1 15s ease-out infinite;
    }

    .svg-anim-tabs-r-dbl2 {
        transform-origin: 72px 117px;
        animation: tip-tabs-r-dbl2 15s ease-out infinite;
    }

    .svg-anim-tabs-pill-rclick {
        animation: tip-tabs-pill-rclick 15s ease-out infinite;
    }

    .svg-anim-tabs-pill-dbl {
        animation: tip-tabs-pill-dbl 15s ease-out infinite;
    }

    .svg-anim-tabs-pill-drag {
        animation: tip-tabs-pill-drag 15s ease-out infinite;
    }

    /* Keyframes：场景 1 */
    @keyframes tip-tabs-cursor {
        0% {
            opacity: 0;
            transform: translate(168px, 46px);
        }

        2.5% {
            opacity: 1;
            transform: translate(154px, 42px);
        }

        6.5%, 10.5% {
            opacity: 1;
            transform: translate(82px, 25px);
        }

        17%, 22% {
            opacity: 1;
            transform: translate(78px, 88px);
        }

        27%, 32% {
            opacity: 1;
            transform: translate(154px, 114px);
        }

        38%, 44% {
            opacity: 1;
            transform: translate(72px, 117px);
        }

        47.5%, 67.5% {
            opacity: 1;
            transform: translate(116px, 134px);
        }

        72%, 75.5% {
            opacity: 1;
            transform: translate(78px, 117px);
        }

        84.5%, 87.5% {
            opacity: 1;
            transform: translate(78px, 59px);
        }

        91%, 95% {
            opacity: 1;
            transform: translate(118px, 72px);
        }

        98%, 100% {
            opacity: 0;
            transform: translate(118px, 72px);
        }
    }

    @keyframes tip-tabs-press {
        0%, 7.5%, 10%, 18.5%, 21%, 28%, 30.5%, 39.2%, 40.9%, 41.5%, 43.3%, 73%, 87%, 100% {
            transform: scale(1) translate(0, 0);
        }

        8.5% {
            transform: scale(0.82) translate(0.5px, 1px);
        }

        19.5% {
            transform: scale(0.82) translate(0.5px, 1px);
        }

        29% {
            transform: scale(0.82) translate(0.5px, 1px);
        }

        40% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        42.3% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        74.5%, 85.5% {
            transform: scale(0.84) translate(0.5px, 1px);
        }
    }

    @keyframes tip-tabs-newbtn {
        0%, 7.2%, 10.5%, 100% {
            stroke: var(--json-tool-border);
            fill: var(--json-tool-surface);
        }

        7.8%, 9.5% {
            stroke: var(--theme-accent, var(--el-color-primary));
            fill: var(--json-tool-accent-soft-bg);
        }
    }

    @keyframes tip-tabs-t1 {
        0%, 80.5% {
            transform: translateY(0);
        }

        84.5%, 95.5% {
            transform: translateY(29px);
        }

        98.5%, 100% {
            transform: translateY(0);
        }
    }

    @keyframes tip-tabs-t1-active {
        0%, 10% {
            opacity: 1;
        }

        11.5%, 96% {
            opacity: 0;
        }

        99%, 100% {
            opacity: 1;
        }
    }

    @keyframes tip-tabs-t1-trash {
        0%, 10% {
            stroke: var(--json-tool-text-muted);
            opacity: 0.34;
        }

        13.5%, 96% {
            stroke: var(--theme-danger, var(--el-color-danger));
            opacity: 0.78;
        }

        98.5%, 100% {
            stroke: var(--json-tool-text-muted);
            opacity: 0.34;
        }
    }

    @keyframes tip-tabs-t2 {
        0%, 10% {
            opacity: 0;
            transform: translateY(-6px);
        }

        13.5%, 76.5% {
            opacity: 1;
            transform: translateY(0);
        }

        80.5%, 95.5% {
            opacity: 1;
            transform: translateY(29px);
        }

        98.5%, 100% {
            opacity: 0;
            transform: translateY(-4px);
        }
    }

    @keyframes tip-tabs-t2-active {
        0%, 10%, 32%, 100% {
            opacity: 0;
        }

        11%, 31.5% {
            opacity: 1;
        }
    }

    @keyframes tip-tabs-t3 {
        0%, 31% {
            opacity: 0;
            transform: translate(0, -6px);
        }

        34.5%, 73.5% {
            opacity: 1;
            transform: translate(0, 0);
        }

        75.5% {
            opacity: 1;
            transform: translate(2px, -2px);
        }

        84.5% {
            opacity: 1;
            transform: translate(2px, -58px);
        }

        87%, 95.5% {
            opacity: 1;
            transform: translate(0, -58px);
        }

        98.5%, 100% {
            opacity: 0;
            transform: translate(0, -58px);
        }
    }

    @keyframes tip-tabs-t3-edit {
        0%, 43.5%, 69%, 100% {
            opacity: 0;
        }

        44%, 68.5% {
            opacity: 1;
        }
    }

    @keyframes tip-tabs-t3-drag {
        0%, 73.5%, 87%, 100% {
            opacity: 0;
        }

        75%, 85.5% {
            opacity: 1;
        }
    }

    @keyframes tip-tabs-dropline {
        0%, 80%, 87%, 100% {
            opacity: 0;
        }

        82%, 85.5% {
            opacity: 1;
        }
    }

    @keyframes tip-del-0 {
        0% {
            opacity: 0;
        }

        31% {
            opacity: 1;
        }

        47%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-del-1 {
        0% {
            opacity: 0;
        }

        47% {
            opacity: 1;
        }

        49.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-del-2 {
        0% {
            opacity: 0;
        }

        49.5% {
            opacity: 1;
        }

        52%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-type-1 {
        0% {
            opacity: 0;
        }

        54.5% {
            opacity: 1;
        }

        57.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-type-2 {
        0% {
            opacity: 0;
        }

        57.5% {
            opacity: 1;
        }

        60.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-type-3 {
        0% {
            opacity: 0;
        }

        60.5% {
            opacity: 1;
        }

        63.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-type-4 {
        0% {
            opacity: 0;
        }

        63.5% {
            opacity: 1;
        }

        98.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-caret-pos {
        0%, 44% {
            transform: translateX(var(--tip-caret-del0));
        }

        47% {
            transform: translateX(var(--tip-caret-del1));
        }

        49.5% {
            transform: translateX(var(--tip-caret-del2));
        }

        52% {
            transform: translateX(0);
        }

        54.5% {
            transform: translateX(var(--tip-caret-type1));
        }

        57.5% {
            transform: translateX(var(--tip-caret-type2));
        }

        60.5% {
            transform: translateX(var(--tip-caret-type3));
        }

        63.5%, 100% {
            transform: translateX(var(--tip-caret-type4));
        }
    }

    @keyframes tip-caret-blink {
        0% {
            opacity: 0;
        }

        44% {
            opacity: 1;
        }

        53% {
            opacity: 0;
        }

        53.8% {
            opacity: 1;
        }

        65.5% {
            opacity: 0;
        }

        67% {
            opacity: 1;
        }

        68.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-ctx-pop {
        0%, 20.5% {
            opacity: 0;
            transform: scale(0.92);
        }

        22%, 31.5% {
            opacity: 1;
            transform: scale(1);
        }

        33.5%, 100% {
            opacity: 0;
            transform: scale(0.95);
        }
    }

    @keyframes tip-ctx-hover {
        0%, 25.5%, 32.5%, 100% {
            opacity: 0;
        }

        26%, 31.5% {
            opacity: 1;
        }
    }

    @keyframes tip-save-pill {
        0%, 68% {
            opacity: 0.55;
        }

        69.5%, 96% {
            opacity: 1;
        }

        100% {
            opacity: 0.55;
        }
    }

    @keyframes tip-tabs-r-new {
        0%, 8% {
            opacity: 0;
            transform: scale(0.35);
        }

        9.5% {
            opacity: 0.9;
            transform: scale(1);
        }

        13%, 100% {
            opacity: 0;
            transform: scale(1.65);
        }
    }

    @keyframes tip-tabs-r-rclick {
        0%, 19% {
            opacity: 0;
            transform: scale(0.35);
        }

        20.5% {
            opacity: 0.9;
            transform: scale(1);
        }

        24%, 100% {
            opacity: 0;
            transform: scale(1.65);
        }
    }

    @keyframes tip-tabs-r-dup {
        0%, 28.5% {
            opacity: 0;
            transform: scale(0.35);
        }

        30% {
            opacity: 0.9;
            transform: scale(1);
        }

        33.5%, 100% {
            opacity: 0;
            transform: scale(1.65);
        }
    }

    @keyframes tip-tabs-r-dbl1 {
        0%, 39.5% {
            opacity: 0;
            transform: scale(0.35);
        }

        41% {
            opacity: 0.92;
            transform: scale(1);
        }

        45%, 100% {
            opacity: 0;
            transform: scale(1.6);
        }
    }

    @keyframes tip-tabs-r-dbl2 {
        0%, 41.8% {
            opacity: 0;
            transform: scale(0.45);
        }

        43.3% {
            opacity: 0.92;
            transform: scale(1.1);
        }

        47.5%, 100% {
            opacity: 0;
            transform: scale(1.75);
        }
    }

    @keyframes tip-tabs-pill-rclick {
        0%, 18.5% {
            opacity: 0;
            transform: translateY(3px);
        }

        20%, 25% {
            opacity: 1;
            transform: translateY(0);
        }

        27.5%, 100% {
            opacity: 0;
            transform: translateY(-2px);
        }
    }

    @keyframes tip-tabs-pill-dbl {
        0%, 39% {
            opacity: 0;
            transform: translateY(3px);
        }

        40.5%, 46.5% {
            opacity: 1;
            transform: translateY(0);
        }

        49%, 100% {
            opacity: 0;
            transform: translateY(-2px);
        }
    }

    @keyframes tip-tabs-pill-drag {
        0%, 73.5% {
            opacity: 0;
            transform: translateY(10px);
        }

        75.5% {
            opacity: 1;
            transform: translateY(8px);
        }

        84.5% {
            opacity: 1;
            transform: translateY(-20px);
        }

        87.5%, 100% {
            opacity: 0;
            transform: translateY(-24px);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .svg-anim-tabs-cursor,
        .svg-anim-tabs-press,
        .svg-anim-tabs-newbtn,
        .svg-anim-tabs-t1,
        .svg-anim-tabs-t1-active,
        .svg-anim-tabs-t1-trash,
        .svg-anim-tabs-t2,
        .svg-anim-tabs-t2-active,
        .svg-anim-tabs-t3,
        .svg-anim-tabs-t3-edit,
        .svg-anim-tabs-t3-drag,
        .svg-anim-tabs-dropline,
        .svg-anim-del-0,
        .svg-anim-del-1,
        .svg-anim-del-2,
        .svg-anim-type-1,
        .svg-anim-type-2,
        .svg-anim-type-3,
        .svg-anim-type-4,
        .svg-anim-caret-pos,
        .svg-anim-caret-blink,
        .svg-anim-ctx-pop,
        .svg-anim-ctx-hover,
        .svg-anim-save-pill,
        .svg-anim-tabs-r-new,
        .svg-anim-tabs-r-rclick,
        .svg-anim-tabs-r-dup,
        .svg-anim-tabs-r-dbl1,
        .svg-anim-tabs-r-dbl2,
        .svg-anim-tabs-pill-rclick,
        .svg-anim-tabs-pill-dbl,
        .svg-anim-tabs-pill-drag {
            animation: none;
        }

        .svg-cursor,
        .svg-ripple,
        .svg-ripple-right,
        .svg-anim-tabs-pill-rclick,
        .svg-anim-tabs-pill-dbl,
        .svg-anim-tabs-pill-drag,
        .svg-anim-tabs-t3-drag,
        .svg-anim-tabs-dropline,
        .svg-anim-ctx-pop,
        .svg-anim-caret-blink,
        .svg-anim-del-0,
        .svg-anim-del-1,
        .svg-anim-del-2,
        .svg-anim-type-1,
        .svg-anim-type-2,
        .svg-anim-type-3,
        .svg-anim-tabs-t1-active,
        .svg-anim-tabs-t1-trash,
        .svg-anim-tabs-t2-active,
        .svg-anim-tabs-t3-edit {
            opacity: 0;
        }

        .svg-anim-tabs-t2,
        .svg-anim-tabs-t3,
        .svg-anim-type-4,
        .svg-anim-save-pill {
            opacity: 1;
        }
    }
}
</style>
