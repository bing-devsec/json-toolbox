import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';

import { createRetryableModuleLoader } from '../jsonToolLoadController';

type Runtime = typeof import('./monacoRuntimeImpl');

// Live bindings are published together after the full runtime and contributions load.
// Consumers may use these only after loadMonacoRuntime() resolves.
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
    // Keep fallback fonts usable while the web font loads; refresh cached glyph widths afterwards.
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
