import { nextTick, onBeforeUnmount, ref, watch, type CSSProperties, type Ref } from 'vue';

export interface UseFloatingMenuOptions {
    disabled: () => boolean;
    gap?: number;
    margin?: number;
    minWidth?: number;
    matchTriggerWidth?: boolean;
    align?: 'start' | 'center';
    onAfterOpen?: () => void;
    onCloseRestoreFocus?: () => void;
}

/**
 * 管理轻量浮层菜单（Dropdown / Select）的开关、视口定位、外点关闭与滚动跟随。
 * 纯 DOM 实现，零外部定位库依赖。
 */
export function useFloatingMenu(options: UseFloatingMenuOptions) {
    const gap = options.gap ?? 12;
    const margin = options.margin ?? 8;
    const align = options.align ?? 'start';

    const isOpen = ref(false);
    const rootRef = ref<HTMLElement | null>(null);
    const triggerRef = ref<HTMLElement | null>(null);
    const popperRef = ref<HTMLElement | null>(null);
    const placement = ref<'bottom' | 'top' | 'bottom-start' | 'top-start'>(align === 'center' ? 'bottom' : 'bottom-start');
    const popperStyle = ref<CSSProperties>({});
    const arrowStyle = ref<CSSProperties>({});

    const updatePosition = () => {
        if (!isOpen.value || typeof window === 'undefined') return;
        const triggerEl = triggerRef.value;
        if (!triggerEl) return;

        const rect = triggerEl.getBoundingClientRect();
        const popperRect = popperRef.value?.getBoundingClientRect();
        const matchedWidth = options.matchTriggerWidth ? Math.max(rect.width, options.minWidth ?? 0) : 0;
        const popperWidth = matchedWidth || popperRect?.width || options.minWidth || rect.width;
        const popperHeight = popperRect?.height || 0;

        let top = rect.bottom + gap;
        let vertical: 'bottom' | 'top' = 'bottom';
        if (popperHeight > 0 && top + popperHeight > window.innerHeight - margin && rect.top - gap - popperHeight >= margin) {
            top = rect.top - gap - popperHeight;
            vertical = 'top';
        }
        placement.value = align === 'center' ? vertical : `${vertical}-start`;

        const rawLeft = align === 'center' ? rect.left + (rect.width - popperWidth) / 2 : rect.left;
        const maxLeft = Math.max(margin, window.innerWidth - popperWidth - margin);
        const left = Math.min(Math.max(margin, rawLeft), maxLeft);
        const roundedLeft = Math.round(left);

        const arrowSize = 10;
        const arrowPadding = 12;
        const triggerCenterX = rect.left + rect.width / 2;
        const rawArrowLeft = triggerCenterX - roundedLeft - arrowSize / 2;
        const minArrowLeft = Math.min(arrowPadding, Math.max(0, (popperWidth - arrowSize) / 2));
        const maxArrowLeft = Math.max(minArrowLeft, popperWidth - arrowPadding - arrowSize);
        const arrowLeft = Math.min(Math.max(minArrowLeft, rawArrowLeft), maxArrowLeft);
        arrowStyle.value = { left: `${Math.round(arrowLeft)}px` };

        const nextStyle: CSSProperties = {
            position: 'fixed',
            top: `${Math.round(top)}px`,
            left: `${roundedLeft}px`,
        };
        if (options.matchTriggerWidth) {
            nextStyle.width = `${Math.round(matchedWidth)}px`;
            nextStyle.minWidth = `${Math.round(matchedWidth)}px`;
        }
        popperStyle.value = nextStyle;
    };

    const onPointerDownOutside = (event: PointerEvent) => {
        const target = event.target as Node | null;
        if (!target) return;
        if (rootRef.value?.contains(target) || popperRef.value?.contains(target)) return;
        close(false);
    };

    const onWindowKeydown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close(true);
        }
    };

    const bindListeners = () => {
        if (typeof window === 'undefined') return;
        window.addEventListener('pointerdown', onPointerDownOutside, true);
        window.addEventListener('keydown', onWindowKeydown, true);
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);
    };

    const unbindListeners = () => {
        if (typeof window === 'undefined') return;
        window.removeEventListener('pointerdown', onPointerDownOutside, true);
        window.removeEventListener('keydown', onWindowKeydown, true);
        window.removeEventListener('resize', updatePosition);
        window.removeEventListener('scroll', updatePosition, true);
    };

    const open = () => {
        if (options.disabled() || isOpen.value) return;
        isOpen.value = true;
        bindListeners();
        void nextTick(() => {
            if (!isOpen.value) return;
            updatePosition();
            options.onAfterOpen?.();
        });
    };

    const close = (restoreFocus: boolean = false) => {
        if (!isOpen.value) return;
        isOpen.value = false;
        unbindListeners();
        if (restoreFocus) {
            options.onCloseRestoreFocus?.();
        }
    };

    const toggle = () => {
        if (isOpen.value) close(false);
        else open();
    };

    watch(options.disabled as () => boolean, (disabled) => {
        if (disabled) close(false);
    });

    onBeforeUnmount(() => {
        unbindListeners();
    });

    return {
        isOpen: isOpen as Ref<boolean>,
        rootRef,
        triggerRef,
        popperRef,
        placement,
        popperStyle,
        arrowStyle,
        open,
        close,
        toggle,
        updatePosition,
    };
}
