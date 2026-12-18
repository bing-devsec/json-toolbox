import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    getOverlayScrollbarGeometry as geometry,
    observeViewportTargetContentChanges,
    reconcileViewportTargetScrollbarOverflow,
} from '../src/utils/overlayScrollbarGeometry.ts';

test('large content retains a usable thumb and reaches the last scroll position', () => {
    const result = geometry(120, 1_000_000, 100, 999_880);
    assert.equal(result.length, 24);
    assert.equal(result.position, 76);
    assert.equal(result.position / result.travel * result.maxOffset, 999_880);
});
test('short tracks cannot produce a thumb longer than their rail', () => {
    const result = geometry(20, 1000, 12, 980);
    assert.equal(result.length, 12);
    assert.equal(result.travel, 0);
});
test('empty and nonoverflowing text have finite, stationary geometry', () => {
    for (const [viewport, content, track] of [[0, 0, 0], [120, 80, 100], [120, 120, 100]]) {
        const result = geometry(viewport, content, track, 0);
        assert.equal(result.maxOffset, 0);
        assert.equal(result.position, 0);
        assert.ok(Object.values(result).every(Number.isFinite));
    }
});
test('overscroll offsets stay within the visible rail', () => {
    assert.equal(geometry(100, 1000, 100, -40).position, 0);
    const result = geometry(100, 1000, 100, 2000);
    assert.equal(result.position, result.travel);
});

function createFakeViewportTargetHost({ clientWidth = 108, clientHeight = 800, contentWidth = 108, contentHeight = 350, scrollLeft = 0, scrollTop = 0, hTransform = '', vTransform = '' }) {
    const hBar = { style: { transform: hTransform } };
    const vBar = { style: { transform: vTransform } };
    const parseTranslate = (transform) => {
        const m = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\s*\)/.exec(transform || '');
        return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
    };
    const element = {
        clientWidth,
        clientHeight,
        scrollLeft,
        scrollTop,
        get scrollWidth() {
            const offset = parseTranslate(hBar.style.transform);
            return Math.max(clientWidth, contentWidth, clientWidth + offset.x);
        },
        get scrollHeight() {
            const offset = parseTranslate(vBar.style.transform);
            return Math.max(clientHeight, contentHeight, clientHeight + offset.y);
        },
    };
    let updateCalls = 0;
    let measured = {
        hasOverflow: { x: element.scrollWidth > clientWidth, y: element.scrollHeight > clientHeight },
        overflowEdge: { x: clientWidth, y: clientHeight },
        overflowAmount: { x: Math.max(0, element.scrollWidth - clientWidth), y: Math.max(0, element.scrollHeight - clientHeight) },
    };
    const instance = {
        state: () => measured,
        elements: () => ({ scrollbarHorizontal: { scrollbar: hBar }, scrollbarVertical: { scrollbar: vBar } }),
        update: (force) => {
            assert.equal(force, true);
            updateCalls++;
            const maxX = Math.max(0, element.scrollWidth - clientWidth);
            const maxY = Math.max(0, element.scrollHeight - clientHeight);
            element.scrollLeft = Math.min(element.scrollLeft, maxX);
            element.scrollTop = Math.min(element.scrollTop, maxY);
            measured = {
                hasOverflow: { x: maxX > 0, y: maxY > 0 },
                overflowEdge: { x: clientWidth, y: clientHeight },
                overflowAmount: { x: maxX, y: maxY },
            };
            return true;
        },
    };
    return { element, hBar, vBar, instance, getUpdateCalls: () => updateCalls };
}

test('viewport-target phantom vertical overflow after window expansion triggers re-measurement and clears scrollbar', () => {
    const mock = createFakeViewportTargetHost({
        clientHeight: 800,
        contentHeight: 350,
        scrollTop: 150,
        vTransform: 'translate(0px, 150px)',
    });
    assert.equal(mock.instance.state().hasOverflow.y, true);
    assert.equal(mock.instance.state().overflowAmount.y, 150);

    const reconciled = reconcileViewportTargetScrollbarOverflow(mock.element, mock.instance, {
        sizeChanged: true,
        contentMutation: false,
    });
    assert.equal(reconciled, true);
    assert.equal(mock.getUpdateCalls(), 1);
    assert.equal(mock.vBar.style.transform, '');
    assert.equal(mock.element.scrollHeight, 800);
    assert.equal(mock.instance.state().hasOverflow.y, false);
});

test('viewport-target phantom overflow after content shrinks clears stale vertical scrollbar', () => {
    const mock = createFakeViewportTargetHost({
        clientHeight: 600,
        contentHeight: 280,
        scrollTop: 220,
        vTransform: 'translate(0px, 220px)',
    });
    const reconciled = reconcileViewportTargetScrollbarOverflow(mock.element, mock.instance, {
        sizeChanged: false,
        contentMutation: true,
    });
    assert.equal(reconciled, true);
    assert.equal(mock.getUpdateCalls(), 1);
    assert.equal(mock.instance.state().hasOverflow.y, false);
});

test('viewport-target phantom horizontal overflow after widening triggers re-measurement', () => {
    const mock = createFakeViewportTargetHost({
        clientWidth: 900,
        contentWidth: 500,
        scrollLeft: 120,
        hTransform: 'translate(120px, 0px)',
    });
    const reconciled = reconcileViewportTargetScrollbarOverflow(mock.element, mock.instance, {
        sizeChanged: true,
        contentMutation: false,
    });
    assert.equal(reconciled, true);
    assert.equal(mock.getUpdateCalls(), 1);
    assert.equal(mock.instance.state().hasOverflow.x, false);
});

test('genuine overflow and subpixel jitter preserve scrollbar transforms without redundant updates', () => {
    const genuine = createFakeViewportTargetHost({
        clientHeight: 400,
        contentHeight: 900,
        scrollTop: 150,
        vTransform: 'translate(0px, 150px)',
    });
    assert.equal(
        reconcileViewportTargetScrollbarOverflow(genuine.element, genuine.instance, {
            sizeChanged: true,
            contentMutation: false,
        }),
        false,
    );
    assert.equal(genuine.getUpdateCalls(), 0);
    assert.equal(genuine.vBar.style.transform, 'translate(0px, 150px)');
    assert.equal(genuine.element.scrollTop, 150);

    // Pure scroll without size/content/host/appear changes never clears transforms.
    assert.equal(
        reconcileViewportTargetScrollbarOverflow(genuine.element, genuine.instance, {
            sizeChanged: false,
            contentMutation: false,
        }),
        false,
    );
    assert.equal(genuine.getUpdateCalls(), 0);
});

test('collapsed accordion clamps scrollTop to zero and resets stale non-overflowing scroll offsets', () => {
    // 模拟 Windows 设置弹窗展开滚动后折叠，滚动条 transform 仍停留在 bottom 的场景。
    const fullCollapse = createFakeViewportTargetHost({
        clientHeight: 500,
        contentHeight: 370,
        scrollTop: 220,
        vTransform: 'translate(0px, 220px)',
    });
    const reconciledFull = reconcileViewportTargetScrollbarOverflow(fullCollapse.element, fullCollapse.instance, {
        sizeChanged: false,
        contentMutation: true,
    });
    assert.equal(reconciledFull, true);
    assert.equal(fullCollapse.getUpdateCalls(), 1);
    assert.equal(fullCollapse.element.scrollTop, 0);
    assert.equal(fullCollapse.vBar.style.transform, '');
    assert.equal(fullCollapse.instance.state().hasOverflow.y, false);

    // 部分收缩时 scrollTop 应严格钳制到新的最大可滚动偏移（600 - 500 = 100）。
    const partialCollapse = createFakeViewportTargetHost({
        clientHeight: 500,
        contentHeight: 600,
        scrollTop: 300,
        vTransform: 'translate(0px, 300px)',
    });
    const reconciledPartial = reconcileViewportTargetScrollbarOverflow(partialCollapse.element, partialCollapse.instance, {
        sizeChanged: false,
        contentMutation: true,
    });
    assert.equal(reconciledPartial, true);
    assert.equal(partialCollapse.getUpdateCalls(), 1);
    assert.equal(partialCollapse.element.scrollTop, 100);
    assert.equal(partialCollapse.instance.state().hasOverflow.y, true);

    // 若状态已无溢出但隐藏滚动状态下仍残留 scrollLeft/scrollTop，应当归零。
    const staleHost = { scrollLeft: 18, scrollTop: 95, scrollWidth: 400, scrollHeight: 500 };
    const staleInstance = {
        state: () => ({ hasOverflow: { x: false, y: false }, overflowEdge: { x: 400, y: 500 }, overflowAmount: { x: 0, y: 0 } }),
        elements: () => ({ scrollbarHorizontal: { scrollbar: { style: { transform: '' } } }, scrollbarVertical: { scrollbar: { style: { transform: '' } } } }),
        update: () => false,
    };
    assert.equal(reconcileViewportTargetScrollbarOverflow(staleHost, staleInstance, { sizeChanged: false, contentMutation: true }), true);
    assert.equal(staleHost.scrollLeft, 0);
    assert.equal(staleHost.scrollTop, 0);
    assert.equal(reconcileViewportTargetScrollbarOverflow(staleHost, staleInstance, { sizeChanged: false, contentMutation: true }), false);
});

test('observeViewportTargetContentChanges merges child shrink events, ignores scrollbar transitions, and cleans up', () => {
    const prevGlobals = {
        Element: globalThis.Element,
        ResizeObserver: globalThis.ResizeObserver,
        MutationObserver: globalThis.MutationObserver,
        requestAnimationFrame: globalThis.requestAnimationFrame,
        cancelAnimationFrame: globalThis.cancelAnimationFrame,
    };
    try {
        class MockElement {
            constructor(selectorSet = []) {
                this._selectors = new Set(selectorSet);
                this.listeners = new Map();
                this.children = [];
            }
            closest(selector) {
                const parts = selector.split(',').map(s => s.trim());
                return parts.some(part => this._selectors.has(part)) ? this : null;
            }
            addEventListener(name, fn) {
                const list = this.listeners.get(name) ?? [];
                list.push(fn);
                this.listeners.set(name, list);
            }
            removeEventListener(name, fn) {
                const list = this.listeners.get(name) ?? [];
                this.listeners.set(name, list.filter(item => item !== fn));
            }
            dispatch(name, event) {
                for (const fn of this.listeners.get(name) ?? []) fn(event);
            }
        }

        let resizeCallback;
        const observedTargets = [];
        let resizeDisconnected = false;
        class MockResizeObserver {
            constructor(cb) { resizeCallback = cb; }
            observe(target) { observedTargets.push(target); }
            unobserve() {}
            disconnect() { resizeDisconnected = true; }
        }

        let mutationCallback;
        let mutationDisconnected = false;
        class MockMutationObserver {
            constructor(cb) { mutationCallback = cb; }
            observe() {}
            disconnect() { mutationDisconnected = true; }
        }

        const rafQueue = new Map();
        let nextFrameId = 1;
        const cancelledFrames = [];
        globalThis.Element = MockElement;
        globalThis.ResizeObserver = MockResizeObserver;
        globalThis.MutationObserver = MockMutationObserver;
        globalThis.requestAnimationFrame = (cb) => {
            const id = nextFrameId++;
            rafQueue.set(id, cb);
            return id;
        };
        globalThis.cancelAnimationFrame = (id) => {
            cancelledFrames.push(id);
            rafQueue.delete(id);
        };

        const flushRaf = () => {
            const entries = Array.from(rafQueue.entries());
            rafQueue.clear();
            for (const [, cb] of entries) cb();
        };

        const host = new MockElement();
        const layoutChild = new MockElement();
        const scrollbarChild = new MockElement(['.os-scrollbar']);
        host.children = [layoutChild, scrollbarChild];

        let triggerCount = 0;
        const stop = observeViewportTargetContentChanges(host, '.os-scrollbar, .os-size-observer, .os-trinsic-observer', () => {
            triggerCount++;
        });

        assert.deepEqual(observedTargets, [layoutChild]);

        // 首次挂载回调不应额外触发。
        resizeCallback([{ target: layoutChild, contentRect: { width: 800, height: 680 } }]);
        flushRaf();
        assert.equal(triggerCount, 0);

        // 同帧内多次收缩 + transitionend 应合并成单次回调。
        resizeCallback([{ target: layoutChild, contentRect: { width: 800, height: 370 } }]);
        host.dispatch('transitionend', { target: layoutChild });
        assert.equal(rafQueue.size, 1);
        flushRaf();
        assert.equal(triggerCount, 1);

        // 来自 .os-scrollbar 的过渡结束和宿主属性变更不应触发回调。
        host.dispatch('transitionend', { target: scrollbarChild });
        mutationCallback([{ type: 'attributes', target: host }, { type: 'attributes', target: scrollbarChild }]);
        assert.equal(rafQueue.size, 0);
        flushRaf();
        assert.equal(triggerCount, 1);

        // 非忽略子树节点变更会排入下一帧，cleanup 应取消未执行的帧并断开监听器。
        mutationCallback([{ type: 'attributes', target: layoutChild }]);
        assert.equal(rafQueue.size, 1);
        stop();
        assert.equal(cancelledFrames.length, 1);
        assert.equal(resizeDisconnected, true);
        assert.equal(mutationDisconnected, true);
        assert.equal((host.listeners.get('transitionend') ?? []).length, 0);
    } finally {
        Object.assign(globalThis, prevGlobals);
    }
});
