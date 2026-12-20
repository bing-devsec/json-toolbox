<template>
    <svg class="tip-svg" viewBox="0 0 460 156" fill="none">
        <rect class="svg-frame-pane" x="20" y="10" width="420" height="136"></rect>

        <!-- 左侧编辑区域（保留原始 JWT Token） -->
        <rect class="svg-header" x="20" y="10" width="204" height="25"></rect>
        <line class="svg-line" x1="20" y1="35" x2="224" y2="35"></line>
        <text class="svg-text-muted" x="32" y="26.5">{{ visualTxt.editorPane }}</text>
        <rect class="svg-gutter" x="20" y="35" width="23" height="111"></rect>
        <line class="svg-line" x1="43" y1="35" x2="43" y2="146"></line>
        <text class="svg-lineno" x="32" y="54" text-anchor="middle">1</text>
        <text class="svg-lineno" x="32" y="73" text-anchor="middle">2</text>
        <text class="svg-lineno" x="32" y="92" text-anchor="middle">3</text>
        <text class="svg-lineno" x="32" y="111" text-anchor="middle">4</text>

        <rect class="svg-selection svg-anim-ctx-select" x="100" y="82.5" width="98" height="13" rx="2"></rect>
        <text class="svg-code-mono" x="50" y="54">{</text>
        <text class="svg-code-mono" x="58" y="73">"id":</text>
        <text class="svg-code-mono-main" x="92" y="73">1024,</text>
        <text class="svg-code-mono" x="58" y="92">"jwt":</text>
        <text class="svg-code-mono-str" x="96" y="92">"eyJhbG.eyJzdW.sig"</text>
        <text class="svg-code-mono" x="50" y="111">}</text>

        <!-- 中间分隔栏与解析同步箭头 -->
        <rect class="svg-divider-col" x="224" y="10" width="12" height="136"></rect>
        <line class="svg-line" x1="224" y1="10" x2="224" y2="146"></line>
        <line class="svg-line" x1="236" y1="10" x2="236" y2="146"></line>
        <g class="svg-anim-ctx-sync-arrow">
            <path class="svg-arrow-path" d="M 226 92 L 234 92"></path>
            <path class="svg-arrow-head" d="M 231 89 L 234.5 92 L 231 95"></path>
        </g>

        <!-- 右侧预览区域：解码 JWT 后就地合并展开 JSON 对象并高亮 -->
        <rect class="svg-header" x="236" y="10" width="204" height="25"></rect>
        <line class="svg-line" x1="236" y1="35" x2="440" y2="35"></line>
        <circle class="svg-btn-primary" cx="246" cy="23" r="3"></circle>
        <text class="svg-text-accent" x="254" y="26.5">{{ visualTxt.previewPane }}</text>
        <g class="svg-anim-ctx-decoded-pill">
            <rect class="svg-pill-success" x="372" y="15" width="60" height="16" rx="8"></rect>
            <text class="svg-text-success" x="402" y="26" text-anchor="middle">{{ visualTxt.ctxDecodedBadge }}</text>
        </g>

        <rect class="svg-gutter" x="236" y="35" width="22" height="111"></rect>
        <line class="svg-line" x1="258" y1="35" x2="258" y2="146"></line>

        <!-- 解析前预览（与左侧一致） -->
        <g class="svg-anim-ctx-val-raw">
            <text class="svg-lineno" x="247" y="54" text-anchor="middle">1</text>
            <text class="svg-lineno" x="247" y="73" text-anchor="middle">2</text>
            <text class="svg-lineno" x="247" y="92" text-anchor="middle">3</text>
            <text class="svg-lineno" x="247" y="111" text-anchor="middle">4</text>
            <text class="svg-code-mono" x="265" y="54">{</text>
            <text class="svg-code-mono" x="273" y="73">"id":</text>
            <text class="svg-code-mono-main" x="307" y="73">1024,</text>
            <text class="svg-code-mono" x="273" y="92">"jwt":</text>
            <text class="svg-code-mono-str" x="311" y="92">"eyJhbG.eyJzdW.sig"</text>
            <text class="svg-code-mono" x="265" y="111">}</text>
        </g>

        <!-- 解析后预览（JWT 展开为 sub/role 结构体并高亮） -->
        <g class="svg-anim-ctx-val-dec">
            <rect class="svg-row-highlight svg-anim-ctx-preview-hi" x="258.5" y="69" width="181.5" height="58"></rect>
            <text class="svg-lineno" x="247" y="48" text-anchor="middle">1</text>
            <text class="svg-lineno" x="247" y="63" text-anchor="middle">2</text>
            <text class="svg-lineno" x="247" y="78" text-anchor="middle">3</text>
            <text class="svg-lineno" x="247" y="93" text-anchor="middle">4</text>
            <text class="svg-lineno" x="247" y="108" text-anchor="middle">5</text>
            <text class="svg-lineno" x="247" y="123" text-anchor="middle">6</text>
            <text class="svg-lineno" x="247" y="138" text-anchor="middle">7</text>
            <text class="svg-code-mono" x="265" y="48">{</text>
            <text class="svg-code-mono" x="273" y="63">"id":</text>
            <text class="svg-code-mono-main" x="307" y="63">1024,</text>
            <text class="svg-code-mono-accent" x="273" y="78">"jwt": {</text>
            <text class="svg-code-mono" x="283" y="93">"sub":</text>
            <text class="svg-code-mono-accent" x="323" y="93">"u_81",</text>
            <text class="svg-code-mono" x="283" y="108">"role":</text>
            <text class="svg-code-mono-accent" x="329" y="108">"admin"</text>
            <text class="svg-code-mono-accent" x="273" y="123">}</text>
            <text class="svg-code-mono" x="265" y="138">}</text>
        </g>
        <rect class="svg-frame-stroke" x="20" y="10" width="420" height="136"></rect>

        <!-- 右键菜单（高亮并点击解析 JWT） -->
        <g class="svg-anim-menu-card">
            <rect class="svg-popover" x="126" y="42" width="108" height="94" rx="6"></rect>
            <rect class="svg-popover-hover svg-anim-ctx-focus" x="131" y="66" width="98" height="20" rx="4"></rect>
            <text class="svg-text-muted" x="140" y="60">{{ visualTxt.ctxBase64Decode }}</text>
            <text class="svg-text-accent" x="140" y="79">{{ visualTxt.ctxJwt }}</text>
            <line class="svg-line" x1="133" y1="87" x2="227" y2="87"></line>
            <text class="svg-text-main" x="140" y="104">{{ visualTxt.ctxSendDiff }}</text>
            <text class="svg-text-main" x="140" y="124">{{ visualTxt.ctxCopyPath }}</text>
        </g>

        <!-- 双击 / 右键 / 单击波纹与提示气泡 -->
        <circle class="svg-ripple svg-anim-ctx-r-dbl1" cx="148" cy="88" r="9"></circle>
        <circle class="svg-ripple svg-anim-ctx-r-dbl2" cx="148" cy="88" r="12"></circle>
        <circle class="svg-ripple-right svg-anim-ctx-r-rclick" cx="148" cy="88" r="10"></circle>
        <circle class="svg-ripple svg-anim-ctx-r-click" cx="176" cy="76" r="9"></circle>

        <g class="svg-anim-ctx-pill-dbl">
            <rect class="svg-action-pill" x="154" y="66" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="173" y="77" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
        </g>
        <g class="svg-anim-ctx-pill-rclick">
            <rect class="svg-action-pill" x="80" y="62" width="38" height="16" rx="8"></rect>
            <text class="svg-action-text" x="99" y="73" text-anchor="middle">{{ visualTxt.rightClickHint }}</text>
        </g>

        <!-- 鼠标指针（双击选中 JWT → 右键 → 点击解析 JWT） -->
        <g class="svg-cursor svg-anim-ctx-cursor">
            <g class="svg-cursor-body svg-anim-ctx-press">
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
    /* 动画 3：鼠标右键（双栏展示 → 双击选中 JWT → 右键点击解析 JWT → 预览区同步展开） */
    .svg-anim-ctx-select {
        animation: tip-ctx-select 11s ease-in-out infinite;
    }

    .svg-anim-menu-card {
        transform-origin: 126px 86px;
        animation: tip-menu-card 11s ease-in-out infinite;
    }

    .svg-anim-ctx-focus {
        animation: tip-ctx-focus 11s ease-in-out infinite;
    }

    .svg-anim-ctx-val-raw {
        animation: tip-ctx-val-raw 11s steps(1, end) infinite;
    }

    .svg-anim-ctx-val-dec {
        animation: tip-ctx-val-dec 11s steps(1, end) infinite;
    }

    .svg-anim-ctx-sync-arrow {
        animation: tip-ctx-sync-arrow 11s ease-in-out infinite;
    }

    .svg-anim-ctx-preview-hi {
        animation: tip-ctx-preview-hi 11s ease-in-out infinite;
    }

    .svg-anim-ctx-decoded-pill {
        animation: tip-ctx-decoded-pill 11s ease-out infinite;
    }

    .svg-anim-ctx-cursor {
        animation: tip-ctx-cursor 11s cubic-bezier(0.25, 0.1, 0.25, 1) infinite;
    }

    .svg-anim-ctx-press {
        animation: tip-ctx-press 11s ease-in-out infinite;
    }

    .svg-anim-ctx-r-dbl1 {
        transform-origin: 148px 88px;
        animation: tip-ctx-r-dbl1 11s ease-out infinite;
    }

    .svg-anim-ctx-r-dbl2 {
        transform-origin: 148px 88px;
        animation: tip-ctx-r-dbl2 11s ease-out infinite;
    }

    .svg-anim-ctx-r-rclick {
        transform-origin: 148px 88px;
        animation: tip-ctx-r-rclick 11s ease-out infinite;
    }

    .svg-anim-ctx-r-click {
        transform-origin: 176px 76px;
        animation: tip-ctx-r-click 11s ease-out infinite;
    }

    .svg-anim-ctx-pill-dbl {
        animation: tip-ctx-pill-dbl 11s ease-out infinite;
    }

    .svg-anim-ctx-pill-rclick {
        animation: tip-ctx-pill-rclick 11s ease-out infinite;
    }

    /* Keyframes：场景 3 */
    @keyframes tip-ctx-cursor {
        0%, 2% {
            opacity: 0;
            transform: translate(86px, 126px);
        }

        6% {
            opacity: 1;
            transform: translate(96px, 114px);
        }

        11%, 34% {
            opacity: 1;
            transform: translate(148px, 88px);
        }

        42%, 53% {
            opacity: 1;
            transform: translate(176px, 76px);
        }

        60%, 93% {
            opacity: 1;
            transform: translate(186px, 128px);
        }

        97%, 100% {
            opacity: 0;
            transform: translate(186px, 128px);
        }
    }

    @keyframes tip-ctx-press {
        0%, 12.5%, 15.8%, 16.2%, 19.2%, 26.8%, 30.8%, 46.2%, 50.2%, 100% {
            transform: scale(1) translate(0, 0);
        }

        14.2% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        17.5% {
            transform: scale(0.8) translate(0.5px, 1px);
        }

        28.5% {
            transform: scale(0.82) translate(0.5px, 1px);
        }

        48% {
            transform: scale(0.82) translate(0.5px, 1px);
        }
    }

    @keyframes tip-ctx-r-dbl1 {
        0%, 13.5% {
            opacity: 0;
            transform: scale(0.35);
        }

        15.5% {
            opacity: 0.92;
            transform: scale(1);
        }

        20%, 100% {
            opacity: 0;
            transform: scale(1.6);
        }
    }

    @keyframes tip-ctx-r-dbl2 {
        0%, 16.8% {
            opacity: 0;
            transform: scale(0.45);
        }

        18.8% {
            opacity: 0.92;
            transform: scale(1.1);
        }

        23.5%, 100% {
            opacity: 0;
            transform: scale(1.75);
        }
    }

    @keyframes tip-ctx-r-rclick {
        0%, 27.5% {
            opacity: 0;
            transform: scale(0.35);
        }

        29.5% {
            opacity: 0.9;
            transform: scale(1);
        }

        34%, 100% {
            opacity: 0;
            transform: scale(1.65);
        }
    }

    @keyframes tip-ctx-r-click {
        0%, 47% {
            opacity: 0;
            transform: scale(0.35);
        }

        49% {
            opacity: 0.9;
            transform: scale(1);
        }

        53.5%, 100% {
            opacity: 0;
            transform: scale(1.6);
        }
    }

    @keyframes tip-ctx-pill-dbl {
        0%, 13% {
            opacity: 0;
            transform: translateY(3px);
        }

        15%, 21% {
            opacity: 1;
            transform: translateY(0);
        }

        23%, 100% {
            opacity: 0;
            transform: translateY(-2px);
        }
    }

    @keyframes tip-ctx-pill-rclick {
        0%, 27% {
            opacity: 0;
            transform: translateY(3px);
        }

        29%, 34% {
            opacity: 1;
            transform: translateY(0);
        }

        36.5%, 100% {
            opacity: 0;
            transform: translateY(-2px);
        }
    }

    @keyframes tip-ctx-select {
        0%, 17.5%, 54%, 100% {
            opacity: 0;
        }

        19%, 52% {
            opacity: 1;
        }
    }

    @keyframes tip-menu-card {
        0%, 29.5% {
            opacity: 0;
            transform: scale(0.92);
        }

        33%, 52% {
            opacity: 1;
            transform: scale(1);
        }

        55%, 100% {
            opacity: 0;
            transform: scale(0.94);
        }
    }

    @keyframes tip-ctx-focus {
        0%, 40%, 55%, 100% {
            opacity: 0;
        }

        43%, 52% {
            opacity: 1;
        }
    }

    @keyframes tip-ctx-val-raw {
        0% {
            opacity: 1;
        }

        54% {
            opacity: 0;
        }

        96.5%, 100% {
            opacity: 1;
        }
    }

    @keyframes tip-ctx-val-dec {
        0% {
            opacity: 0;
        }

        54% {
            opacity: 1;
        }

        96.5%, 100% {
            opacity: 0;
        }
    }

    @keyframes tip-ctx-sync-arrow {
        0%, 53%, 68%, 100% {
            opacity: 0;
            transform: translateX(-2px);
        }

        56%, 64% {
            opacity: 1;
            transform: translateX(0);
        }
    }

    @keyframes tip-ctx-preview-hi {
        0%, 54%, 96.5%, 100% {
            opacity: 0;
        }

        57%, 94% {
            opacity: 0.72;
        }
    }

    @keyframes tip-ctx-decoded-pill {
        0%, 55%, 96.5%, 100% {
            opacity: 0;
            transform: translateY(3px);
        }

        59%, 94% {
            opacity: 1;
            transform: translateY(0);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .svg-anim-ctx-select,
        .svg-anim-menu-card,
        .svg-anim-ctx-focus,
        .svg-anim-ctx-val-raw,
        .svg-anim-ctx-val-dec,
        .svg-anim-ctx-sync-arrow,
        .svg-anim-ctx-preview-hi,
        .svg-anim-ctx-decoded-pill,
        .svg-anim-ctx-cursor,
        .svg-anim-ctx-press,
        .svg-anim-ctx-r-dbl1,
        .svg-anim-ctx-r-dbl2,
        .svg-anim-ctx-r-rclick,
        .svg-anim-ctx-r-click,
        .svg-anim-ctx-pill-dbl,
        .svg-anim-ctx-pill-rclick {
            animation: none;
        }

        .svg-cursor,
        .svg-ripple,
        .svg-ripple-right,
        .svg-anim-ctx-pill-dbl,
        .svg-anim-ctx-pill-rclick,
        .svg-anim-ctx-select,
        .svg-anim-menu-card,
        .svg-anim-ctx-val-raw,
        .svg-anim-ctx-sync-arrow {
            opacity: 0;
        }

        .svg-anim-ctx-val-dec,
        .svg-anim-ctx-preview-hi,
        .svg-anim-ctx-decoded-pill {
            opacity: 1;
        }
    }
}
</style>
