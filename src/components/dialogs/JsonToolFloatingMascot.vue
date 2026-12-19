<template>
    <span
        class="mascot-stage"
        :class="{ 'is-hovered': hovered, 'is-dragging': dragging, 'is-landing': landing, 'is-left': side === 'left' }"
        :data-skin="skin"
        :data-mode="mode"
        :data-expression="expression">
        <span v-if="isGlass" class="mascot-glass-backdrop" aria-hidden="true"></span>
        <svg class="floating-mascot" viewBox="0 0 52 52" aria-hidden="true">
            <defs>
                <linearGradient :id="bodyGradId" x1="15%" y1="0%" x2="85%" y2="100%">
                    <stop offset="0%" style="stop-color: var(--mascot-body-top);"></stop>
                    <stop offset="52%" style="stop-color: var(--mascot-body-mid);"></stop>
                    <stop offset="100%" style="stop-color: var(--mascot-body-bottom);"></stop>
                </linearGradient>
                <linearGradient :id="visorGradId" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" style="stop-color: var(--mascot-visor-top);"></stop>
                    <stop offset="100%" style="stop-color: var(--mascot-visor-bottom);"></stop>
                </linearGradient>
                <clipPath :id="sheenClipId">
                    <rect x="12" y="12.5" width="28" height="27" :rx="bodyRadius"></rect>
                </clipPath>
            </defs>

            <ellipse v-if="!isBrutal" class="mascot-shadow" cx="26" cy="48.2" rx="12.5" ry="2.3"></ellipse>

            <g class="mascot-figure">
                <rect v-if="isBrutal" class="mascot-brutal-shadow" x="14" y="14.5" width="28" height="27" :rx="bodyRadius"></rect>

                <path v-if="isPaper" class="mascot-paper-ribbon" d="M23.2 12.7 L23.2 4.8 L26 7 L28.8 4.8 L28.8 12.7"></path>
                <g v-else class="mascot-antenna">
                    <line class="mascot-antenna-stem" x1="26" y1="12.5" x2="26" y2="7.2"></line>
                    <circle v-if="isGlass" class="mascot-antenna-halo" cx="26" cy="5.2" r="4.2"></circle>
                    <circle class="mascot-antenna-tip" cx="26" cy="5.2" r="2.6"></circle>
                    <circle class="mascot-glint" cx="25.1" cy="4.3" r="0.85"></circle>
                </g>

                <rect class="mascot-foot mascot-foot-left" x="17.8" y="39.2" width="5.2" height="4.4" rx="2.2"></rect>
                <rect class="mascot-foot mascot-foot-right" x="29" y="39.2" width="5.2" height="4.4" rx="2.2"></rect>

                <g class="mascot-brace-group mascot-brace-group-left">
                    <path
                        v-if="isBrutal"
                        class="mascot-brace-shadow"
                        transform="translate(1.5, 1.5)"
                        d="M7.4 17.6 C5.3 17.6 4.7 19.1 4.7 21.4 C4.7 23.6 4 25.3 1.9 26 C4 26.7 4.7 28.4 4.7 30.6 C4.7 32.9 5.3 34.4 7.4 34.4">
                    </path>
                    <path
                        class="mascot-brace mascot-brace-left"
                        d="M7.4 17.6 C5.3 17.6 4.7 19.1 4.7 21.4 C4.7 23.6 4 25.3 1.9 26 C4 26.7 4.7 28.4 4.7 30.6 C4.7 32.9 5.3 34.4 7.4 34.4">
                    </path>
                </g>
                <g class="mascot-brace-group mascot-brace-group-right">
                    <path
                        v-if="isBrutal"
                        class="mascot-brace-shadow"
                        transform="translate(1.5, 1.5)"
                        d="M44.6 17.6 C46.7 17.6 47.3 19.1 47.3 21.4 C47.3 23.6 48 25.3 50.1 26 C48 26.7 47.3 28.4 47.3 30.6 C47.3 32.9 46.7 34.4 44.6 34.4">
                    </path>
                    <path
                        class="mascot-brace mascot-brace-right"
                        d="M44.6 17.6 C46.7 17.6 47.3 19.1 47.3 21.4 C47.3 23.6 48 25.3 50.1 26 C48 26.7 47.3 28.4 47.3 30.6 C47.3 32.9 46.7 34.4 44.6 34.4">
                    </path>
                </g>

                <rect class="mascot-body" x="12" y="12.5" width="28" height="27" :rx="bodyRadius" :fill="`url(#${bodyGradId})`"></rect>

                <g :clip-path="`url(#${sheenClipId})`">
                    <template v-if="isGlass">
                        <polygon class="mascot-glass-streak" points="10,24 26,10 33,10 15,29"></polygon>
                        <polygon class="mascot-glass-streak mascot-glass-streak--thin" points="18,35 37,14 40,14 21,37"></polygon>
                        <rect class="mascot-glass-rim" x="13" y="13.5" width="26" height="25" :rx="bodyRadius - 1"></rect>
                    </template>
                    <template v-else-if="isPaper">
                        <rect class="mascot-paper-frame" x="14" y="14.5" width="24" height="23" rx="7"></rect>
                    </template>
                    <template v-else-if="isIde">
                        <rect class="mascot-ide-bezel" x="13.5" y="13.6" width="25" height="1.4" rx="0.7"></rect>
                    </template>
                    <template v-else-if="isBrutal">
                        <rect class="mascot-brutal-band" x="12" y="33" width="28" height="6.5"></rect>
                    </template>
                    <template v-else>
                        <rect class="mascot-gloss" x="16.5" y="14.4" width="19" height="2.2" rx="1.1"></rect>
                        <rect class="mascot-bottom-rim" x="16.5" y="37" width="19" height="1.4" rx="0.7"></rect>
                    </template>
                </g>

                <rect v-if="!isPaper" class="mascot-visor" x="15.4" y="18" width="21.2" height="13.2" :rx="visorRadius" :fill="`url(#${visorGradId})`"></rect>

                <g class="mascot-face-gaze">
                    <g v-if="expression === 'idle'" class="mascot-eyes">
                        <template v-if="isIde">
                            <rect class="mascot-eye" x="19.1" y="21.4" width="3.8" height="4.2" rx="1.2"></rect>
                            <rect class="mascot-eye" x="29.1" y="21.4" width="3.8" height="4.2" rx="1.2"></rect>
                        </template>
                        <template v-else>
                            <circle class="mascot-eye" cx="21" cy="23.5" r="2.1"></circle>
                            <circle class="mascot-eye" cx="31" cy="23.5" r="2.1"></circle>
                        </template>
                        <circle class="mascot-eye-glint" cx="21.7" cy="22.7" r="0.7"></circle>
                        <circle class="mascot-eye-glint" cx="31.7" cy="22.7" r="0.7"></circle>
                    </g>
                    <g v-else-if="expression === 'hovered'" class="mascot-eyes-happy">
                        <path class="mascot-eye-arc" d="M18.6 24.4 Q21 21.2 23.4 24.4"></path>
                        <path class="mascot-eye-arc" d="M28.6 24.4 Q31 21.2 33.4 24.4"></path>
                    </g>
                    <g v-else class="mascot-eyes-surprised">
                        <circle class="mascot-eye" cx="21" cy="23.6" r="2.5"></circle>
                        <circle class="mascot-eye" cx="31" cy="23.6" r="2.5"></circle>
                        <circle class="mascot-eye-glint" cx="21.8" cy="22.6" r="0.85"></circle>
                        <circle class="mascot-eye-glint" cx="31.8" cy="22.6" r="0.85"></circle>
                    </g>

                    <circle class="mascot-cheek" cx="17.8" cy="26.8" r="1.25"></circle>
                    <circle class="mascot-cheek" cx="34.2" cy="26.8" r="1.25"></circle>

                    <circle v-if="expression === 'dragging'" class="mascot-mouth-o" cx="26" cy="27.4" r="1.5"></circle>
                    <path v-else-if="expression === 'hovered'" class="mascot-smile" d="M23 26.8 Q26 29.6 29 26.8"></path>
                    <path v-else class="mascot-smile" d="M23.5 26.9 Q26 28.9 28.5 26.9"></path>
                </g>

                <g v-if="isIde" class="mascot-ide-leds">
                    <circle class="mascot-ide-led-red" cx="21.5" cy="35.6" r="1.3"></circle>
                    <circle class="mascot-ide-led-amber" cx="26" cy="35.6" r="1.3"></circle>
                    <circle class="mascot-ide-led-green" cx="30.5" cy="35.6" r="1.3"></circle>
                </g>
                <g v-else-if="isBrutal" class="mascot-brutal-details">
                    <line class="mascot-brutal-seam" x1="12" y1="33" x2="40" y2="33"></line>
                    <circle class="mascot-brutal-rivet" cx="22.5" cy="36.3" r="1.25"></circle>
                    <circle class="mascot-brutal-rivet" cx="29.5" cy="36.3" r="1.25"></circle>
                </g>
                <g v-else class="mascot-belly-dots">
                    <circle cx="22.2" cy="35.8" r="1.05"></circle>
                    <circle cx="26" cy="35.8" r="1.05"></circle>
                    <circle cx="29.8" cy="35.8" r="1.05"></circle>
                </g>
            </g>
        </svg>
    </span>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';

import type { AppearanceMode, InterfaceStyle } from '../../themes/contract';
import type { DockSide } from '../utils/floatingActionsPosition';

const props = withDefaults(defineProps<{
    skin?: InterfaceStyle;
    mode?: AppearanceMode;
    side?: DockSide;
    hovered?: boolean;
    dragging?: boolean;
    landing?: boolean;
}>(), {
    skin: 'default',
    mode: 'light',
    side: 'right',
    hovered: false,
    dragging: false,
    landing: false,
});

// 使用组件级唯一前缀，避免多个实例复用相同的 SVG 渐变与裁剪 ID。
const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
const bodyGradId = `mascot-body-grad-${uid}`;
const visorGradId = `mascot-visor-grad-${uid}`;
const sheenClipId = `mascot-sheen-clip-${uid}`;

const isPaper = computed(() => props.skin === 'paper');
const isGlass = computed(() => props.skin === 'glass');
const isBrutal = computed(() => props.skin === 'brutal');
const isIde = computed(() => props.skin === 'ide');
const bodyRadius = computed(() => (props.skin === 'brutal' ? 5.5 : props.skin === 'ide' ? 6 : 9.5));
const visorRadius = computed(() => (props.skin === 'brutal' ? 3.5 : props.skin === 'ide' ? 3.5 : 5.5));
const expression = computed(() => (props.dragging ? 'dragging' : props.hovered ? 'hovered' : 'idle'));
</script>

<style scoped>
@layer dialogs {
    .mascot-stage {
        --mascot-body-top: #4da1ff;
        --mascot-body-mid: #2a7be4;
        --mascot-body-bottom: #1a62b8;
        --mascot-stroke: #154e96;
        --mascot-stroke-width: 1.3;
        --mascot-visor-top: #152238;
        --mascot-visor-bottom: #0f172a;
        --mascot-eye: #ffffff;
        --mascot-glint: rgba(255, 255, 255, 0.9);
        --mascot-brace: #1d6fcc;
        --mascot-antenna: #3b8df5;
        --mascot-cheek: #ff98b7;
        --mascot-foot: #154e96;
        --mascot-dots: rgba(255, 255, 255, 0.56);
        --mascot-shadow-fill: rgba(15, 23, 42, 0.18);
        --mascot-svg-filter: drop-shadow(0 3px 6px rgba(15, 23, 42, 0.16));
        position: relative;
        display: block;
        width: 52px;
        height: 52px;
    }

    .mascot-stage[data-skin="default"][data-mode="dark"] {
        --mascot-body-top: #8ec8ff;
        --mascot-body-mid: #5aa4f5;
        --mascot-body-bottom: #357cd4;
        --mascot-stroke: #265ca8;
        --mascot-visor-top: #101b2e;
        --mascot-visor-bottom: #0b1220;
        --mascot-brace: #79bbff;
        --mascot-antenna: #8ec8ff;
        --mascot-cheek: #ff9cb8;
        --mascot-foot: #265ca8;
        --mascot-shadow-fill: rgba(0, 0, 0, 0.36);
        --mascot-svg-filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.38));
    }

    .mascot-stage[data-skin="glass"][data-mode="light"] {
        --mascot-body-top: rgba(255, 255, 255, 0.84);
        --mascot-body-mid: rgba(220, 236, 255, 0.62);
        --mascot-body-bottom: rgba(154, 188, 246, 0.56);
        --mascot-stroke: rgba(255, 255, 255, 0.92);
        --mascot-stroke-width: 1.4;
        --mascot-visor-top: rgba(26, 45, 84, 0.82);
        --mascot-visor-bottom: rgba(18, 32, 62, 0.9);
        --mascot-eye: #ebf7ff;
        --mascot-glint: rgba(255, 255, 255, 0.95);
        --mascot-brace: rgba(65, 104, 200, 0.86);
        --mascot-antenna: #6892ee;
        --mascot-cheek: #f7a1c4;
        --mascot-foot: rgba(65, 104, 200, 0.72);
        --mascot-dots: rgba(48, 78, 146, 0.48);
        --mascot-shadow-fill: rgba(65, 104, 200, 0.18);
        --mascot-svg-filter: drop-shadow(0 4px 10px rgba(65, 104, 200, 0.24));
    }

    .mascot-stage[data-skin="glass"][data-mode="dark"] {
        --mascot-body-top: rgba(186, 214, 255, 0.34);
        --mascot-body-mid: rgba(102, 138, 202, 0.28);
        --mascot-body-bottom: rgba(52, 82, 138, 0.4);
        --mascot-stroke: rgba(210, 230, 255, 0.62);
        --mascot-stroke-width: 1.4;
        --mascot-visor-top: rgba(12, 22, 42, 0.78);
        --mascot-visor-bottom: rgba(8, 16, 32, 0.88);
        --mascot-eye: #cfe8ff;
        --mascot-glint: rgba(255, 255, 255, 0.92);
        --mascot-brace: rgba(169, 193, 255, 0.92);
        --mascot-antenna: #a9c1ff;
        --mascot-cheek: #f7a1c4;
        --mascot-foot: rgba(130, 164, 236, 0.68);
        --mascot-dots: rgba(218, 234, 255, 0.56);
        --mascot-shadow-fill: rgba(4, 12, 28, 0.45);
        --mascot-svg-filter: drop-shadow(0 4px 12px rgba(4, 12, 28, 0.48));
    }

    .mascot-stage[data-skin="ide"][data-mode="light"] {
        --mascot-body-top: #eceff4;
        --mascot-body-mid: #dce2ec;
        --mascot-body-bottom: #c8d1df;
        --mascot-stroke: #5f6e85;
        --mascot-visor-top: #141923;
        --mascot-visor-bottom: #0d1117;
        --mascot-eye: #38bdf8;
        --mascot-glint: rgba(224, 247, 255, 0.92);
        --mascot-brace: #0066b8;
        --mascot-antenna: #0066b8;
        --mascot-cheek: #fb7185;
        --mascot-foot: #4b5568;
        --mascot-shadow-fill: rgba(15, 23, 42, 0.16);
        --mascot-svg-filter: drop-shadow(0 2px 5px rgba(15, 23, 42, 0.15));
    }

    .mascot-stage[data-skin="ide"][data-mode="dark"] {
        --mascot-body-top: #3d434d;
        --mascot-body-mid: #2e333b;
        --mascot-body-bottom: #23272e;
        --mascot-stroke: #647082;
        --mascot-visor-top: #0e131b;
        --mascot-visor-bottom: #090c11;
        --mascot-eye: #4ade80;
        --mascot-glint: rgba(220, 252, 231, 0.92);
        --mascot-brace: #56b6f7;
        --mascot-antenna: #56b6f7;
        --mascot-cheek: #fb7185;
        --mascot-foot: #535c6b;
        --mascot-shadow-fill: rgba(0, 0, 0, 0.36);
        --mascot-svg-filter: drop-shadow(0 3px 8px rgba(0, 0, 0, 0.38));
    }

    .mascot-stage[data-skin="paper"][data-mode="light"] {
        --mascot-body-top: #fffdf7;
        --mascot-body-mid: #f8f1e3;
        --mascot-body-bottom: #efe3cc;
        --mascot-stroke: #6f4a2b;
        --mascot-stroke-width: 1.5;
        --mascot-eye: #3d2b1f;
        --mascot-glint: #fffcf5;
        --mascot-brace: #805735;
        --mascot-antenna: #a65a38;
        --mascot-cheek: #e5957a;
        --mascot-foot: #6f4a2b;
        --mascot-dots: rgba(128, 87, 53, 0.65);
        --mascot-shadow-fill: rgba(61, 57, 49, 0.14);
        --mascot-svg-filter: drop-shadow(0 2px 5px rgba(61, 57, 49, 0.14));
    }

    .mascot-stage[data-skin="paper"][data-mode="dark"] {
        --mascot-body-top: #433a2f;
        --mascot-body-mid: #352e25;
        --mascot-body-bottom: #2a241c;
        --mascot-stroke: #d7b88c;
        --mascot-stroke-width: 1.5;
        --mascot-eye: #f7ecd8;
        --mascot-glint: #fff6e6;
        --mascot-brace: #d7b88c;
        --mascot-antenna: #e0b482;
        --mascot-cheek: #df8c76;
        --mascot-foot: #a68b67;
        --mascot-dots: rgba(215, 184, 140, 0.72);
        --mascot-shadow-fill: rgba(0, 0, 0, 0.32);
        --mascot-svg-filter: drop-shadow(0 3px 8px rgba(0, 0, 0, 0.34));
    }

    .mascot-stage[data-skin="brutal"][data-mode="light"] {
        --mascot-body-top: #a8d5ba;
        --mascot-body-mid: #a8d5ba;
        --mascot-body-bottom: #a8d5ba;
        --mascot-stroke: #1f1f1d;
        --mascot-stroke-width: 2.2;
        --mascot-visor-top: #ffffff;
        --mascot-visor-bottom: #ffffff;
        --mascot-eye: #1f1f1d;
        --mascot-glint: #ffffff;
        --mascot-brace: #1f1f1d;
        --mascot-brutal-brace-shadow: #a8d5ba;
        --mascot-antenna: #f2d583;
        --mascot-cheek: #f47a6a;
        --mascot-foot: #1f1f1d;
        --mascot-brutal-band-fill: #f2d583;
        --mascot-brutal-shadow-fill: #1f1f1d;
        --mascot-svg-filter: none;
    }

    .mascot-stage[data-skin="brutal"][data-mode="dark"] {
        --mascot-body-top: #8fd4ae;
        --mascot-body-mid: #8fd4ae;
        --mascot-body-bottom: #8fd4ae;
        --mascot-stroke: #d8d2c3;
        --mascot-stroke-width: 2.1;
        --mascot-visor-top: #1d1d1a;
        --mascot-visor-bottom: #1d1d1a;
        --mascot-eye: #f2efe7;
        --mascot-glint: #ffffff;
        --mascot-brace: #e6c66f;
        --mascot-brutal-brace-shadow: #5b574d;
        --mascot-antenna: #e6c66f;
        --mascot-cheek: #f59e93;
        --mascot-foot: #d8d2c3;
        --mascot-brutal-band-fill: #e6c66f;
        --mascot-brutal-shadow-fill: #5b574d;
        --mascot-svg-filter: none;
    }

    .mascot-glass-backdrop {
        position: absolute;
        left: 12px;
        top: 12.5px;
        width: 28px;
        height: 27px;
        border-radius: 9.5px;
        background: rgba(255, 255, 255, 0.14);
        -webkit-backdrop-filter: blur(8px) saturate(1.35);
        backdrop-filter: blur(8px) saturate(1.35);
        pointer-events: none;
        transform-origin: center bottom;
        transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .floating-mascot {
        position: relative;
        z-index: 1;
        display: block;
        width: 52px;
        height: 52px;
        overflow: visible;
        filter: var(--mascot-svg-filter);
    }

    .mascot-shadow {
        fill: var(--mascot-shadow-fill);
        transform-box: fill-box;
        transform-origin: center;
        transition: transform 180ms ease, opacity 180ms ease;
    }

    .mascot-figure {
        transform-box: fill-box;
        transform-origin: center bottom;
        transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .mascot-brutal-shadow {
        fill: var(--mascot-brutal-shadow-fill, #1f1f1d);
    }

    .mascot-paper-ribbon {
        fill: var(--mascot-antenna);
        stroke: var(--mascot-stroke);
        stroke-width: 1.25;
        stroke-linejoin: round;
    }

    .mascot-antenna-stem {
        stroke: var(--mascot-stroke);
        stroke-width: 2.2;
        stroke-linecap: round;
    }

    .mascot-antenna-halo {
        fill: color-mix(in srgb, var(--mascot-antenna) 38%, transparent);
        transform-box: fill-box;
        transform-origin: center;
        animation: json-mascot-halo 3.6s ease-in-out infinite;
    }

    .mascot-antenna-tip {
        fill: var(--mascot-antenna);
        stroke: var(--mascot-stroke);
        stroke-width: 1.1;
    }

    .mascot-glint {
        fill: rgba(255, 255, 255, 0.88);
    }

    .mascot-foot {
        fill: var(--mascot-foot);
        transform-box: fill-box;
        transform-origin: center top;
        transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .mascot-brace-group {
        transform-box: fill-box;
        transform-origin: center;
        transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .mascot-brace-shadow {
        fill: none;
        stroke: var(--mascot-brutal-brace-shadow, transparent);
        stroke-width: 2.5;
        stroke-linecap: round;
        stroke-linejoin: round;
    }

    .mascot-brace {
        fill: none;
        stroke: var(--mascot-brace);
        stroke-width: 2.5;
        stroke-linecap: round;
        stroke-linejoin: round;
    }

    .mascot-body {
        stroke: var(--mascot-stroke);
        stroke-width: var(--mascot-stroke-width);
    }

    .mascot-glass-streak {
        fill: rgba(255, 255, 255, 0.44);
    }

    .mascot-glass-streak--thin {
        fill: rgba(255, 255, 255, 0.24);
    }

    .mascot-glass-rim {
        fill: none;
        stroke: rgba(255, 255, 255, 0.65);
        stroke-width: 1;
    }

    .mascot-paper-frame {
        fill: none;
        stroke: color-mix(in srgb, var(--mascot-stroke) 28%, transparent);
        stroke-width: 1;
        stroke-dasharray: 2 1.8;
    }

    .mascot-ide-bezel {
        fill: rgba(255, 255, 255, 0.42);
    }

    .mascot-brutal-band {
        fill: var(--mascot-brutal-band-fill, #f2d583);
    }

    .mascot-gloss {
        fill: rgba(255, 255, 255, 0.38);
    }

    .mascot-bottom-rim {
        fill: rgba(255, 255, 255, 0.16);
    }

    .mascot-visor {
        stroke: rgba(255, 255, 255, 0.18);
        stroke-width: 0.7;
    }

    .mascot-stage[data-skin="brutal"] .mascot-visor {
        stroke: var(--mascot-stroke);
        stroke-width: 1.4;
    }

    .mascot-stage[data-skin="glass"] .mascot-visor {
        stroke: rgba(255, 255, 255, 0.36);
        stroke-width: 0.85;
    }

    .mascot-face-gaze {
        transform: translateX(-1px);
        transition: transform 180ms ease;
    }

    .mascot-stage.is-left .mascot-face-gaze {
        transform: translateX(1px);
    }

    .mascot-stage:is(.is-hovered, .is-dragging) .mascot-face-gaze {
        transform: translateX(0);
    }

    .mascot-eyes {
        transform-box: fill-box;
        transform-origin: center;
        animation: json-mascot-blink 4.8s ease-in-out infinite;
    }

    .mascot-eye {
        fill: var(--mascot-eye);
    }

    .mascot-eye-glint {
        fill: var(--mascot-glint);
    }

    .mascot-eye-arc {
        fill: none;
        stroke: var(--mascot-eye);
        stroke-width: 1.8;
        stroke-linecap: round;
        stroke-linejoin: round;
    }

    .mascot-cheek {
        fill: var(--mascot-cheek);
        opacity: 0.82;
    }

    .mascot-smile {
        fill: none;
        stroke: var(--mascot-eye);
        stroke-width: 1.55;
        stroke-linecap: round;
    }

    .mascot-mouth-o {
        fill: none;
        stroke: var(--mascot-eye);
        stroke-width: 1.45;
    }

    .mascot-stage[data-skin="paper"] .mascot-eye-glint {
        opacity: 0;
    }

    .mascot-stage[data-skin="glass"] :is(.mascot-eyes, .mascot-eyes-happy, .mascot-eyes-surprised) {
        filter: drop-shadow(0 0 2px rgba(173, 216, 255, 0.65));
    }

    .mascot-ide-led-red {
        fill: #f87171;
    }

    .mascot-ide-led-amber {
        fill: #fbbf24;
    }

    .mascot-ide-led-green {
        fill: #34d399;
    }

    .mascot-brutal-seam {
        stroke: var(--mascot-stroke);
        stroke-width: 1.6;
    }

    .mascot-brutal-rivet {
        fill: var(--mascot-stroke);
    }

    .mascot-belly-dots {
        fill: var(--mascot-dots);
    }

    .mascot-stage.is-hovered :is(.mascot-figure, .mascot-glass-backdrop) {
        transform: translateY(-3px) scale(1.06);
    }

    .mascot-stage.is-hovered .mascot-shadow {
        opacity: 0.68;
        transform: scaleX(0.82);
    }

    .mascot-stage.is-hovered .mascot-brace-group-left {
        transform: translateX(-1.6px) rotate(-6deg);
    }

    .mascot-stage.is-hovered .mascot-brace-group-right {
        transform: translateX(1.6px) rotate(6deg);
    }

    .mascot-stage.is-dragging :is(.mascot-figure, .mascot-glass-backdrop) {
        transform: translateY(-3px) rotate(-7deg) scale(1.08);
    }

    .mascot-stage.is-dragging .mascot-shadow {
        opacity: 0.48;
        transform: scaleX(0.72);
    }

    .mascot-stage.is-dragging .mascot-foot-left {
        transform: rotate(10deg);
    }

    .mascot-stage.is-dragging .mascot-foot-right {
        transform: rotate(-10deg);
    }

    .mascot-stage.is-dragging .mascot-brace-group-left {
        transform: rotate(-8deg);
    }

    .mascot-stage.is-dragging .mascot-brace-group-right {
        transform: rotate(8deg);
    }

    .mascot-stage.is-landing :is(.mascot-figure, .mascot-glass-backdrop) {
        animation: json-mascot-land 380ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    @keyframes json-mascot-blink {
        0%, 92%, 100% {
            transform: scaleY(1);
        }

        96% {
            transform: scaleY(0.12);
        }
    }

    @keyframes json-mascot-halo {
        0%, 100% {
            opacity: 0.55;
            transform: scale(0.9);
        }

        50% {
            opacity: 0.92;
            transform: scale(1.22);
        }
    }

    @keyframes json-mascot-land {
        0% {
            transform: translateY(-2px) scale(1, 1);
        }

        30% {
            transform: translateY(2px) scale(1.11, 0.89);
        }

        62% {
            transform: translateY(-2px) scale(0.95, 1.06);
        }

        84% {
            transform: translateY(0.5px) scale(1.02, 0.98);
        }

        100% {
            transform: translateY(0) scale(1, 1);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .mascot-glass-backdrop,
        .mascot-figure,
        .mascot-shadow,
        .mascot-foot,
        .mascot-brace-group,
        .mascot-face-gaze {
            transition: none;
        }

        .mascot-eyes,
        .mascot-antenna-halo,
        .mascot-stage.is-landing :is(.mascot-figure, .mascot-glass-backdrop) {
            animation: none;
        }
    }
}
</style>
