import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const readText = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

const harnessBundle = await build({
    stdin: {
        contents: `
            export { useWorkbenchLayoutAndTabs } from './src/components/workbench/useWorkbenchLayoutAndTabs';
        `,
        resolveDir: process.cwd(),
        loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    plugins: [{
        name: 'layout-audit-stubs',
        setup(b) {
            b.onResolve({ filter: /^@\/utils\/jsonToolMessage$/ }, () => ({ path: 'msg', namespace: 'stub' }));
            b.onResolve({ filter: /^vue$/ }, () => ({ path: 'vue', namespace: 'stub' }));
            b.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                contents: path === 'vue'
                    ? 'export const ref = v => ({ value: v }); export const computed = fn => ({ get value() { return fn(); } }); export const nextTick = fn => Promise.resolve().then(fn); export const onMounted = () => {}; export const onBeforeUnmount = () => {};'
                    : 'export const showMessageError = () => {}; export const showMessageSuccess = () => {}; export const showMessageWarning = () => {};',
            }));
        },
    }],
});

const layoutModule = { exports: {} };
const layoutVmContext = {
    module: layoutModule,
    exports: layoutModule.exports,
    console,
    setTimeout,
    clearTimeout,
    window: undefined,
    document: undefined,
    requestAnimationFrame: undefined,
    cancelAnimationFrame: undefined,
    PointerEvent: undefined,
    HTMLElement: class {},
};
runInNewContext(harnessBundle.outputFiles[0].text, layoutVmContext);
const { useWorkbenchLayoutAndTabs } = layoutModule.exports;

test('loading skeleton uses extension theme tokens, mask-first stage, matches real 420px/43px/35px/22px geometry, and stays in @layer base', () => {
    const skeleton = readText('src/components/JsonToolEditorSkeleton.vue');
    assert.match(skeleton, /@layer base\s*\{/);
    assert.equal(skeleton.includes('var(--json-tool-surface'), true);
    assert.equal(skeleton.includes('var(--json-tool-border'), true);
    assert.equal(skeleton.includes('var(--theme-radius'), true);
    assert.equal(skeleton.includes('.json-tool-theme-scope'), false);
    assert.match(skeleton, /:global\(body\[data-interface-style="default"\]\.json-tool-theme-dark \.editor-skeleton\)/);
    assert.match(skeleton, /min-height:\s*420px;/);
    assert.match(skeleton, /\.sk-toolbar\s*\{[\s\S]*height:\s*43px;/);
    assert.match(skeleton, /\.sk-pane-header\s*\{[\s\S]*height:\s*35px;/);
    assert.match(skeleton, /\.sk-divider\s*\{[\s\S]*width:\s*22px;/);
    assert.match(skeleton, /\.sk-status-bar\s*\{[\s\S]*height:\s*22px;/);
    assert.match(skeleton, /sk-pane-stage[\s\S]*sk-pane-body[\s\S]*sk-status-bar[\s\S]*sk-empty-mask--input[\s\S]*sk-empty-mask--output/);
    assert.equal(skeleton.includes('skeleton-loading'), false);
    assert.equal(skeleton.includes('sk-spacer'), false);
    assert.match(skeleton, /:global\(body\[data-early-sidebar-collapsed="1"\]\s+\.editor-skeleton > \.sk-panes > \.sk-sidebar\)/);
    const skeletonMaskRule = skeleton.match(/\.sk-empty-mask\s*\{[^}]*\}/)?.[0] ?? '';
    assert.match(skeletonMaskRule, /background:\s*color-mix\(in srgb,\s*var\(--sk-gutter-bg/);
    assert.equal(skeletonMaskRule.includes('transparent'), false);

    const floatingActions = readText('src/components/dialogs/JsonToolFloatingActions.vue');
    assert.match(floatingActions, /const position = ref\(readInitialPosition\(\)\);/);
    assert.match(floatingActions, /const viewport = ref\(typeof window !== 'undefined' \? \{ width: window\.innerWidth, height: window\.innerHeight \}/);
    assert.match(floatingActions, /readyFrame = requestAnimationFrame\(\(\) => \{\s*readyFrame = requestAnimationFrame\(\(\) => \{ ready\.value = true; \}\);/);
    assert.match(floatingActions, /const ICON_SIZE = 52;/);
    assert.match(floatingActions, /<JsonToolFloatingMascot[\s\S]*:skin="props\.interfaceStyle"[\s\S]*:mode="props\.themeMode"/);
    assert.match(floatingActions, /class="floating-hint"/);

    const floatingMascot = readText('src/components/dialogs/JsonToolFloatingMascot.vue');
    for (const skin of ['default', 'ide', 'paper', 'glass', 'brutal']) {
        assert.match(floatingMascot, new RegExp(`data-skin="${skin}"`));
    }
    assert.match(floatingMascot, /class="mascot-glass-backdrop"/);
    assert.match(floatingMascot, /class="mascot-brace-group mascot-brace-group-left"[\s\S]*class="mascot-brace-shadow"[\s\S]*class="mascot-brace-group mascot-brace-group-right"/);
    assert.match(floatingMascot, /@keyframes json-mascot-land/);
});

test('toolbar avoids overlay scrollbars interference and keeps diff-nav font sizing & narrow spacing effective', () => {
    const scrollbarsSource = readText('src/utils/initOverlayScrollbars.ts');
    assert.equal(scrollbarsSource.includes("'.tool-bar'"), false);

    const toolbarCss = readText('src/components/workbench/styles/toolbar.css');
    assert.match(toolbarCss, /@media screen and \(max-width:\s*1200px\)\s*\{[\s\S]*\.tool-bar > \.toolbar-actions/);
    const diffActionBlock = toolbarCss.match(/\.diff-nav-action\s*\{[^}]*\}/)?.[0] ?? '';
    assert.match(diffActionBlock, /font-size:\s*12px;/);
    assert.equal(/\bfont:\s*inherit;/.test(diffActionBlock), false);
    assert.match(toolbarCss, /\.diff-jump-control\s*\{[^}]*height:\s*32px;/);
    assert.match(toolbarCss, /\.diff-jump-input\s*\{/);
    assert.match(toolbarCss, /\.diff-jump-action\s*\{/);
    assert.match(toolbarCss, /:global\(body\[data-interface-style="default"\] \.json-tool-root \.diff-nav-action\)[\s\S]*background:\s*var\(--el-color-primary,\s*#409eff\)/);
    assert.match(toolbarCss, /:global\(body\[data-interface-style="default"\]\.json-tool-theme-dark \.json-tool-root \.diff-nav-action\)[\s\S]*background:\s*#1d4f73/);

    const toolbarVue = readText('src/components/workbench/JsonToolToolbar.vue');
    assert.match(toolbarVue, /class="diff-nav-cluster"\s+:class="/);
    assert.match(toolbarVue, /class="diff-jump-control"/);
    assert.match(toolbarVue, /class="diff-jump-input"/);
    assert.match(toolbarVue, /class="diff-jump-action"/);
    assert.match(toolbarVue, /diffMode\.goToDiff\(/);
});

test('normal pane keeps fixed 22px status bar symmetry, container-query actions, and dark-safe drag overlay', () => {
    const statusBarCss = readText('src/components/workbench/styles/statusBar.css');
    assert.match(statusBarCss, /\.json-tool-root \.editor-status-bar\s*\{[\s\S]*height:\s*22px;/);

    const normalPaneVue = readText('src/components/workbench/JsonToolNormalPane.vue');
    assert.equal(normalPaneVue.includes('showInputActions'), false);
    assert.equal(normalPaneVue.includes('showOutputActions'), false);
    assert.match(normalPaneVue, /class="editor-container" :class="\{ 'is-resizing': isResizing \}"/);
    assert.match(normalPaneVue, /role="separator"[\s\S]*aria-orientation="vertical"[\s\S]*@pointerdown\.self="startResize"/);
    assert.equal(normalPaneVue.includes('resetSplitRatio'), false);
    assert.match(normalPaneVue, /:title="settingsTxt\.transferToInput"/);
    assert.match(normalPaneVue, /:inert="!editorsInitialized \|\| isOutputMaximized"/);
    assert.match(normalPaneVue, /:inert="!editorsInitialized \|\| isInputMaximized"/);
    assert.match(normalPaneVue, /panelHeaderDoubleClickExpand/);
    assert.match(normalPaneVue, /panelHeaderDoubleClickRestore/);
    assert.match(normalPaneVue, /panel-header--locked/);
    assert.equal((normalPaneVue.match(/<div class="panel-actions" title="">/g) ?? []).length, 2);
    assert.match(normalPaneVue, /:aria-label="settingsTxt\.panelClear"/);
    assert.match(normalPaneVue, /:aria-label="settingsTxt\.panelUpload"/);
    assert.match(normalPaneVue, /:aria-label="settingsTxt\.panelCopy"/);
    assert.match(normalPaneVue, /:aria-label="settingsTxt\.panelDownload"/);
    assert.equal(normalPaneVue.includes(':title="settingsTxt.panelUpload"'), false);
    assert.equal(normalPaneVue.includes(':title="settingsTxt.panelDownload"'), false);
    assert.equal(normalPaneVue.includes(':title="settingsTxt.panelClear"'), false);
    assert.equal(normalPaneVue.includes(':title="settingsTxt.panelCopy"'), false);
    assert.equal((normalPaneVue.match(/@mousedown="handlePanelHeaderMouseDown"/g) ?? []).length, 2);
    assert.match(normalPaneVue, /@click="handlePanelHeaderClick\('input', \$event\)"/);
    assert.match(normalPaneVue, /@click="handlePanelHeaderClick\('output', \$event\)"/);
    assert.match(normalPaneVue, /event\.detail % 2 !== 0/);
    assert.match(normalPaneVue, /\.closest\('\.panel-actions'\)/);
    assert.equal((normalPaneVue.match(/<div class="editor-status-bar/g) ?? []).length, 2);

    const normalPaneCss = readText('src/components/workbench/styles/normalPane.css');
    assert.equal(normalPaneCss.includes('width 0.1s ease'), false);
    assert.equal(normalPaneCss.includes('.editor-panel-output :deep(.monaco-editor-instance > .monaco-editor)'), false);
    assert.match(normalPaneCss, /\.editor-panel :deep\(\.monaco-editor-instance > \.monaco-editor\)/);
    assert.match(normalPaneCss, /\.editor-panel :deep\(\.monaco-editor-instance > \.monaco-editor > \.overflow-guard > \.editor-scrollable\)\s*\{[\s\S]*right:\s*0;[\s\S]*width:\s*auto !important;/);
    assert.match(normalPaneCss, /\.editor-panel :deep\(\.monaco-editor-instance > \.monaco-editor > \.overflow-guard > \.minimap\)\s*\{[\s\S]*left:\s*auto !important;[\s\S]*right:\s*12px;/);
    assert.match(normalPaneCss, /\.editor-panel :deep\(\.monaco-editor-instance > \.monaco-editor > \.overflow-guard > \.overlayWidgets > \.sticky-widget\)\s*\{[\s\S]*width:\s*calc\(100% - 12px\) !important;/);
    assert.match(normalPaneCss, /\.editor-container\.is-resizing \.editor-panel :deep\(\.editor-scrollable > \.decorationsOverviewRuler\)\s*\{[\s\S]*z-index:\s*10;[\s\S]*background-color:\s*var\(--json-tool-editor-bg\);/);
    assert.match(normalPaneCss, /\.panel-header\s*\{[\s\S]*user-select:\s*none;/);
    assert.match(normalPaneCss, /\.panel-header\.panel-header--locked\s*\{[\s\S]*cursor:\s*not-allowed;/);
    assert.match(normalPaneCss, /\.resizer\s*\{[\s\S]*flex-shrink:\s*0;[\s\S]*box-sizing:\s*border-box;[\s\S]*width:\s*22px;/);
    assert.match(normalPaneCss, /@container \(max-width:\s*260px\)\s*\{[\s\S]*\.panel-actions :deep\(\.el-button > span\)\s*\{[\s\S]*display:\s*none;/);
    assert.match(normalPaneCss, /@container \(max-width:\s*260px\)\s*\{[\s\S]*\.panel-actions :deep\(\.el-button\)\s*\{[\s\S]*width:\s*26px;/);
    assert.match(normalPaneCss, /@container \(max-width:\s*168px\)\s*\{[\s\S]*visibility:\s*hidden;/);
    assert.equal(normalPaneCss.includes('rgba(255, 255, 255, 0.72)'), false);

    assert.match(readText('src/components/utils/i18n/workbenchZh.ts'), /panelHeaderDoubleClickExpand:/);
    assert.match(readText('src/components/utils/i18n/workbenchEn.ts'), /panelHeaderDoubleClickRestore:/);

    const diffPaneVue = readText('src/components/workbench/JsonToolDiffPane.vue');
    assert.match(diffPaneVue, /class="diff-sync-btn diff-sync-btn-left"[\s\S]*?:aria-label="settingsTxt\.diffSyncTitleLeft"/);
    assert.match(diffPaneVue, /class="diff-sync-btn diff-sync-btn-right"[\s\S]*?:aria-label="settingsTxt\.diffSyncTitleRight"/);
});

test('normal pane renders opaque empty states covering status bar with coupled focus dismissal', () => {
    const normalPaneVue = readText('src/components/workbench/JsonToolNormalPane.vue');
    assert.match(normalPaneVue, /class="editor-empty-state editor-empty-state--input"/);
    assert.match(normalPaneVue, /class="editor-empty-state editor-empty-state--output"/);
    assert.match(normalPaneVue, /const hasAnyEditorFocus = computed\(\(\) => isInputFocused\.value \|\| isOutputFocused\.value\);/);
    assert.match(normalPaneVue, /const hasAnyEditorContent = computed\(\(\) => inputHasContent\.value \|\| outputHasContent\.value\);/);
    assert.match(normalPaneVue, /const showWorkspaceEmptyState = computed\(\s*\(\) => !hasAnyEditorContent\.value && !hasAnyEditorFocus\.value && !isDemoMode\.value,?\s*\);/);
    assert.match(normalPaneVue, /const showInputEmptyState = computed\(\(\) => !isInputDragActive\.value && showWorkspaceEmptyState\.value\);/);
    assert.match(normalPaneVue, /const showOutputEmptyState = computed\(\(\) => showWorkspaceEmptyState\.value\);/);
    assert.match(normalPaneVue, /@pointerdown="handleStatusBarPointerDown\('input', \$event\)"/);
    assert.match(normalPaneVue, /@pointerdown="handleStatusBarPointerDown\('output', \$event\)"/);
    assert.match(normalPaneVue, /editor-status-bar[\s\S]*editor-empty-state--input[\s\S]*editor-status-bar--output[\s\S]*editor-empty-state--output/);

    const normalPaneCss = readText('src/components/workbench/styles/normalPane.css');
    assert.match(normalPaneCss, /@layer workbench\s*\{[\s\S]*\.editor-empty-state\s*\{[\s\S]*z-index:\s*12;[\s\S]*pointer-events:\s*none;[\s\S]*background:\s*color-mix\(in srgb,\s*var\(--json-tool-gutter-bg/);
    const emptyStateRule = normalPaneCss.match(/\.editor-empty-state\s*\{[^}]*\}/)?.[0] ?? '';
    assert.equal(emptyStateRule.includes('transparent'), false);
});

test('split resizer tracks 1:1 with open archive sidebar, restores Monaco scroll via API, and toggles 50% <-> 100% cleanly', async () => {
    const ref = (value) => ({ value });
    const leftPanelWidth = ref(50);
    const isResizing = ref(false);
    const layoutCalls = [];
    const scrollPositions = [];
    const focusCalls = [];
    let updateLayoutCount = 0;
    const rafQueue = [];
    let activeFocusedSide = null;
    const outputEditor = {
        getScrollLeft: () => 48,
        getScrollTop: () => 320,
        setScrollPosition: (pos) => scrollPositions.push(pos),
        hasTextFocus: () => activeFocusedSide === 'output',
        focus: () => {
            activeFocusedSide = 'output';
            focusCalls.push('output');
        },
        getModel: () => null,
        getContainerDomNode: () => ({ clientHeight: 500 }),
        layout: (dims) => layoutCalls.push({ side: 'output', ...dims }),
    };
    const inputEditor = {
        hasTextFocus: () => activeFocusedSide === 'input',
        focus: () => {
            activeFocusedSide = 'input';
            focusCalls.push('input');
        },
        getModel: () => null,
        getContainerDomNode: () => ({ clientHeight: 500 }),
        layout: (dims) => layoutCalls.push({ side: 'input', ...dims }),
    };

    const windowListeners = new Map();
    const prevWindow = layoutVmContext.window;
    const prevDocument = layoutVmContext.document;
    const prevRaf = layoutVmContext.requestAnimationFrame;
    const prevCancelRaf = layoutVmContext.cancelAnimationFrame;

    layoutVmContext.window = {
        addEventListener: (type, fn) => windowListeners.set(type, fn),
        removeEventListener: (type) => windowListeners.delete(type),
        matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    };
    layoutVmContext.document = { body: { style: {} } };
    layoutVmContext.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
    layoutVmContext.cancelAnimationFrame = () => {};
    const flushRaf = async () => {
        await new Promise((r) => setTimeout(r, 0));
        while (rafQueue.length > 0) rafQueue.shift()(0);
        await new Promise((r) => setTimeout(r, 0));
    };

    try {
        const resizerEl = {
            offsetWidth: 22,
            setPointerCapture() {},
            releasePointerCapture() {},
            closest(selector) { return selector === '.editor-container' ? containerEl : null; },
        };
        const sidebarEl = { offsetWidth: 175 };
        const archiveResizerEl = { offsetWidth: 3 };
        const containerEl = {
            isConnected: true,
            // 1000px total - 178px archive - 22px resizer = 800px available for the two panes
            getBoundingClientRect: () => ({ left: 0, right: 1000, width: 1000 }),
            querySelector(selector) {
                if (selector === '.resizer') return resizerEl;
                if (selector === '.archive-sidebar') return sidebarEl;
                if (selector === '.archive-resizer') return archiveResizerEl;
                return null;
            },
            querySelectorAll: () => [],
        };

        const layout = useWorkbenchLayoutAndTabs({
            core: {
                runtime: { inputEditor, outputEditor, normalEditorsDisposed: false, applyingFormatResult: false, isFoldOperationLocked: false, restoringLocaleDiff: false, restoringLocaleNormal: false },
                settingsTxt: ref({}),
                diffMode: { isDiffMode: ref(false), captureDiffDraftFromEditors() {}, saveDiffDraft: async () => {}, loadDiffDraftSnapshot: async () => {} },
            },
            settings: { indentSize: ref(2) },
            document: { outputType: ref('json'), inputContentLanguage: ref('json') },
            layoutDom: {
                leftPanelWidth,
                isResizing,
                mainEditorContainer: ref(containerEl),
                inputEditorContainer: ref(null),
                outputEditorContainer: ref(null),
                toolBarRef: ref(null),
                canScrollLeft: ref(false),
                canScrollRight: ref(false),
            },
            getArchives: () => ({
                archives: ref([{ id: 'a1' }]),
                archiveSidebarWidth: ref(175),
                loadArchives: async () => {},
                saveArchives: async () => true,
            }),
            callbacks: {
                isComparisonMode: () => false,
                getIsDemoMode: () => false,
                onExitComparisonMode: async () => {},
                onHandleResize() {},
                onUpdateEditorLayout() { updateLayoutCount++; },
                onSetInputEditorValue: () => true,
                onSetOutputEditorValue() {},
                onRefreshEditorStatus() {},
                inputEditorStatus: ref(''),
                onClearOutputFoldingInfo() {},
            },
        });

        // Start drag at X=589, move +200px out of 800px available => 50% + 25% = 75%
        layout.startResize({
            clientX: 589,
            pointerId: 1,
            currentTarget: resizerEl,
            preventDefault() {},
            stopPropagation() {},
        });
        assert.equal(isResizing.value, true);

        const moveListener = windowListeners.get('pointermove');
        moveListener({ clientX: 700, pointerId: 1, cancelable: true, preventDefault() {} });
        moveListener({ clientX: 789, pointerId: 1, cancelable: true, preventDefault() {} });
        assert.equal(Math.round(leftPanelWidth.value), 75);
        assert.equal(layoutCalls.length, 0, 'pointermove coalesces Monaco layout into rAF');
        await flushRaf();
        assert.deepEqual(layoutCalls.slice(-2).map((c) => ({ ...c })), [
            { side: 'input', width: 600, height: 500 },
            { side: 'output', width: 200, height: 500 },
        ]);

        windowListeners.get('pointerup')();
        assert.equal(isResizing.value, false);
        await flushRaf();
        assert.deepEqual(scrollPositions.map((p) => ({ ...p })), [{ scrollLeft: 48, scrollTop: 320 }]);

        // Derived maximize state reflects edge drag thresholds as single source of truth
        leftPanelWidth.value = 99.95;
        assert.equal(layout.isInputMaximized.value, true);
        assert.equal(layout.isOutputMaximized.value, false);
        leftPanelWidth.value = 0.05;
        assert.equal(layout.isOutputMaximized.value, true);
        assert.equal(layout.isInputMaximized.value, false);

        // Unfocused workspace: toggle switches width cleanly without stealing focus (empty-state mask stays visible)
        updateLayoutCount = 0;
        leftPanelWidth.value = 75;
        layout.togglePanelMaximize('input');
        assert.equal(leftPanelWidth.value, 100);
        assert.equal(layout.isInputMaximized.value, true);
        await flushRaf();
        assert.equal(focusCalls.length, 0);
        assert.equal(updateLayoutCount, 1);

        // Rapid double-toggle in one frame coalesces into a single Monaco layout without stealing focus
        layout.togglePanelMaximize('input');
        assert.equal(leftPanelWidth.value, 50);
        layout.togglePanelMaximize('output');
        assert.equal(leftPanelWidth.value, 0);
        assert.equal(layout.isOutputMaximized.value, true);
        await flushRaf();
        assert.equal(focusCalls.length, 0);
        assert.equal(updateLayoutCount, 2);

        layout.togglePanelMaximize('output');
        assert.equal(leftPanelWidth.value, 50);
        await flushRaf();
        assert.equal(focusCalls.length, 0);
        assert.equal(updateLayoutCount, 3);

        // Focused workspace: toggle preserves active focus on 50% restore and transfers focus if maximizing opposite pane
        activeFocusedSide = 'input';
        layout.togglePanelMaximize('input');
        assert.equal(leftPanelWidth.value, 100);
        await flushRaf();
        assert.equal(activeFocusedSide, 'input');
        assert.equal(focusCalls.at(-1), 'input');

        layout.togglePanelMaximize('input');
        assert.equal(leftPanelWidth.value, 50);
        await flushRaf();
        assert.equal(activeFocusedSide, 'input');

        layout.togglePanelMaximize('output');
        assert.equal(leftPanelWidth.value, 0);
        await flushRaf();
        assert.equal(activeFocusedSide, 'output');
        assert.equal(focusCalls.at(-1), 'output');
    } finally {
        layoutVmContext.window = prevWindow;
        layoutVmContext.document = prevDocument;
        layoutVmContext.requestAnimationFrame = prevRaf;
        layoutVmContext.cancelAnimationFrame = prevCancelRaf;
    }
});
test('split resizer defers wrapped large editor layout until pointerup while non-wrapped side tracks live', async () => {
    const ref = (value) => ({ value });
    const leftPanelWidth = ref(50);
    const isResizing = ref(false);
    const inputLayoutCalls = [];
    const outputLayoutCalls = [];
    const scrollPositions = [];
    const rafQueue = [];

    const largeModel = {
        isDisposed: () => false,
        getLineCount: () => 50,
        getValueLength: () => 300 * 1024,
    };
    const inputEditor = {
        getRawOptions: () => ({ wordWrap: 'on' }),
        getModel: () => largeModel,
        getContainerDomNode: () => ({ clientHeight: 500 }),
        layout: (dims) => inputLayoutCalls.push(dims),
    };
    const outputEditor = {
        getRawOptions: () => ({ wordWrap: 'off' }),
        getModel: () => largeModel,
        getScrollLeft: () => 24,
        getScrollTop: () => 180,
        setScrollPosition: (pos) => scrollPositions.push(pos),
        getContainerDomNode: () => ({ clientHeight: 500 }),
        layout: (dims) => outputLayoutCalls.push(dims),
    };

    const windowListeners = new Map();
    const prevWindow = layoutVmContext.window;
    const prevDocument = layoutVmContext.document;
    const prevRaf = layoutVmContext.requestAnimationFrame;
    const prevCancelRaf = layoutVmContext.cancelAnimationFrame;

    layoutVmContext.window = {
        addEventListener: (type, fn) => windowListeners.set(type, fn),
        removeEventListener: (type) => windowListeners.delete(type),
        matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    };
    layoutVmContext.document = { body: { style: {} } };
    layoutVmContext.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
    layoutVmContext.cancelAnimationFrame = () => {};
    const flushRaf = async () => {
        await new Promise((r) => setTimeout(r, 0));
        while (rafQueue.length > 0) rafQueue.shift()(0);
        await new Promise((r) => setTimeout(r, 0));
    };

    try {
        const resizerEl = {
            offsetWidth: 22,
            setPointerCapture() {},
            releasePointerCapture() {},
            closest(selector) { return selector === '.editor-container' ? containerEl : null; },
        };
        const containerEl = {
            isConnected: true,
            getBoundingClientRect: () => ({ left: 0, right: 822, width: 822 }),
            querySelector: (selector) => (selector === '.resizer' ? resizerEl : null),
            querySelectorAll: (selector) => (selector === '.editor-panel' ? [{ clientWidth: 600 }, { clientWidth: 200 }] : []),
        };

        const layout = useWorkbenchLayoutAndTabs({
            core: {
                runtime: { inputEditor, outputEditor, normalEditorsDisposed: false, applyingFormatResult: false, isFoldOperationLocked: false, restoringLocaleDiff: false, restoringLocaleNormal: false },
                settingsTxt: ref({}),
                isFullscreen: ref(false),
                diffMode: { isDiffMode: ref(false), captureDiffDraftFromEditors() {}, saveDiffDraft: async () => {}, loadDiffDraftSnapshot: async () => {} },
            },
            settings: { indentSize: ref(2) },
            document: { outputType: ref('json'), inputContentLanguage: ref('json') },
            layoutDom: {
                leftPanelWidth,
                isResizing,
                mainEditorContainer: ref(containerEl),
                inputEditorContainer: ref(null),
                outputEditorContainer: ref(null),
                toolBarRef: ref(null),
                canScrollLeft: ref(false),
                canScrollRight: ref(false),
            },
            getArchives: () => ({ archives: ref([]), archiveSidebarWidth: ref(150), loadArchives: async () => {}, saveArchives: async () => true }),
            callbacks: {
                isComparisonMode: () => false,
                getIsDemoMode: () => false,
                onExitComparisonMode: async () => {},
                onHandleResize() {},
                onUpdateEditorLayout() {},
                onSetInputEditorValue: () => true,
                onSetOutputEditorValue() {},
                onRefreshEditorStatus() {},
                inputEditorStatus: ref(''),
                onClearOutputFoldingInfo() {},
            },
        });

        layout.startResize({ clientX: 411, pointerId: 1, currentTarget: resizerEl, preventDefault() {}, stopPropagation() {} });
        windowListeners.get('pointermove')({ clientX: 611, pointerId: 1, cancelable: true, preventDefault() {} });
        assert.equal(Math.round(leftPanelWidth.value), 75);
        await flushRaf();

        assert.equal(inputLayoutCalls.length, 0, 'wrapped large input editor skips mid-drag layout');
        assert.deepEqual(outputLayoutCalls.map((c) => ({ ...c })), [{ width: 200, height: 500 }]);

        windowListeners.get('pointerup')();
        await flushRaf();
        assert.equal(inputLayoutCalls.length, 1, 'wrapped large input editor performs single final layout on pointerup');
        assert.deepEqual(scrollPositions.map((p) => ({ ...p })), [{ scrollLeft: 24, scrollTop: 180 }]);
    } finally {
        layoutVmContext.window = prevWindow;
        layoutVmContext.document = prevDocument;
        layoutVmContext.requestAnimationFrame = prevRaf;
        layoutVmContext.cancelAnimationFrame = prevCancelRaf;
    }
});

test('split resizer self-calibrates on slow wrapped layout and resets when model version changes', async () => {
    const ref = (value) => ({ value });
    const leftPanelWidth = ref(50);
    const isResizing = ref(false);
    const inputLayoutCalls = [];
    const rafQueue = [];
    let modelVersion = 1;
    let fakeNow = 0;

    const smallModel = {
        isDisposed: () => false,
        getVersionId: () => modelVersion,
        getLineCount: () => 50,
        getValueLength: () => 4 * 1024,
        getLanguageId: () => 'json',
    };
    const inputEditor = {
        getRawOptions: () => ({ wordWrap: 'on' }),
        getModel: () => smallModel,
        getContainerDomNode: () => ({ clientHeight: 500 }),
        layout: (dims) => {
            inputLayoutCalls.push(dims);
            if (isResizing.value) fakeNow += 30;
        },
    };
    const outputEditor = {
        getRawOptions: () => ({ wordWrap: 'off' }),
        getModel: () => null,
        getScrollLeft: () => 0,
        getScrollTop: () => 0,
        setScrollPosition() {},
        getContainerDomNode: () => ({ clientHeight: 500 }),
        layout() {},
    };

    const windowListeners = new Map();
    const prevWindow = layoutVmContext.window;
    const prevDocument = layoutVmContext.document;
    const prevRaf = layoutVmContext.requestAnimationFrame;
    const prevCancelRaf = layoutVmContext.cancelAnimationFrame;
    const prevPerformance = layoutVmContext.performance;

    layoutVmContext.window = {
        addEventListener: (type, fn) => windowListeners.set(type, fn),
        removeEventListener: (type) => windowListeners.delete(type),
        matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    };
    layoutVmContext.document = { body: { style: {} } };
    layoutVmContext.performance = { now: () => fakeNow };
    layoutVmContext.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
    layoutVmContext.cancelAnimationFrame = () => {};
    const flushRaf = async () => {
        await new Promise((r) => setTimeout(r, 0));
        while (rafQueue.length > 0) rafQueue.shift()(0);
        await new Promise((r) => setTimeout(r, 0));
    };

    try {
        const resizerEl = {
            offsetWidth: 22,
            setPointerCapture() {},
            releasePointerCapture() {},
            closest: (selector) => (selector === '.editor-container' ? containerEl : null),
        };
        const containerEl = {
            isConnected: true,
            getBoundingClientRect: () => ({ left: 0, right: 822, width: 822 }),
            querySelector: (selector) => (selector === '.resizer' ? resizerEl : null),
            querySelectorAll: (selector) => (selector === '.editor-panel' ? [{ clientWidth: 600 }, { clientWidth: 200 }] : []),
        };

        const layout = useWorkbenchLayoutAndTabs({
            core: {
                runtime: { inputEditor, outputEditor, normalEditorsDisposed: false, applyingFormatResult: false, isFoldOperationLocked: false, restoringLocaleDiff: false, restoringLocaleNormal: false },
                settingsTxt: ref({}),
                isFullscreen: ref(false),
                diffMode: { isDiffMode: ref(false), captureDiffDraftFromEditors() {}, saveDiffDraft: async () => {}, loadDiffDraftSnapshot: async () => {} },
            },
            settings: { indentSize: ref(2) },
            document: { outputType: ref('json'), inputContentLanguage: ref('json'), maxLevel: ref(6) },
            layoutDom: {
                leftPanelWidth, isResizing, mainEditorContainer: ref(containerEl),
                inputEditorContainer: ref(null), outputEditorContainer: ref(null),
                toolBarRef: ref(null), canScrollLeft: ref(false), canScrollRight: ref(false),
            },
            getArchives: () => ({ archives: ref([]), archiveSidebarWidth: ref(150), loadArchives: async () => {}, saveArchives: async () => true }),
            callbacks: {
                isComparisonMode: () => false, getIsDemoMode: () => false,
                onExitComparisonMode: async () => {}, onHandleResize() {}, onUpdateEditorLayout() {},
                onSetInputEditorValue: () => true, onSetOutputEditorValue() {}, onRefreshEditorStatus() {},
                inputEditorStatus: ref(''), onClearOutputFoldingInfo() {},
            },
        });

        // First drag: small wrapped editor lays out once (30ms >= 24ms), then latches deferral for subsequent moves.
        layout.startResize({ clientX: 411, pointerId: 1, currentTarget: resizerEl, preventDefault() {}, stopPropagation() {} });
        windowListeners.get('pointermove')({ clientX: 500, pointerId: 1, cancelable: true, preventDefault() {} });
        await flushRaf();
        assert.equal(inputLayoutCalls.length, 1);
        windowListeners.get('pointermove')({ clientX: 560, pointerId: 1, cancelable: true, preventDefault() {} });
        await flushRaf();
        assert.equal(inputLayoutCalls.length, 1, 'slow layout latches deferral for remainder of drag');
        windowListeners.get('pointerup')();
        await flushRaf();
        assert.equal(inputLayoutCalls.length, 2, 'pointerup performs final layout');

        // Second drag on unchanged model version stays deferred immediately without incurring another slow frame.
        layout.startResize({ clientX: 560, pointerId: 1, currentTarget: resizerEl, preventDefault() {}, stopPropagation() {} });
        windowListeners.get('pointermove')({ clientX: 600, pointerId: 1, cancelable: true, preventDefault() {} });
        await flushRaf();
        assert.equal(inputLayoutCalls.length, 2, 'same model version remains deferred during next drag');
        windowListeners.get('pointerup')();
        await flushRaf();
        assert.equal(inputLayoutCalls.length, 3);

        // Once model version increments, live wrapped layout resumes.
        modelVersion = 2;
        layout.startResize({ clientX: 600, pointerId: 1, currentTarget: resizerEl, preventDefault() {}, stopPropagation() {} });
        windowListeners.get('pointermove')({ clientX: 450, pointerId: 1, cancelable: true, preventDefault() {} });
        await flushRaf();
        assert.equal(inputLayoutCalls.length, 4, 'new model version clears cached slow-layout flag');
        windowListeners.get('pointerup')();
        await flushRaf();
    } finally {
        layoutVmContext.window = prevWindow;
        layoutVmContext.document = prevDocument;
        layoutVmContext.requestAnimationFrame = prevRaf;
        layoutVmContext.cancelAnimationFrame = prevCancelRaf;
        layoutVmContext.performance = prevPerformance;
    }
});
