<template>
    <svg class="tip-svg" viewBox="0 0 460 156" fill="none">
        <rect class="svg-frame-pane" x="20" y="10" width="420" height="136"></rect>
        <rect class="svg-header" x="20" y="10" width="420" height="26"></rect>
        <line class="svg-line" x1="20" y1="36" x2="440" y2="36"></line>
        <rect class="svg-divider-col" x="219" y="10" width="22" height="136"></rect>
        <line class="svg-line" x1="219" y1="10" x2="219" y2="146"></line>
        <line class="svg-line" x1="241" y1="10" x2="241" y2="146"></line>

        <text class="svg-text-muted" x="34" y="27">{{ visualTxt.editorPane }}</text>
        <text class="svg-text-muted" x="252" y="27">{{ visualTxt.previewPane }}</text>

        <!-- 顶栏中间的 ← 内容转移按钮（与实际工具栏同一高度） -->
        <g class="svg-anim-transfer-btn">
            <circle class="svg-btn-primary" cx="230" cy="23.5" r="9.5"></circle>
            <path class="svg-arrow-on-primary" d="M 234 23.5 L 226 23.5"></path>
            <path class="svg-arrow-on-primary" d="M 229.5 20 L 225.5 23.5 L 229.5 27"></path>
        </g>
        <circle class="svg-ripple svg-anim-transfer-ring" cx="230" cy="23.5" r="11"></circle>

        <!-- 左侧编辑区行号槽与初始未格式化内容 -->
        <rect class="svg-gutter" x="20" y="36" width="27" height="110"></rect>
        <line class="svg-line" x1="47" y1="36" x2="47" y2="146"></line>
        <g class="svg-anim-tr-left-raw">
            <text class="svg-lineno" x="37" y="56" text-anchor="end">1</text>
            <text class="svg-code-mono" x="53" y="56">{&quot;id&quot;:1024,&quot;ok&quot;:true,</text>
            <text class="svg-lineno" x="37" y="74" text-anchor="end">2</text>
            <text class="svg-code-mono" x="53" y="74">&quot;items&quot;:{&quot;a&quot;:1,&quot;b&quot;:2,</text>
            <text class="svg-lineno" x="37" y="92" text-anchor="end">3</text>
            <text class="svg-code-mono" x="53" y="92">&quot;c&quot;:3}}</text>
        </g>

        <!-- 左侧编辑区接收后保留的折叠状态（行号 1,2,3,7,8 + 折叠指示） -->
        <g class="svg-anim-tr-left-folded">
            <rect class="svg-selection svg-anim-tr-fold-hi" x="49" y="79" width="138" height="18" rx="4"></rect>
            <text class="svg-lineno" x="37" y="55" text-anchor="end">1</text>
            <text class="svg-code-mono-main" x="53" y="55">{</text>
            <text class="svg-lineno" x="37" y="73" text-anchor="end">2</text>
            <text class="svg-code-mono" x="61" y="73">&quot;id&quot;: 1024,</text>
            <text class="svg-lineno-accent" x="37" y="91" text-anchor="end">3</text>
            <text class="svg-lineno-accent" x="40.5" y="91">&rsaquo;</text>
            <text class="svg-code-mono-accent" x="61" y="91">&quot;items&quot;: {</text>
            <rect class="svg-pill-accent" x="119" y="80" width="46" height="15" rx="3.5"></rect>
            <text class="svg-text-accent" x="142" y="90.5" text-anchor="middle">{{ visualTxt.foldSummary }}</text>
            <text class="svg-code-mono" x="169" y="91">},</text>
            <text class="svg-lineno" x="37" y="109" text-anchor="end">7</text>
            <text class="svg-code-mono" x="61" y="109">&quot;ok&quot;: true</text>
            <text class="svg-lineno" x="37" y="127" text-anchor="end">8</text>
            <text class="svg-code-mono-main" x="53" y="127">}</text>
        </g>

        <!-- 右侧预览区行号槽与已折叠的 JSON 内容（1,2,3,7,8） -->
        <rect class="svg-gutter" x="241" y="36" width="26" height="110"></rect>
        <line class="svg-line" x1="267" y1="36" x2="267" y2="146"></line>
        <g class="svg-anim-transfer-source">
            <text class="svg-lineno" x="257" y="55" text-anchor="end">1</text>
            <text class="svg-code-mono-main" x="273" y="55">{</text>
            <text class="svg-lineno" x="257" y="73" text-anchor="end">2</text>
            <text class="svg-code-mono" x="281" y="73">&quot;id&quot;: 1024,</text>
            <text class="svg-lineno-accent" x="257" y="91" text-anchor="end">3</text>
            <text class="svg-lineno-accent" x="260.5" y="91">&rsaquo;</text>
            <text class="svg-code-mono-accent" x="281" y="91">&quot;items&quot;: {</text>
            <rect class="svg-pill-accent" x="339" y="80" width="46" height="15" rx="3.5"></rect>
            <text class="svg-text-accent" x="362" y="90.5" text-anchor="middle">{{ visualTxt.foldSummary }}</text>
            <text class="svg-code-mono" x="389" y="91">},</text>
            <text class="svg-lineno" x="257" y="109" text-anchor="end">7</text>
            <text class="svg-code-mono" x="281" y="109">&quot;ok&quot;: true</text>
            <text class="svg-lineno" x="257" y="127" text-anchor="end">8</text>
            <text class="svg-code-mono-main" x="273" y="127">}</text>
        </g>
        <rect class="svg-frame-stroke" x="20" y="10" width="420" height="136"></rect>

        <!-- 转移中的完整折叠数据浮层 -->
        <g class="svg-anim-transfer-fly">
            <rect class="svg-fly-card" x="243" y="41" width="191" height="96" rx="6"></rect>
            <text class="svg-lineno" x="257" y="55" text-anchor="end">1</text>
            <text class="svg-code-mono-main" x="273" y="55">{</text>
            <text class="svg-lineno" x="257" y="73" text-anchor="end">2</text>
            <text class="svg-code-mono" x="281" y="73">&quot;id&quot;: 1024,</text>
            <text class="svg-lineno-accent" x="257" y="91" text-anchor="end">3</text>
            <text class="svg-lineno-accent" x="260.5" y="91">&rsaquo;</text>
            <text class="svg-code-mono-accent" x="281" y="91">&quot;items&quot;: {</text>
            <rect class="svg-pill-accent" x="339" y="80" width="46" height="15" rx="3.5"></rect>
            <text class="svg-text-accent" x="362" y="90.5" text-anchor="middle">{{ visualTxt.foldSummary }}</text>
            <text class="svg-code-mono" x="389" y="91">},</text>
            <text class="svg-lineno" x="257" y="109" text-anchor="end">7</text>
            <text class="svg-code-mono" x="281" y="109">&quot;ok&quot;: true</text>
            <text class="svg-lineno" x="257" y="127" text-anchor="end">8</text>
            <text class="svg-code-mono-main" x="273" y="127">}</text>
        </g>

        <!-- 鼠标指针（移动到顶栏 ← 按钮并点击） -->
        <g class="svg-cursor svg-anim-tr-cursor">
            <g class="svg-cursor-body svg-anim-tr-press">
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
    /* 动画 4：内容转移 */
    .svg-anim-transfer-btn {
        transform-origin: 230px 23.5px;
        animation: tip-btn-press 8.5s ease-in-out infinite;
    }

    .svg-anim-transfer-ring {
        transform-origin: 230px 23.5px;
        animation: tip-transfer-ring 8.5s ease-out infinite;
    }

    .svg-anim-transfer-source {
        animation: tip-transfer-source 8.5s ease-in-out infinite;
    }

    .svg-anim-tr-left-raw {
        animation: tip-tr-left-raw 8.5s ease-in-out infinite;
    }

    .svg-anim-tr-left-folded {
        animation: tip-tr-left-folded 8.5s ease-in-out infinite;
    }

    .svg-anim-tr-fold-hi {
        animation: tip-tr-fold-hi 8.5s ease-in-out infinite;
    }

    .svg-anim-transfer-fly {
        animation: tip-transfer-fly 8.5s cubic-bezier(0.22, 1, 0.36, 1) infinite;
    }

    .svg-anim-tr-cursor {
        animation: tip-tr-cursor 8.5s cubic-bezier(0.25, 0.1, 0.25, 1) infinite;
    }

    .svg-anim-tr-press {
        animation: tip-tr-press 8.5s ease-in-out infinite;
    }

    /* Keyframes：场景 4 */
    @keyframes tip-tr-cursor {
        0%, 3% {
            opacity: 0;
            transform: translate(276px, 56px);
        }

        7% {
            opacity: 1;
            transform: translate(256px, 40px);
        }

        11%, 20% {
            opacity: 1;
            transform: translate(230px, 23.5px);
        }

        26%, 90% {
            opacity: 1;
            transform: translate(254px, 54px);
        }

        96%, 100% {
            opacity: 0;
            transform: translate(254px, 54px);
        }
    }

    @keyframes tip-tr-press {
        0%, 12.5%, 18%, 100% {
            transform: scale(1) translate(0, 0);
        }

        15% {
            transform: scale(0.82) translate(0.5px, 1px);
        }
    }

    @keyframes tip-btn-press {
        0%, 12%, 21%, 100% {
            transform: scale(1);
        }

        15.5% {
            transform: scale(0.86);
        }
    }

    @keyframes tip-transfer-ring {
        0%, 13.5% {
            opacity: 0;
            transform: scale(0.75);
        }

        18% {
            opacity: 0.92;
            transform: scale(1.18);
        }

        27%, 100% {
            opacity: 0;
            transform: scale(1.7);
        }
    }

    @keyframes tip-transfer-source {
        0%, 19%, 50%, 100% {
            opacity: 1;
        }

        24%, 44% {
            opacity: 0.45;
        }
    }

    @keyframes tip-tr-left-raw {
        0%, 42%, 92%, 100% {
            opacity: 1;
        }

        48%, 86% {
            opacity: 0;
        }
    }

    @keyframes tip-tr-left-folded {
        0%, 44%, 92%, 100% {
            opacity: 0;
        }

        50%, 86% {
            opacity: 1;
        }
    }

    @keyframes tip-tr-fold-hi {
        0%, 48%, 76%, 100% {
            opacity: 0;
        }

        53%, 68% {
            opacity: 0.9;
        }
    }

    @keyframes tip-transfer-fly {
        0%, 18% {
            opacity: 0;
            transform: translateX(0);
        }

        23% {
            opacity: 1;
            transform: translateX(0);
        }

        45% {
            opacity: 1;
            transform: translateX(-220px);
        }

        52%, 100% {
            opacity: 0;
            transform: translateX(-220px);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .svg-anim-transfer-btn,
        .svg-anim-transfer-ring,
        .svg-anim-transfer-source,
        .svg-anim-tr-left-raw,
        .svg-anim-tr-left-folded,
        .svg-anim-tr-fold-hi,
        .svg-anim-transfer-fly,
        .svg-anim-tr-cursor,
        .svg-anim-tr-press {
            animation: none;
        }

        .svg-cursor,
        .svg-ripple,
        .svg-anim-tr-left-raw,
        .svg-anim-tr-fold-hi,
        .svg-anim-transfer-fly {
            opacity: 0;
        }

        .svg-anim-tr-left-folded {
            opacity: 1;
        }
    }
}
</style>
