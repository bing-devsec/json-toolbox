import { ref } from 'vue';

export const USAGE_TIPS_COUNT = 5;

export interface UseJsonToolTipsOptions {
    tipCount: number;
}

const normalizeIndex = (index: number, count: number): number => {
    if (count <= 0 || !Number.isFinite(index)) return 0;
    const truncated = Math.trunc(index);
    return ((truncated % count) + count) % count;
};

/**
 * 管理「实用小技巧」轮播弹窗的手动打开、关闭与页码切换状态。
 */
export const useJsonToolTips = (options: UseJsonToolTipsOptions) => {
    const tipCount = Math.max(1, options.tipCount);
    const visible = ref(false);
    const activeIndex = ref(0);

    const goToTip = (index: number) => {
        activeIndex.value = normalizeIndex(index, tipCount);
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

    const openTipsManual = () => {
        activeIndex.value = 0;
        visible.value = true;
    };

    return {
        visible,
        activeIndex,
        closeTips,
        prevTip,
        nextTip,
        goToTip,
        openTipsManual,
    };
};
