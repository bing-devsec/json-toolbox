<template>
    <svg class="tip-svg" viewBox="0 0 460 156" fill="none">
        <rect class="svg-frame-pane" x="24" y="10" width="412" height="136"></rect>
        <!-- 左侧编辑区微缩参考：衬托右侧预览区域 -->
        <rect class="svg-sidebar" x="24" y="10" width="64" height="136"></rect>
        <rect class="svg-header" x="24" y="10" width="64" height="25"></rect>
        <line class="svg-line" x1="24" y1="35" x2="88" y2="35"></line>
        <text class="svg-text-micro" x="56.5" y="26.5" text-anchor="middle">{{ visualTxt.editorPane }}</text>
        <rect class="svg-code-dim" x="33" y="48" width="38" height="6" rx="2.5"></rect>
        <rect class="svg-code-dim" x="37" y="62" width="42" height="6" rx="2.5"></rect>
        <rect class="svg-code-dim" x="37" y="76" width="32" height="6" rx="2.5"></rect>
        <rect class="svg-code-dim" x="33" y="90" width="24" height="6" rx="2.5"></rect>

        <!-- 中间分隔条 -->
        <rect class="svg-divider-col" x="88" y="10" width="6" height="136"></rect>
        <line class="svg-line" x1="88" y1="10" x2="88" y2="146"></line>
        <line class="svg-line" x1="94" y1="10" x2="94" y2="146"></line>

        <!-- 右侧预览区：标题栏、行号栏、实际 JSON 结构 -->
        <rect class="svg-header" x="94" y="10" width="342" height="25"></rect>
        <line class="svg-line" x1="94" y1="35" x2="436" y2="35"></line>
        <circle class="svg-btn-primary" cx="104" cy="23" r="3"></circle>
        <text class="svg-text-accent" x="112" y="26.5">{{ visualTxt.previewPane }}</text>
        <rect class="svg-btn-soft" x="376" y="17" width="14" height="12" rx="3"></rect>
        <rect class="svg-btn-soft" x="394" y="17" width="14" height="12" rx="3"></rect>
        <rect class="svg-btn-soft" x="412" y="17" width="14" height="12" rx="3"></rect>

        <rect class="svg-gutter" x="94" y="35" width="30" height="111"></rect>
        <line class="svg-line" x1="124" y1="35" x2="124" y2="146"></line>

        <text class="svg-lineno" x="109" y="54" text-anchor="middle">40</text>
        <text class="svg-lineno" x="109" y="73" text-anchor="middle">41</text>
        <text class="svg-lineno" x="109" y="92" text-anchor="middle">42</text>
        <text class="svg-lineno svg-anim-line42-num" x="109" y="92" text-anchor="middle">42</text>
        <text class="svg-lineno" x="109" y="111" text-anchor="middle">43</text>
        <text class="svg-lineno" x="109" y="130" text-anchor="middle">44</text>

        <rect class="svg-row-highlight svg-anim-line42-bg" x="124.5" y="81.5" width="311.5" height="16"></rect>
        <rect class="svg-caret svg-anim-line42-caret" x="141" y="83.5" width="1.5" height="12"></rect>

        <rect class="svg-code-match svg-anim-match-a" x="185" y="63.5" width="18.5" height="13" rx="2"></rect>
        <rect class="svg-code-match-active svg-anim-match-a-active" x="185" y="63.5" width="18.5" height="13" rx="2"></rect>
        <rect class="svg-code-match svg-anim-match-b" x="191" y="101.5" width="18.5" height="13" rx="2"></rect>
        <rect class="svg-code-match-active svg-anim-match-b-active" x="191" y="101.5" width="18.5" height="13" rx="2"></rect>
        <rect class="svg-selection svg-anim-dbl-select" x="184" y="101.5" width="56" height="13" rx="2.5"></rect>

        <text class="svg-code-mono" x="134" y="54">{</text>
        <text class="svg-code-mono" x="144" y="73">"id":</text>
        <text class="svg-code-mono-str" x="180" y="73">"ord_8821",</text>
        <text class="svg-code-mono" x="144" y="92">"status":</text>
        <text class="svg-code-mono-str" x="204" y="92">"paid",</text>
        <text class="svg-code-mono" x="144" y="111">"tag":</text>
        <text class="svg-code-mono-str" x="186" y="111">"ord_vip"</text>
        <text class="svg-code-mono" x="134" y="130">}</text>
        <rect class="svg-frame-stroke" x="24" y="10" width="412" height="136"></rect>

        <!-- 过程 1：全文本搜索输入框逐字键入 ord 并命中 1/2 → 2/2 -->
        <g class="svg-anim-find-bar">
            <rect class="svg-popover" x="270" y="39" width="158" height="24" rx="5"></rect>
            <rect class="svg-kbd" x="276" y="43" width="90" height="16" rx="3"></rect>
            <text class="svg-code-mono-main svg-anim-find-t1" x="282" y="54">o</text>
            <text class="svg-code-mono-main svg-anim-find-t2" x="282" y="54">or</text>
            <text class="svg-code-mono-main svg-anim-find-t3" x="282" y="54">ord</text>
            <g class="svg-anim-find-caret-pos">
                <rect class="svg-caret svg-anim-find-caret-blink" x="282" y="45.5" width="1.3" height="11"></rect>
            </g>
            <text class="svg-text-accent svg-anim-find-c1" x="398" y="54.5" text-anchor="middle">{{ visualTxt.findMatchFirst }}</text>
            <text class="svg-text-accent svg-anim-find-c2" x="398" y="54.5" text-anchor="middle">{{ visualTxt.findMatch }}</text>
        </g>

        <!-- 过程 2：Ctrl+G 行号跳转框逐字输入 :42 并高亮 42 行 -->
        <g class="svg-anim-goto-bar">
            <rect class="svg-popover" x="206" y="39" width="140" height="24" rx="5"></rect>
            <rect class="svg-kbd" x="212" y="43" width="128" height="16" rx="3"></rect>
            <text class="svg-code-mono-main svg-anim-goto-t0" x="220" y="54">:</text>
            <text class="svg-code-mono-main svg-anim-goto-t1" x="220" y="54">:4</text>
            <text class="svg-code-mono-accent svg-anim-goto-t2" x="220" y="54">:42</text>
            <g class="svg-anim-goto-caret-pos">
                <rect class="svg-caret svg-anim-goto-caret-blink" x="220" y="45.5" width="1.3" height="11"></rect>
            </g>
        </g>

        <!-- 系统感知按键胶囊（macOS 显示 ⌘+F，Windows 显示 Ctrl+F） -->
        <g class="svg-anim-sc-key-find">
            <rect class="svg-kbd-key" x="358" y="116" width="66" height="22" rx="5"></rect>
            <text class="svg-text-accent" x="391" y="130.5" text-anchor="middle">{{ visualTxt.findShortcut }}</text>
        </g>
        <g class="svg-anim-sc-key-goto">
            <rect class="svg-kbd-key" x="358" y="116" width="66" height="22" rx="5"></rect>
            <text class="svg-text-accent" x="391" y="130.5" text-anchor="middle">{{ visualTxt.gotoShortcut }}</text>
        </g>

        <!-- 过程 3：预览区双击字符串自动复制反馈 -->
        <g class="svg-anim-copied-badge">
            <rect class="svg-pill-success" x="182" y="79" width="68" height="19" rx="9"></rect>
            <text class="svg-text-success" x="216" y="91.5" text-anchor="middle">{{ visualTxt.copiedBadge }}</text>
        </g>

        <circle class="svg-ripple svg-anim-copy-ring1" cx="212" cy="108" r="9"></circle>
        <circle class="svg-ripple svg-anim-copy-ring2" cx="212" cy="108" r="12"></circle>
        <g class="svg-anim-sc-pill-dbl">
            <rect class="svg-action-pill" x="248" y="99" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="267" y="110" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
        </g>

        <!-- 鼠标指针（双击预览区字符串自动复制） -->
        <g class="svg-cursor svg-anim-sc-cursor">
            <g class="svg-cursor-body svg-anim-sc-press">
                <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
            </g>
        </g>
    </svg>
</template>

<script setup lang="ts">
import type { TipVisualTxt } from '../../../utils/i18n/tips';

defineProps<{
    visualTxt: TipVisualTxt;
}>();
</script>

<style scoped src="./tipIllustrationBase.css"></style>
<style scoped>
@layer dialogs {
    /* 动画 2：快捷键（搜索键入匹配 → Ctrl+G 跳行定位 → 预览区双击字符串复制） */
    .svg-anim-sc-key-find {
        transform-origin: 391px 127px;
        animation: tip-sc-key-find 14s ease-in-out infinite;
    }

    .svg-anim-sc-key-goto {
        transform-origin: 391px 127px;
        animation: tip-sc-key-goto 14s ease-in-out infinite;
    }

    .svg-anim-find-bar {
        animation: tip-find-bar 14s ease-in-out infinite;
    }

    .svg-anim-find-t1 {
        animation: tip-find-t1 14s steps(1, end) infinite;
    }

    .svg-anim-find-t2 {
        animation: tip-find-t2 14s steps(1, end) infinite;
    }

    .svg-anim-find-t3 {
        animation: tip-find-t3 14s steps(1, end) infinite;
    }

    .svg-anim-find-caret-pos {
        animation: tip-find-caret-pos 14s steps(1, end) infinite;
    }

    .svg-anim-find-caret-blink {
        animation: tip-find-caret-blink 14s steps(1, end) infinite;
    }

    .svg-anim-find-c1 {
        animation: tip-find-c1 14s steps(1, end) infinite;
    }

    .svg-anim-find-c2 {
        animation: tip-find-c2 14s steps(1, end) infinite;
    }

    .svg-anim-match-a {
        animation: tip-match-a 14s ease-in-out infinite;
    }

    .svg-anim-match-b {
        animation: tip-match-b 14s ease-in-out infinite;
    }

    .svg-anim-match-a-active {
        animation: tip-match-a-active 14s ease-in-out infinite;
    }

    .svg-anim-match-b-active {
        animation: tip-match-b-active 14s ease-in-out infinite;
    }

    .svg-anim-goto-bar {
        animation: tip-goto-bar 14s ease-in-out infinite;
    }

    .svg-anim-goto-t0 {
        animation: tip-goto-t0 14s steps(1, end) infinite;
    }

    .svg-anim-goto-t1 {
        animation: tip-goto-t1 14s steps(1, end) infinite;
    }

    .svg-anim-goto-t2 {
        animation: tip-goto-t2 14s steps(1, end) infinite;
    }

    .svg-anim-goto-caret-pos {
        animation: tip-goto-caret-pos 14s steps(1, end) infinite;
    }

    .svg-anim-goto-caret-blink {
        animation: tip-goto-caret-blink 14s steps(1, end) infinite;
    }

    .svg-anim-line42-bg {
        animation: tip-line42-bg 14s ease-in-out infinite;
    }

    .svg-anim-line42-num {
        animation: tip-line42-num 14s ease-in-out infinite;
    }

    .svg-anim-line42-caret {
        animation: tip-line42-caret 14s steps(1, end) infinite;
    }

    .svg-anim-copy-ring1 {
        transform-origin: 212px 108px;
        animation: tip-copy-ring1 14s ease-out infinite;
    }

    .svg-anim-copy-ring2 {
        transform-origin: 212px 108px;
        animation: tip-copy-ring2 14s ease-out infinite;
    }

    .svg-anim-dbl-select {
        animation: tip-dbl-select 14s ease-in-out infinite;
    }

    .svg-anim-copied-badge {
        animation: tip-copied-badge 14s ease-in-out infinite;
    }

    .svg-anim-sc-cursor {
        animation: tip-sc-cursor 14s cubic-bezier(0.25, 0.1, 0.25, 1) infinite;
    }

    .svg-anim-sc-press {
        animation: tip-sc-press 14s ease-in-out infinite;
    }

    .svg-anim-sc-pill-dbl {
        animation: tip-sc-pill-dbl 14s ease-out infinite;
    }

    /* Keyframes：场景 2 */
    @keyframes tip-sc-key-find {
        0% {
            opacity: 0;
            transform: scale(0.92);
        }

        2% {
            opacity: 1;
            transform: scale(1);
        }

        3.5% {
            opacity: 1;
            transform: scale(0.92);
        }

        5.5%, 8% {
            opacity: 1;
            transform: scale(1);
        }

        11%, 100% {
            opacity: 0;
            transform: scale(0.96);
        }
    }

    @keyframes tip-sc-key-goto {
        0%, 36% {
            opacity: 0;
            transform: scale(0.92);
        }

        38% {
            opacity: 1;
            transform: scale(1);
        }

        39.5% {
            opacity: 1;
            transform: scale(0.92);
        }

        41.5%, 44% {
            opacity: 1;
            transform: scale(1);
        }

        47%, 100% {
            opacity: 0;
            transform: scale(0.96);
        }
    }

    @keyframes tip-find-bar {
        0%, 4.5% {
            opacity: 0;
            transform: translateY(-4px);
        }

        7.5%, 33.5% {
            opacity: 1;
            transform: translateY(0);
        }

        36.5%, 100% {
            opacity: 0;
            transform: translateY(-4px);
        }
    }

    @keyframes tip-find-t1 {
        0% {
            opacity: 0;
        }

        9% {
            opacity: 1;
        }

        13%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-find-t2 {
        0% {
            opacity: 0;
        }

        13% {
            opacity: 1;
        }

        17%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-find-t3 {
        0% {
            opacity: 0;
        }

        17% {
            opacity: 1;
        }

        35%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-find-caret-pos {
        0% {
            transform: translateX(0);
        }

        9% {
            transform: translateX(6px);
        }

        13% {
            transform: translateX(12px);
        }

        17%, 100% {
            transform: translateX(18px);
        }
    }

    @keyframes tip-find-caret-blink {
        0% {
            opacity: 0;
        }

        7% {
            opacity: 1;
        }

        20% {
            opacity: 0;
        }

        22% {
            opacity: 1;
        }

        28% {
            opacity: 0;
        }

        30% {
            opacity: 1;
        }

        34%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-find-c1 {
        0% {
            opacity: 0;
        }

        17% {
            opacity: 1;
        }

        23%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-find-c2 {
        0% {
            opacity: 0;
        }

        23% {
            opacity: 1;
        }

        35%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-match-a {
        0%, 16%, 35.5%, 100% {
            opacity: 0;
        }

        17%, 34% {
            opacity: 0.34;
        }
    }

    @keyframes tip-match-b {
        0%, 16%, 35.5%, 100% {
            opacity: 0;
        }

        17%, 34% {
            opacity: 0.34;
        }
    }

    @keyframes tip-match-a-active {
        0%, 16.5%, 23%, 100% {
            opacity: 0;
        }

        17.5%, 22.5% {
            opacity: 0.62;
        }
    }

    @keyframes tip-match-b-active {
        0%, 22.5%, 35%, 100% {
            opacity: 0;
        }

        23.5%, 33.5% {
            opacity: 0.62;
        }
    }

    @keyframes tip-goto-bar {
        0%, 40.5% {
            opacity: 0;
            transform: translateY(-4px);
        }

        43%, 63.5% {
            opacity: 1;
            transform: translateY(0);
        }

        66%, 100% {
            opacity: 0;
            transform: translateY(-4px);
        }
    }

    @keyframes tip-goto-t0 {
        0% {
            opacity: 0;
        }

        43% {
            opacity: 1;
        }

        48%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-goto-t1 {
        0% {
            opacity: 0;
        }

        48% {
            opacity: 1;
        }

        52%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-goto-t2 {
        0% {
            opacity: 0;
        }

        52% {
            opacity: 1;
        }

        65%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-goto-caret-pos {
        0% {
            transform: translateX(6px);
        }

        48% {
            transform: translateX(12px);
        }

        52%, 100% {
            transform: translateX(18px);
        }
    }

    @keyframes tip-goto-caret-blink {
        0% {
            opacity: 0;
        }

        43% {
            opacity: 1;
        }

        56% {
            opacity: 0;
        }

        58% {
            opacity: 1;
        }

        64%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-line42-bg {
        0%, 54%, 66%, 100% {
            opacity: 0;
        }

        55.5%, 64.5% {
            opacity: 0.68;
        }
    }

    @keyframes tip-line42-num {
        0%, 54%, 66%, 100% {
            opacity: 0;
        }

        55.5%, 64.5% {
            opacity: 1;
        }
    }

    @keyframes tip-line42-caret {
        0% {
            opacity: 0;
        }

        55.5% {
            opacity: 1;
        }

        59% {
            opacity: 0;
        }

        61% {
            opacity: 1;
        }

        64.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-sc-cursor {
        0%, 66.5% {
            opacity: 0;
            transform: translate(264px, 126px);
        }

        69% {
            opacity: 1;
            transform: translate(248px, 120px);
        }

        72.5%, 79.5% {
            opacity: 1;
            transform: translate(212px, 108px);
        }

        83%, 94% {
            opacity: 1;
            transform: translate(254px, 124px);
        }

        97%, 100% {
            opacity: 0;
            transform: translate(254px, 124px);
        }
    }

    @keyframes tip-sc-press {
        0%, 73.2%, 75.7%, 76.1%, 78.6%, 100% {
            transform: scale(1) translate(0, 0);
        }

        74.4% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        77.3% {
            transform: scale(0.8) translate(0.5px, 1px);
        }
    }

    @keyframes tip-copy-ring1 {
        0%, 73.8% {
            opacity: 0;
            transform: scale(0.35);
        }

        75.5% {
            opacity: 0.92;
            transform: scale(1);
        }

        80%, 100% {
            opacity: 0;
            transform: scale(1.6);
        }
    }

    @keyframes tip-copy-ring2 {
        0%, 76.5% {
            opacity: 0;
            transform: scale(0.45);
        }

        78.2% {
            opacity: 0.92;
            transform: scale(1.1);
        }

        83%, 100% {
            opacity: 0;
            transform: scale(1.75);
        }
    }

    @keyframes tip-sc-pill-dbl {
        0%, 73.5% {
            opacity: 0;
            transform: translateY(3px);
        }

        75%, 80.5% {
            opacity: 1;
            transform: translateY(0);
        }

        82.5%, 100% {
            opacity: 0;
            transform: translateY(-2px);
        }
    }

    @keyframes tip-dbl-select {
        0%, 77%, 95.5%, 100% {
            opacity: 0;
        }

        78.2%, 94% {
            opacity: 1;
        }
    }

    @keyframes tip-copied-badge {
        0%, 79%, 95.5%, 100% {
            opacity: 0;
            transform: translateY(4px);
        }

        81%, 94% {
            opacity: 1;
            transform: translateY(0);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .svg-anim-sc-key-find,
        .svg-anim-sc-key-goto,
        .svg-anim-find-bar,
        .svg-anim-find-t1,
        .svg-anim-find-t2,
        .svg-anim-find-t3,
        .svg-anim-find-caret-pos,
        .svg-anim-find-caret-blink,
        .svg-anim-find-c1,
        .svg-anim-find-c2,
        .svg-anim-match-a,
        .svg-anim-match-b,
        .svg-anim-match-a-active,
        .svg-anim-match-b-active,
        .svg-anim-goto-bar,
        .svg-anim-goto-t0,
        .svg-anim-goto-t1,
        .svg-anim-goto-t2,
        .svg-anim-goto-caret-pos,
        .svg-anim-goto-caret-blink,
        .svg-anim-line42-bg,
        .svg-anim-line42-num,
        .svg-anim-line42-caret,
        .svg-anim-copy-ring1,
        .svg-anim-copy-ring2,
        .svg-anim-dbl-select,
        .svg-anim-copied-badge,
        .svg-anim-sc-cursor,
        .svg-anim-sc-press,
        .svg-anim-sc-pill-dbl {
            animation: none;
        }

        .svg-cursor,
        .svg-ripple,
        .svg-anim-sc-pill-dbl,
        .svg-anim-sc-key-find,
        .svg-anim-sc-key-goto,
        .svg-anim-find-t1,
        .svg-anim-find-t2,
        .svg-anim-find-c1,
        .svg-anim-find-caret-blink,
        .svg-anim-match-a-active,
        .svg-anim-match-b-active,
        .svg-anim-goto-bar,
        .svg-anim-goto-t0,
        .svg-anim-goto-t1,
        .svg-anim-goto-t2,
        .svg-anim-goto-caret-blink,
        .svg-anim-line42-bg,
        .svg-anim-line42-num,
        .svg-anim-line42-caret,
        .svg-anim-copied-badge,
        .svg-anim-dbl-select {
            opacity: 0;
        }

        .svg-anim-find-bar,
        .svg-anim-find-t3,
        .svg-anim-find-c2 {
            opacity: 1;
        }
    }
}
</style>
