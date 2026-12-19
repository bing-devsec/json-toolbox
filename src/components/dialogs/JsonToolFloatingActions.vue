<template>
    <div
        ref="root"
        class="floating-actions"
        :class="{ 'is-dragging': dragging, 'is-left': position.side === 'left', 'is-ready': ready, 'is-open': open }"
        :style="rootStyle">
        <button
            ref="trigger"
            type="button"
            class="floating-trigger"
            :aria-expanded="open"
            :aria-label="txt.title"
            :inert="open"
            :tabindex="open ? -1 : 0"
            aria-controls="json-tool-floating-panel"
            :aria-description="txt.dragHint"
            @pointerenter="hovered = true"
            @pointerleave="hovered = false"
            @focus="hovered = true"
            @blur="hovered = false"
            @click="togglePanel"
            @pointerdown="startDrag"
            @pointermove="moveDrag"
            @pointerup="finishDrag"
            @pointercancel="cancelDrag"
            @lostpointercapture="cancelDrag">
            <JsonToolFloatingMascot
                :skin="props.interfaceStyle"
                :mode="props.themeMode"
                :side="position.side"
                :hovered="hovered && !open"
                :dragging="dragging"
                :landing="landing">
            </JsonToolFloatingMascot>
        </button>

        <span class="floating-hint" :class="{ 'is-visible': hovered && !open && !dragging }" aria-hidden="true">{{ txt.title }}</span>

        <section id="json-tool-floating-panel" ref="panel" class="floating-panel" :aria-label="txt.title" :inert="!open" tabindex="-1">
            <button type="button" class="floating-action" @click="openTips">
                <svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.3 1.5 1.5 2.4h4.6c.2-.9.8-1.8 1.5-2.4A6 6 0 0 0 12 3Z"></path></svg>
                <span class="action-copy"><strong>{{ txt.tips }}</strong><small>{{ txt.tipsHint }}</small></span>
                <span class="action-arrow" aria-hidden="true">›</span>
            </button>
            <a class="floating-action" :href="REVIEW_STORE_URL" target="_blank" rel="noopener noreferrer" @click="closePanel()">
                <svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15a2 2 0 0 1-2 2H9l-5 4V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2Z"></path><path d="M8 8h8M8 12h5"></path></svg>
                <span class="action-copy"><strong>{{ txt.feedback }}</strong><small>{{ txt.feedbackHint }}</small></span>
                <svg class="action-icon action-trailing" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M10 4H4v16h16v-6"></path></svg>
            </a>
        </section>
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import type { AppearanceMode, InterfaceStyle } from '../../themes/contract';
import { clampPosition, DEFAULT_FLOATING_ACTIONS_POSITION, FLOATING_ACTIONS_HORIZONTAL_MARGIN, FLOATING_ACTIONS_STORAGE_KEY, FLOATING_ACTIONS_VERTICAL_MARGIN, getDockedPosition, getExpandedPosition, getReleasedPosition, restoreFloatingActionsPosition } from '../utils/floatingActionsPosition';
import { getFloatingActionsTxt } from '../utils/i18n/floatingActions';

import JsonToolFloatingMascot from './JsonToolFloatingMascot.vue';

const props = defineProps<{ locale?: 'zh' | 'en'; dialogOpen?: boolean; interfaceStyle?: InterfaceStyle; themeMode?: AppearanceMode }>();
const emit = defineEmits<{ tips: [] }>();
const REVIEW_STORE_URL = 'https://chromewebstore.google.com/detail/json-%E5%B7%A5%E5%85%B7%E7%AE%B1/gjodfccabjefjicpjbbhfkgkddapafbh/reviews';
const txt = computed(() => getFloatingActionsTxt(props.locale));

const root = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const open = ref(false);
const dragging = ref(false);
const hovered = ref(false);
const landing = ref(false);
const ready = ref(false);
const readInitialPosition = () => {
    if (typeof window === 'undefined') return { ...DEFAULT_FLOATING_ACTIONS_POSITION };
    try {
        return restoreFloatingActionsPosition(localStorage.getItem(FLOATING_ACTIONS_STORAGE_KEY));
    } catch {
        return { ...DEFAULT_FLOATING_ACTIONS_POSITION };
    }
};

const position = ref(readInitialPosition());
const viewport = ref(typeof window !== 'undefined' ? { width: window.innerWidth, height: window.innerHeight } : { width: 0, height: 0 });
const ICON_SIZE = 52;
const PANEL_WIDTH = 280;
const panelHeight = ref(120);
const dragPosition = ref({ x: 0, y: 0 });
const docked = computed(() => getDockedPosition(position.value, viewport.value.width, viewport.value.height, ICON_SIZE, ICON_SIZE));
const current = computed(() => dragging.value ? dragPosition.value : docked.value);
const expanded = computed(() => getExpandedPosition(docked.value, position.value.side, viewport.value.height, ICON_SIZE, PANEL_WIDTH, panelHeight.value));
const rootStyle = computed(() => {
    const point = open.value ? expanded.value : current.value;
    return {
        '--floating-actions-vertical-margin': `${FLOATING_ACTIONS_VERTICAL_MARGIN}px`,
        transform: `translate3d(${point.x}px, ${point.y}px, 0)`,
        width: `${open.value ? PANEL_WIDTH : ICON_SIZE}px`,
        height: `${open.value ? panelHeight.value : ICON_SIZE}px`,
        visibility: viewport.value.width ? 'visible' as const : 'hidden' as const,
    };
});

let pointer: { id: number; startX: number; startY: number; x: number; y: number } | undefined;
let suppressClick = false;
let suppressTimer: ReturnType<typeof setTimeout> | undefined;
let landingTimer: ReturnType<typeof setTimeout> | undefined;
let readyFrame = 0;

function measure() {
    viewport.value = { width: window.innerWidth, height: window.innerHeight };
    if (panel.value) panelHeight.value = panel.value.offsetHeight + 2;
}

function persistPosition() {
    try {
        localStorage.setItem(FLOATING_ACTIONS_STORAGE_KEY, JSON.stringify(position.value));
    } catch {
        // 存储不可用时忽略持久化错误。
    }
}

function closePanel(restoreFocus = false) {
    // 在面板变为 inert 之前释放焦点（包含关闭动画期间）。
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && panel.value?.contains(activeElement)) activeElement.blur();
    open.value = false;
    if (restoreFocus) void nextTick(() => {
        if (!open.value && !props.dialogOpen) trigger.value?.focus({ preventScroll: true });
    });
}

function togglePanel() {
    if (suppressClick) { suppressClick = false; return; }
    if (props.dialogOpen) return;
    if (open.value) { closePanel(true); return; }
    trigger.value?.blur();
    hovered.value = false;
    open.value = true;
    void nextTick(() => {
        if (!open.value || props.dialogOpen) return;
        measure();
        panel.value?.focus({ preventScroll: true });
    });
}

async function openTips() {
    closePanel();
    await nextTick();
    // 在将焦点移交到使用技巧弹窗前，为对话框提供一个可见的返回焦点目标。
    if (!open.value && !props.dialogOpen) trigger.value?.focus({ preventScroll: true });
    emit('tips');
}

function startDrag(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    clearTimeout(suppressTimer);
    suppressClick = false;
    pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, ...docked.value };
    trigger.value?.setPointerCapture(event.pointerId);
}

function moveDrag(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.startX, dy = event.clientY - pointer.startY;
    if (!dragging.value && Math.hypot(dx, dy) < 6) return;
    dragging.value = true;
    suppressClick = true;
    closePanel();
    dragPosition.value = {
        x: clampPosition(pointer.x + dx, viewport.value.width - ICON_SIZE, FLOATING_ACTIONS_HORIZONTAL_MARGIN),
        y: clampPosition(pointer.y + dy, viewport.value.height - ICON_SIZE, FLOATING_ACTIONS_VERTICAL_MARGIN),
    };
    event.preventDefault();
}

function finishDrag(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.id) return;
    if (dragging.value) {
        position.value = getReleasedPosition(dragPosition.value.x, dragPosition.value.y, viewport.value.width, viewport.value.height, ICON_SIZE, ICON_SIZE);
        persistPosition();
        // 指针释放通常会触发 click 事件；抑制此次触发，同时不吞掉下一次有意的点击。
        suppressTimer = setTimeout(() => { suppressClick = false; }, 0);
        // 触发一次轻量落地回弹，强化拖动贴边后的实体触感。
        landing.value = false;
        clearTimeout(landingTimer);
        void nextTick(() => {
            landing.value = true;
            landingTimer = setTimeout(() => { landing.value = false; }, 380);
        });
    }
    pointer = undefined;
    dragging.value = false;
    if (trigger.value?.hasPointerCapture(event.pointerId)) trigger.value.releasePointerCapture(event.pointerId);
}

function cancelDrag() {
    if (!pointer) return;
    pointer = undefined;
    dragging.value = false;
    suppressTimer = setTimeout(() => { suppressClick = false; }, 0);
}

function handleOutside(event: PointerEvent) {
    if (open.value && !root.value?.contains(event.target as Node)) closePanel();
}

function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open.value) {
        event.preventDefault();
        event.stopPropagation();
        closePanel(true);
    }
}

function handleFocusOut(event: FocusEvent) {
    if (event.relatedTarget instanceof Node && !root.value?.contains(event.relatedTarget)) closePanel();
}

watch(() => props.locale, () => { void nextTick(measure); });
watch(() => props.dialogOpen, visible => { if (visible) closePanel(); });
onMounted(() => {
    measure();
    // 需等待首帧在目标停靠位置实际绘制完成后再开启位移过渡，避免刷新时从左上角飞入。
    readyFrame = requestAnimationFrame(() => {
        readyFrame = requestAnimationFrame(() => { ready.value = true; });
    });
    window.addEventListener('resize', measure);
    document.addEventListener('pointerdown', handleOutside, true);
    document.addEventListener('keydown', handleKeydown);
    root.value?.addEventListener('focusout', handleFocusOut);
});
onBeforeUnmount(() => {
    clearTimeout(suppressTimer);
    clearTimeout(landingTimer);
    cancelAnimationFrame(readyFrame);
    window.removeEventListener('resize', measure);
    document.removeEventListener('pointerdown', handleOutside, true);
    document.removeEventListener('keydown', handleKeydown);
    root.value?.removeEventListener('focusout', handleFocusOut);
});
</script>

<style scoped>
@layer dialogs {
    .floating-actions {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 1600;
        box-sizing: border-box;
        overflow: visible;
        font-size: 14px;
        border: 1px solid transparent;
        border-radius: var(--theme-radius, 4px);
        background: transparent;
        color: var(--json-tool-text);
        box-shadow: none;
        -webkit-backdrop-filter: none;
        backdrop-filter: none;
    }

    .floating-actions.is-ready {
        transition: transform 220ms cubic-bezier(0.2, 0.7, 0.2, 1), width 220ms cubic-bezier(0.2, 0.7, 0.2, 1), height 220ms cubic-bezier(0.2, 0.7, 0.2, 1), box-shadow 220ms ease, background-color 180ms ease, border-color 180ms ease;
    }

    .floating-actions.is-open {
        overflow: hidden;
        border-color: var(--json-tool-floating-border, var(--json-tool-border));
        background: var(--json-tool-floating-open-bg, var(--json-tool-surface));
        box-shadow: var(--json-tool-floating-open-shadow);
        -webkit-backdrop-filter: var(--json-tool-floating-backdrop, none);
        backdrop-filter: var(--json-tool-floating-backdrop, none);
    }

    .floating-actions.is-dragging {
        border-color: transparent;
        transition: none;
    }

    .floating-trigger {
        position: absolute;
        top: 50%;
        right: 0;
        display: grid;
        place-items: center;
        width: 100%;
        height: 100%;
        padding: 0;
        border: 0;
        border-radius: max(0px, calc(var(--theme-radius, 4px) - 1px));
        background: transparent;
        color: var(--json-tool-floating-accent);
        opacity: 1;
        transform: translateY(-50%);
        cursor: grab;
        touch-action: none;
        user-select: none;
        transition: opacity 100ms ease 100ms;
    }

    .is-left .floating-trigger {
        right: auto;
        left: 0;
    }

    .is-open .floating-trigger {
        visibility: hidden;
        opacity: 0;
        pointer-events: none;
        transition: none;
    }

    .is-dragging .floating-trigger {
        cursor: grabbing;
    }

    .floating-hint {
        position: absolute;
        top: 50%;
        right: calc(100% + 10px);
        visibility: hidden;
        padding: 5px 10px;
        font-size: 12px;
        font-weight: 500;
        line-height: 1.3;
        white-space: nowrap;
        border: 1px solid var(--json-tool-floating-border, var(--json-tool-border));
        border-radius: var(--theme-radius, 6px);
        background: var(--json-tool-floating-open-bg, var(--json-tool-surface));
        color: var(--json-tool-text);
        box-shadow: var(--json-tool-floating-open-shadow);
        -webkit-backdrop-filter: var(--json-tool-floating-backdrop, none);
        backdrop-filter: var(--json-tool-floating-backdrop, none);
        opacity: 0;
        transform: translateY(-50%) translateX(4px);
        pointer-events: none;
        transition: opacity 150ms ease, transform 150ms ease, visibility 0s linear 150ms;
    }

    .is-left .floating-hint {
        right: auto;
        left: calc(100% + 10px);
        transform: translateY(-50%) translateX(-4px);
    }

    .floating-hint.is-visible {
        visibility: visible;
        opacity: 1;
        transform: translateY(-50%) translateX(0);
        transition: opacity 160ms ease 140ms, transform 160ms cubic-bezier(0.22, 1, 0.36, 1) 140ms, visibility 0s linear 140ms;
    }

    .action-icon {
        flex: 0 0 auto;
        width: 20px;
        height: 20px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.7;
        stroke-linecap: round;
        stroke-linejoin: round;
    }

    .floating-panel {
        position: absolute;
        top: 0;
        left: 0;
        visibility: hidden;
        width: 278px;
        max-height: calc(100vh - var(--floating-actions-vertical-margin) - var(--floating-actions-vertical-margin) - 2px);
        overflow-y: auto;
        box-sizing: border-box;
        padding: 12px;
        opacity: 0;
        outline: none;
        pointer-events: none;
        transition: opacity 80ms ease, visibility 0s linear 220ms;
    }

    .is-open .floating-panel {
        visibility: visible;
        opacity: 1;
        pointer-events: auto;
        transition: opacity 160ms ease 30ms;
    }

    .floating-action {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        box-sizing: border-box;
        padding: 12px 10px;
        text-align: left;
        text-decoration: none;
        font: inherit;
        border: 0;
        border-radius: max(0px, calc(var(--theme-radius, 4px) - 1px));
        background: transparent;
        color: var(--json-tool-text);
        cursor: pointer;
    }

    /* 菜单行共享外壳平面；通用主题按钮材质不适用于此处。 */
    .floating-action:hover {
        background: var(--json-tool-archive-hover);
    }

    .floating-action:active {
        background: var(--json-tool-archive-active);
    }

    .floating-action:active :is(.action-copy small, .action-arrow) {
        color: inherit;
    }

    .action-copy {
        flex: 1;
        min-width: 0;
    }

    .action-copy strong {
        display: block;
        font-size: 14px;
        font-weight: 600;
    }

    .action-copy small {
        display: block;
        margin-top: 4px;
        font-size: 12px;
        line-height: 1.5;
        color: var(--json-tool-text-muted);
    }

    .action-trailing {
        width: 16px;
        height: 16px;
    }

    .action-arrow {
        font-size: 22px;
        color: var(--json-tool-text-muted);
    }

    @media (prefers-reduced-motion: reduce) {
        .floating-actions.is-ready,
        .floating-trigger,
        .floating-hint,
        .floating-hint.is-visible,
        .floating-panel,
        .is-open .floating-panel {
            transition: none;
        }
    }

    @media (max-width: 900px) {
        .floating-actions {
            display: none;
        }
    }
}

@layer roles {
    /* 在通用主题按钮焦点规则之上，保持链接与按钮的焦点样式一致。 */
    .floating-actions :is(button.floating-trigger, button.floating-action, a.floating-action):focus-visible {
        outline: 2px solid var(--json-tool-floating-accent);
        outline-offset: -3px;
    }

    .floating-actions button.floating-trigger:focus-visible {
        border-radius: 14px;
        outline-offset: 2px;
    }
}
</style>
