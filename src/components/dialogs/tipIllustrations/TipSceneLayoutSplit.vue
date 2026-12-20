<template>
    <svg class="tip-svg" viewBox="0 0 460 156" fill="none">
        <defs>
            <clipPath :id="layoutClipId">
                <rect x="24" y="10" width="412" height="136"></rect>
            </clipPath>
        </defs>
        <rect class="svg-frame-pane" x="24" y="10" width="412" height="136"></rect>

        <g :clip-path="`url(#${layoutClipId})`">
            <!-- 左侧编辑区铺满底图，由右侧滑动分组动态遮罩显示当前宽度 -->
            <rect class="svg-header" x="24" y="10" width="412" height="27"></rect>
            <line class="svg-line" x1="24" y1="37" x2="436" y2="37"></line>
            <text class="svg-text-muted" x="38" y="27">{{ visualTxt.editorPane }}</text>
            <text class="svg-code-mono-main" x="38" y="55">{</text>
            <text class="svg-code-mono" x="48" y="73">&quot;id&quot;: 1024,</text>
            <text class="svg-code-mono-str" x="48" y="91">&quot;tag&quot;: &quot;json&quot;,</text>
            <text class="svg-code-mono" x="48" y="109">&quot;ok&quot;: true</text>
            <text class="svg-code-mono-main" x="38" y="127">}</text>

            <!-- 中间分隔线、左侧比例角标与右侧预览区（整体随拖动/展开同步平移） -->
            <g class="svg-anim-layout-right">
                <!-- 编辑区实时比例角标（随分隔线紧邻左栏右缘，100% 时停在右边缘） -->
                <g class="svg-anim-lay-b50">
                    <rect class="svg-pill-muted" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                    <text class="svg-text-muted" x="196" y="26.5" text-anchor="middle">{{ visualTxt.ratioHalf }}</text>
                </g>
                <g class="svg-anim-lay-b35">
                    <rect class="svg-pill-accent" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                    <text class="svg-text-accent" x="196" y="26.5" text-anchor="middle">35%</text>
                </g>
                <g class="svg-anim-lay-b65">
                    <rect class="svg-pill-accent" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                    <text class="svg-text-accent" x="196" y="26.5" text-anchor="middle">65%</text>
                </g>
                <g class="svg-anim-lay-b100">
                    <rect class="svg-pill-accent" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                    <text class="svg-text-accent" x="196" y="26.5" text-anchor="middle">{{ visualTxt.ratioFull }}</text>
                </g>

                <!-- 右侧预览区遮罩背景与分隔线把手 -->
                <rect class="svg-frame-pane" x="224" y="10" width="412" height="136"></rect>
                <rect class="svg-divider-col" x="224" y="10" width="12" height="136"></rect>
                <line class="svg-line" x1="224" y1="10" x2="224" y2="146"></line>
                <line class="svg-line" x1="236" y1="10" x2="236" y2="146"></line>
                <rect class="svg-code-dim" x="228.5" y="68" width="3" height="20" rx="1.5"></rect>

                <!-- 右侧预览区标题与具体 JSON 数据 -->
                <rect class="svg-header" x="236" y="10" width="412" height="27"></rect>
                <line class="svg-line" x1="236" y1="37" x2="648" y2="37"></line>
                <text class="svg-text-muted" x="250" y="27">{{ visualTxt.previewPane }}</text>
                <text class="svg-code-mono-main" x="250" y="55">{</text>
                <text class="svg-code-mono" x="260" y="73">&quot;id&quot;: 1024,</text>
                <text class="svg-code-mono-str" x="260" y="91">&quot;tag&quot;: &quot;json&quot;,</text>
                <text class="svg-code-mono" x="260" y="109">&quot;ok&quot;: true</text>
                <text class="svg-code-mono-main" x="250" y="127">}</text>
            </g>
        </g>

        <rect class="svg-frame-stroke" x="24" y="10" width="412" height="136"></rect>

        <!-- 双击编辑区标题栏波纹（展开 100% 与恢复 50% 两次触发） -->
        <circle class="svg-ripple svg-anim-header-dbl1" cx="122" cy="23.5" r="9"></circle>
        <circle class="svg-ripple svg-anim-header-dbl2" cx="122" cy="23.5" r="12"></circle>

        <!-- 拖动提示角标（跟随分隔线一起左移/右移/回中） -->
        <g class="svg-anim-lay-pill-drag">
            <rect class="svg-action-pill" x="211" y="94" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="230" y="105" text-anchor="middle">{{ visualTxt.dragHint }}</text>
        </g>

        <!-- 双击编辑区标题栏提示角标 -->
        <g class="svg-anim-lay-pill-header">
            <rect class="svg-action-pill" x="136" y="34" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="155" y="45" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
        </g>

        <!-- 鼠标指针（拖动分隔线左→右→中 → 双击编辑区 Header 全宽 → 再双击 Header 复位） -->
        <g class="svg-cursor svg-anim-lay-cursor">
            <g class="svg-cursor-body svg-anim-lay-press">
                <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
            </g>
        </g>
    </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue';

import type { TipVisualTxt } from '../../../utils/i18n/tips';

defineProps<{
    visualTxt: TipVisualTxt;
}>();

const layoutClipId = `${useId().replace(/:/g, '')}-layout-clip`;
</script>

<style scoped src="./tipIllustrationBase.css"></style>
<style scoped>
@layer dialogs {
    /* 动画 5：视图比例 */
    .svg-anim-layout-right {
        animation: tip-layout-slide 13s ease-in-out infinite;
    }

    .svg-anim-lay-b50 {
        animation: tip-lay-b50 13s ease-in-out infinite;
    }

    .svg-anim-lay-b35 {
        animation: tip-lay-b35 13s ease-in-out infinite;
    }

    .svg-anim-lay-b65 {
        animation: tip-lay-b65 13s ease-in-out infinite;
    }

    .svg-anim-lay-b100 {
        animation: tip-lay-b100 13s ease-in-out infinite;
    }

    .svg-anim-header-dbl1 {
        transform-origin: 122px 23.5px;
        animation: tip-header-dbl1 13s ease-out infinite;
    }

    .svg-anim-header-dbl2 {
        transform-origin: 122px 23.5px;
        animation: tip-header-dbl2 13s ease-out infinite;
    }

    .svg-anim-lay-cursor {
        animation: tip-lay-cursor 13s ease-in-out infinite;
    }

    .svg-anim-lay-press {
        animation: tip-lay-press 13s ease-in-out infinite;
    }

    .svg-anim-lay-pill-drag {
        animation: tip-lay-pill-drag 13s ease-in-out infinite;
    }

    .svg-anim-lay-pill-header {
        animation: tip-lay-pill-header 13s ease-out infinite;
    }

    /* Keyframes：场景 5 */
    @keyframes tip-lay-cursor {
        0%, 2% {
            opacity: 0;
            transform: translate(252px, 94px);
        }

        5%, 9% {
            opacity: 1;
            transform: translate(230px, 78px);
        }

        19%, 21% {
            opacity: 1;
            transform: translate(168px, 78px);
        }

        34%, 36% {
            opacity: 1;
            transform: translate(292px, 78px);
        }

        45%, 49% {
            opacity: 1;
            transform: translate(230px, 78px);
        }

        55%, 92% {
            opacity: 1;
            transform: translate(122px, 23.5px);
        }

        97%, 100% {
            opacity: 0;
            transform: translate(136px, 40px);
        }
    }

    @keyframes tip-lay-press {
        0%, 6.5%, 47%, 56%, 59.8%, 63.5%, 78.5%, 82.3%, 86%, 100% {
            transform: scale(1) translate(0, 0);
        }

        8.5%, 45.5% {
            transform: scale(0.84) translate(0.5px, 1px);
        }

        58% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        61.6% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        80.5% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        84.1% {
            transform: scale(0.8) translate(0.5px, 1px);
        }
    }

    @keyframes tip-layout-slide {
        0%, 9% {
            transform: translateX(0);
        }

        19%, 21% {
            transform: translateX(-62px);
        }

        34%, 36% {
            transform: translateX(62px);
        }

        45%, 64% {
            transform: translateX(0);
        }

        70%, 85% {
            transform: translateX(212px);
        }

        92%, 100% {
            transform: translateX(0);
        }
    }

    @keyframes tip-lay-b50 {
        0%, 10%, 40%, 64%, 89%, 100% {
            opacity: 1;
        }

        12%, 38%, 66%, 87% {
            opacity: 0;
        }
    }

    @keyframes tip-lay-b35 {
        0%, 10%, 28%, 100% {
            opacity: 0;
        }

        12%, 25% {
            opacity: 1;
        }
    }

    @keyframes tip-lay-b65 {
        0%, 25%, 40%, 100% {
            opacity: 0;
        }

        28%, 38% {
            opacity: 1;
        }
    }

    @keyframes tip-lay-b100 {
        0%, 64%, 89%, 100% {
            opacity: 0;
        }

        67%, 87% {
            opacity: 1;
        }
    }

    @keyframes tip-lay-pill-drag {
        0%, 6% {
            opacity: 0;
            transform: translate(0, 3px);
        }

        9% {
            opacity: 1;
            transform: translate(0, 0);
        }

        19%, 21% {
            opacity: 1;
            transform: translate(-62px, 0);
        }

        34%, 36% {
            opacity: 1;
            transform: translate(62px, 0);
        }

        45% {
            opacity: 1;
            transform: translate(0, 0);
        }

        48%, 100% {
            opacity: 0;
            transform: translate(0, 2px);
        }
    }

    @keyframes tip-header-dbl1 {
        0%, 56.5%, 64.5%, 79%, 87%, 100% {
            opacity: 0;
            transform: scale(0.35);
        }

        59%, 81.5% {
            opacity: 0.92;
            transform: scale(1);
        }
    }

    @keyframes tip-header-dbl2 {
        0%, 60%, 68%, 82.5%, 90.5%, 100% {
            opacity: 0;
            transform: scale(0.45);
        }

        62.5%, 85% {
            opacity: 0.92;
            transform: scale(1.1);
        }
    }

    @keyframes tip-lay-pill-header {
        0%, 56%, 66%, 78.5%, 88.5%, 100% {
            opacity: 0;
            transform: translateY(3px);
        }

        58.5%, 64%, 81%, 86.5% {
            opacity: 1;
            transform: translateY(0);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .svg-anim-layout-right,
        .svg-anim-lay-b50,
        .svg-anim-lay-b35,
        .svg-anim-lay-b65,
        .svg-anim-lay-b100,
        .svg-anim-header-dbl1,
        .svg-anim-header-dbl2,
        .svg-anim-lay-cursor,
        .svg-anim-lay-press,
        .svg-anim-lay-pill-drag,
        .svg-anim-lay-pill-header {
            animation: none;
        }

        .svg-cursor,
        .svg-ripple,
        .svg-anim-lay-pill-header,
        .svg-anim-lay-pill-drag,
        .svg-anim-lay-b35,
        .svg-anim-lay-b65,
        .svg-anim-lay-b100 {
            opacity: 0;
        }

        .svg-anim-lay-b50 {
            opacity: 1;
        }
    }
}
</style>
