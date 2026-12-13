import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { createRetryableModuleLoader } from '../jsonToolLoadController';

type Runtime = typeof import('./monacoRuntimeImpl');

// 完整运行时与各 contribution 加载完成后一并发布实时绑定；
// 调用方只能在 loadMonacoRuntime() resolve 之后使用这些绑定。
export let monacoApi: typeof Monaco;
export let createMonacoWorker: Runtime['createMonacoWorker'];
export let optimizeLargeEditorLineMapping: Runtime['optimizeLargeEditorLineMapping'];
export let clearEditorContent: Runtime['clearEditorContent'];

const measuredFaces = new WeakSet<object>();

function remeasureUnseenFaces(faces: readonly unknown[], remeasure: () => void) {
    let hasNewFace = false;
    for (const face of faces) {
        if (face && typeof face === 'object' && !measuredFaces.has(face)) {
            measuredFaces.add(face);
            hasNewFace = true;
        }
    }
    if (hasNewFace) remeasure();
}

export const loadMonacoRuntime = createRetryableModuleLoader(async () => {
    // Web 字体加载期间保持回退字体可用，加载完成后重新测量并刷新缓存的字形宽度。
    const fontSet = typeof document !== 'undefined' ? document.fonts : undefined;
    const fontReady = fontSet
        ? fontSet.load('12px "JetBrains Mono"').catch(() => [])
        : Promise.resolve([]);
    const runtime = await import('./monacoRuntimeImpl');
    monacoApi = runtime.monacoApi;
    createMonacoWorker = runtime.createMonacoWorker;
    optimizeLargeEditorLineMapping = runtime.optimizeLargeEditorLineMapping;
    clearEditorContent = runtime.clearEditorContent;
    const remeasure = () => runtime.monacoApi.editor.remeasureFonts();
    void fontReady.then(faces => {
        remeasureUnseenFaces(faces, remeasure);
    });
    if (fontSet && typeof fontSet.addEventListener === 'function') {
        fontSet.addEventListener('loadingdone', (event) => {
            const faces = (event as FontFaceSetLoadEvent).fontfaces || [];
            const matching = faces.filter(face =>
                typeof face?.family === 'string' && face.family.replace(/^['"]|['"]$/g, '') === 'JetBrains Mono',
            );
            remeasureUnseenFaces(matching, remeasure);
        });
    }
    return monacoApi;
});
