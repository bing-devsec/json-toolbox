import { computed, onMounted, ref, watch, type Ref } from 'vue';

export const USAGE_TIPS_COUNT = 5;
export const TIPS_DISMISSED_STORAGE_KEY = 'json-tool:tips-dismissed:v1';
export const TIPS_NEXT_INDEX_STORAGE_KEY = 'json-tool:tips-next-index:v1';

export interface UseJsonToolTipsOptions {
    tipCount: number;
    editorsInitialized: Readonly<Ref<boolean>>;
    isDiffMode: Readonly<Ref<boolean>>;
    isInputDragActive: Readonly<Ref<boolean>>;
    inputHasContent: Readonly<Ref<boolean>>;
    unavailable: Readonly<Ref<boolean>>;
    suppressAutomaticPopup?: Readonly<Ref<boolean>>;
}

const normalizeIndex = (index: number, count: number): number => {
    if (count <= 0 || !Number.isFinite(index)) return 0;
    const truncated = Math.trunc(index);
    return ((truncated % count) + count) % count;
};

const readStoredNextIndex = (count: number): number => {
    try {
        const raw = localStorage.getItem(TIPS_NEXT_INDEX_STORAGE_KEY);
        if (!raw) return 0;
        const parsed = Number.parseInt(raw, 10);
        return Number.isFinite(parsed) && parsed >= 0 ? normalizeIndex(parsed, count) : 0;
    } catch {
        return 0;
    }
};

const writeStoredNextIndex = (index: number) => {
    try {
        localStorage.setItem(TIPS_NEXT_INDEX_STORAGE_KEY, String(index));
    } catch {
        /* 浏览器存储不可用时静默忽略 */
    }
};

/**
 * 管理「实用小技巧」轮播弹窗的展示时机、不再提示持久化及顺延轮播索引。
 * 编辑器就绪且满足空编辑区自动弹出条件时，按顺序自动展示下一条技巧。
 */
export const useJsonToolTips = (options: UseJsonToolTipsOptions) => {
    const tipCount = Math.max(1, options.tipCount);
    const mounted = ref(false);
    const dismissed = ref(true);
    const autoTriggered = ref(false);
    const visible = ref(false);
    const activeIndex = ref(0);
    let storedNextIndex = 0;

    const persistNextAfter = (currentIndex: number) => {
        const nextIndex = normalizeIndex(currentIndex + 1, tipCount);
        storedNextIndex = nextIndex;
        writeStoredNextIndex(nextIndex);
    };

    const canAutoOpen = computed(
        () =>
            mounted.value &&
            !dismissed.value &&
            !autoTriggered.value &&
            options.editorsInitialized.value &&
            !options.isDiffMode.value &&
            !options.isInputDragActive.value &&
            !options.inputHasContent.value &&
            !options.unavailable.value &&
            !options.suppressAutomaticPopup?.value,
    );

    watch(
        canAutoOpen,
        (ready) => {
            if (!ready) return;
            autoTriggered.value = true;
            const current = normalizeIndex(storedNextIndex, tipCount);
            activeIndex.value = current;
            visible.value = true;
            persistNextAfter(current);
        },
        { immediate: true },
    );

    const goToTip = (index: number) => {
        const next = normalizeIndex(index, tipCount);
        activeIndex.value = next;
        persistNextAfter(next);
    };

    const prevTip = () => {
        goToTip(activeIndex.value - 1);
    };

    const nextTip = () => {
        goToTip(activeIndex.value + 1);
    };

    const closeTips = () => {
        visible.value = false;
    };

    const dismissTipsForever = () => {
        dismissed.value = true;
        visible.value = false;
        try {
            localStorage.setItem(TIPS_DISMISSED_STORAGE_KEY, '1');
        } catch {
            /* 浏览器存储不可用时静默忽略 */
        }
    };

    const restoreTipsAutoShow = () => {
        dismissed.value = false;
        try {
            localStorage.removeItem(TIPS_DISMISSED_STORAGE_KEY);
        } catch {
            /* 浏览器存储不可用时静默忽略 */
        }
    };

    const openTipsManual = () => {
        autoTriggered.value = true;
        activeIndex.value = 0;
        visible.value = true;
    };

    onMounted(() => {
        try {
            dismissed.value = localStorage.getItem(TIPS_DISMISSED_STORAGE_KEY) === '1';
            storedNextIndex = readStoredNextIndex(tipCount);
            mounted.value = true;
        } catch {
            dismissed.value = true;
            mounted.value = false;
        }
    });

    return {
        visible,
        dismissed,
        activeIndex,
        closeTips,
        prevTip,
        nextTip,
        goToTip,
        dismissTipsForever,
        restoreTipsAutoShow,
        openTipsManual,
    };
};
