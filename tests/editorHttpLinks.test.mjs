import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { importTsModule } from './helpers/importTsModule.mjs';

const {
    detectHttpLinksInLine,
    findHttpLinkAtPosition,
    MAX_LINE_DECORATION_SCAN_LENGTH,
    normalizeSafeHttpUrl,
    openHttpLinkSafely,
} = await importTsModule(fileURLToPath(new URL('../src/components/utils/monaco/editorHttpLinks.ts', import.meta.url)));

const {
    attachEditorHttpLinks,
    pickEditorHttpLinkLabels,
} = await importTsModule(fileURLToPath(new URL('../src/components/utils/monaco/editorHttpLinkController.ts', import.meta.url)));

function createMockEditor(lines, visibleRanges = [{ startLineNumber: 1, endLineNumber: lines.length }]) {
    let currentLines = [...lines];
    let currentVisibleRanges = [...visibleRanges];
    let currentModelDisposed = false;
    let currentPosition = { lineNumber: 1, column: 1 };
    const collections = [];
    const contextKeys = new Map();
    const actions = [];
    const handlers = new Map();

    const model = {
        isDisposed: () => currentModelDisposed,
        getLineCount: () => currentLines.length,
        getLineContent: (lineNumber) => currentLines[lineNumber - 1] ?? '',
    };

    const addListener = (eventName, fn) => {
        const list = handlers.get(eventName) ?? [];
        list.push(fn);
        handlers.set(eventName, list);
        return {
            dispose: () => {
                const next = (handlers.get(eventName) ?? []).filter(item => item !== fn);
                handlers.set(eventName, next);
            },
        };
    };

    const editor = {
        getModel: () => (currentModelDisposed ? null : model),
        getVisibleRanges: () => currentVisibleRanges,
        getPosition: () => currentPosition,
        getDomNode: () => null,
        getContainerDomNode: () => null,
        getScrolledVisiblePosition: () => null,
        createDecorationsCollection: () => {
            const state = { items: [], cleared: false };
            collections.push(state);
            return {
                set: (next) => {
                    state.items = next;
                    state.cleared = false;
                    return [];
                },
                clear: () => {
                    state.items = [];
                    state.cleared = true;
                },
            };
        },
        createContextKey: (name, initialValue) => {
            const state = { value: initialValue };
            contextKeys.set(name, state);
            return {
                set: (value) => { state.value = value; },
                get: () => state.value,
                reset: () => { state.value = initialValue; },
            };
        },
        addAction: (descriptor) => {
            const record = { ...descriptor, disposed: false };
            actions.push(record);
            return {
                dispose: () => { record.disposed = true; },
            };
        },
        onMouseMove: fn => addListener('mouseMove', fn),
        onMouseLeave: fn => addListener('mouseLeave', fn),
        onMouseDown: fn => addListener('mouseDown', fn),
        onDidChangeCursorPosition: fn => addListener('cursorPosition', fn),
        onDidScrollChange: fn => addListener('scroll', fn),
        onDidLayoutChange: fn => addListener('layout', fn),
        onDidChangeModel: fn => addListener('model', fn),
        onDidChangeModelContent: fn => addListener('content', fn),
        onKeyDown: fn => addListener('keyDown', fn),
        onDidBlurEditorWidget: fn => addListener('blur', fn),
    };

    return {
        editor,
        collections,
        contextKeys,
        actions,
        emit: (eventName, payload) => {
            for (const fn of handlers.get(eventName) ?? []) fn(payload);
        },
        setLines: (nextLines) => {
            currentLines = [...nextLines];
        },
        setVisibleRanges: (nextRanges) => {
            currentVisibleRanges = [...nextRanges];
        },
        setPosition: (pos) => {
            currentPosition = pos;
        },
        getListenerCount: (eventName) => (handlers.get(eventName) ?? []).length,
        disposeModel: () => { currentModelDisposed = true; },
    };
}

test('detectHttpLinksInLine parses multiple JSON links, escaped slashes, balanced parens, and safe boundaries', () => {
    const line = '  "links": ["https:\\/\\/a.example.com\\/v1?x=1&y=(2)", "Visit (http://en.wikipedia.org/wiki/Foo_(bar)), ok!", "escaped\\":\\"https://b.test/p\\nnext"]';
    const links = detectHttpLinksInLine(line);
    assert.equal(links.length, 3);

    assert.equal(links[0].rawText, 'https:\\/\\/a.example.com\\/v1?x=1&y=(2)');
    assert.equal(links[0].url, 'https://a.example.com/v1?x=1&y=(2)');
    assert.equal(line.slice(links[0].startColumn - 1, links[0].endColumn - 1), links[0].rawText);

    assert.equal(links[1].rawText, 'http://en.wikipedia.org/wiki/Foo_(bar)');
    assert.equal(links[1].url, 'http://en.wikipedia.org/wiki/Foo_(bar)');

    assert.equal(links[2].rawText, 'https://b.test/p');
    assert.equal(links[2].url, 'https://b.test/p');
});

test('normalizeSafeHttpUrl and openHttpLinkSafely allow only http/https with valid host and noopener,noreferrer', () => {
    assert.equal(normalizeSafeHttpUrl('https:\\/\\/api.example.com\\/users?id=1'), 'https://api.example.com/users?id=1');
    assert.equal(normalizeSafeHttpUrl('javascript:alert(1)'), null);
    assert.equal(normalizeSafeHttpUrl('data:text/html,hi'), null);
    assert.equal(normalizeSafeHttpUrl('file:///etc/passwd'), null);
    assert.equal(normalizeSafeHttpUrl('http://'), null);
    assert.equal(normalizeSafeHttpUrl('https://'), null);

    const calls = [];
    const mockWindow = { open: (...args) => calls.push(args) };
    assert.equal(openHttpLinkSafely('https:\\/\\/example.com\\/ok', mockWindow), true);
    assert.deepEqual(calls, [['https://example.com/ok', '_blank', 'noopener,noreferrer']]);

    assert.equal(openHttpLinkSafely('javascript:alert(1)', mockWindow), false);
    assert.equal(calls.length, 1);
});

test('findHttpLinkAtPosition finds links even on minified lines exceeding 65536 chars', () => {
    const prefix = 'x'.repeat(MAX_LINE_DECORATION_SCAN_LENGTH + 100);
    const url = 'https://cdn.example.com/asset.json';
    const suffix = '"tail":"ok"}';
    const hugeLine = `{"pad":"${prefix}","url":"${url}",${suffix}`;

    assert.deepEqual(detectHttpLinksInLine(hugeLine), []);

    const urlStartCol = hugeLine.indexOf(url) + 1;
    const hit = findHttpLinkAtPosition(hugeLine, urlStartCol + 5);
    assert.ok(hit);
    assert.equal(hit.url, url);
    assert.equal(hit.startColumn, urlStartCol);
    assert.equal(hit.endColumn, urlStartCol + url.length);
    assert.equal(findHttpLinkAtPosition(hugeLine, urlStartCol - 1), null);
});

test('attachEditorHttpLinks handles viewport decorations, Cmd/Ctrl+Click, context menu, and disposal cleanup', () => {
    const lines = [
        '{"url": "https://example.com/docs"}',
        '{"plain": "hello"}',
        ...Array(10).fill('{"filler": "plain"}'),
        '{"hiddenOutOfViewport": "https://outside.example.com"}',
    ];
    const mock = createMockEditor(lines, [{ startLineNumber: 1, endLineNumber: 2 }]);
    const opened = [];

    const controller = attachEditorHttpLinks(mock.editor, {
        getLabels: () => pickEditorHttpLinkLabels(),
        isMac: true,
        openLink: (url) => {
            opened.push(url);
            return true;
        },
    });

    assert.equal(mock.collections[0].items.length, 1);
    assert.equal(mock.collections[0].items[0].range.startLineNumber, 1);
    assert.equal(mock.collections[0].items[0].options.inlineClassName, 'json-tool-http-link');

    const linkStartCol = lines[0].indexOf('https://') + 1;

    // Hover with Meta key activates active highlight decoration
    mock.emit('mouseMove', {
        target: { type: 6, position: { lineNumber: 1, column: linkStartCol + 2 } },
        event: { browserEvent: { metaKey: true, ctrlKey: false, altKey: false } },
    });
    assert.equal(mock.collections[1].items.length, 1);
    assert.equal(mock.collections[1].items[0].options.inlineClassName, 'json-tool-http-link--active');

    // Plain single-click or double-click must not open the link
    mock.emit('mouseDown', {
        target: { type: 6, position: { lineNumber: 1, column: linkStartCol + 2 } },
        event: {
            leftButton: true,
            detail: 1,
            browserEvent: { metaKey: false, ctrlKey: false, altKey: false },
            preventDefault: () => {},
            stopPropagation: () => {},
        },
    });
    mock.emit('mouseDown', {
        target: { type: 6, position: { lineNumber: 1, column: linkStartCol + 2 } },
        event: {
            leftButton: true,
            detail: 2,
            browserEvent: { metaKey: true, ctrlKey: false, altKey: false },
            preventDefault: () => {},
            stopPropagation: () => {},
        },
    });
    assert.deepEqual(opened, []);

    // Cmd+Click (single click) prevents default and opens the link
    let prevented = 0;
    let stopped = 0;
    mock.emit('mouseDown', {
        target: { type: 6, position: { lineNumber: 1, column: linkStartCol + 2 } },
        event: {
            leftButton: true,
            detail: 1,
            browserEvent: { metaKey: true, ctrlKey: false, altKey: false },
            preventDefault: () => { prevented++; },
            stopPropagation: () => { stopped++; },
        },
    });
    assert.equal(prevented, 1);
    assert.equal(stopped, 1);
    assert.deepEqual(opened, ['https://example.com/docs']);

    // Right-click updates context key and Open Link context menu opens URL
    assert.equal(mock.contextKeys.get('jsonToolHasHttpLink').value, true);
    assert.equal(mock.actions.length, 1);
    assert.equal(mock.actions[0].precondition, 'jsonToolHasHttpLink');
    mock.actions[0].run(mock.editor);
    assert.deepEqual(opened, ['https://example.com/docs', 'https://example.com/docs']);

    // Right-click on non-link hides context action
    mock.emit('mouseDown', {
        target: { type: 6, position: { lineNumber: 2, column: 3 } },
        event: {
            rightButton: true,
            detail: 1,
            browserEvent: { metaKey: false, ctrlKey: false, altKey: false },
            preventDefault: () => {},
            stopPropagation: () => {},
        },
    });
    assert.equal(mock.contextKeys.get('jsonToolHasHttpLink').value, false);

    // Non-Mac uses Ctrl+Click instead of Meta+Click
    const nonMac = createMockEditor(lines, [{ startLineNumber: 1, endLineNumber: 2 }]);
    const nonMacOpened = [];
    const nonMacController = attachEditorHttpLinks(nonMac.editor, {
        getLabels: () => pickEditorHttpLinkLabels(),
        isMac: false,
        openLink: (url) => {
            nonMacOpened.push(url);
            return true;
        },
    });
    nonMac.emit('mouseDown', {
        target: { type: 6, position: { lineNumber: 1, column: linkStartCol + 2 } },
        event: {
            leftButton: true,
            detail: 1,
            browserEvent: { metaKey: false, ctrlKey: true, altKey: false },
            preventDefault: () => {},
            stopPropagation: () => {},
        },
    });
    assert.deepEqual(nonMacOpened, ['https://example.com/docs']);

    controller.dispose();
    nonMacController.dispose();
    assert.equal(mock.collections[0].cleared, true);
    assert.equal(mock.collections[1].cleared, true);
    assert.equal(mock.actions[0].disposed, true);
    assert.equal(mock.getListenerCount('mouseDown'), 0);
});

test('attachEditorHttpLinks avoids whole-line copies on oversized lines and skips redundant layout rescans', () => {
    const hugePrefix = '{"url":"https://early.example.com/a","pad":"' + 'x'.repeat(MAX_LINE_DECORATION_SCAN_LENGTH + 4096);
    const tailUrl = 'https://tail.example.com/path';
    const hugeLine = `${hugePrefix}${tailUrl}"}`;
    let versionId = 1;
    let getLineContentCalls = 0;
    let getValueInRangeCalls = 0;
    let setCalls = 0;
    const handlers = new Map();
    const visibleRanges = [{ startLineNumber: 1, endLineNumber: 1 }];
    const collections = [];

    const model = {
        isDisposed: () => false,
        getLineCount: () => 1,
        getLineLength: () => hugeLine.length,
        getVersionId: () => versionId,
        getLineContent: () => {
            getLineContentCalls++;
            throw new Error('oversized line must not call getLineContent');
        },
        getValueInRange: (range) => {
            getValueInRangeCalls++;
            return hugeLine.slice(range.startColumn - 1, range.endColumn - 1);
        },
    };
    const addListener = (name, fn) => {
        const list = handlers.get(name) ?? [];
        list.push(fn);
        handlers.set(name, list);
        return { dispose: () => {} };
    };
    const editor = {
        getModel: () => model,
        getVisibleRanges: () => visibleRanges,
        getPosition: () => ({ lineNumber: 1, column: 1 }),
        getDomNode: () => null,
        getContainerDomNode: () => null,
        getScrolledVisiblePosition: () => null,
        createDecorationsCollection: () => {
            const state = { items: [] };
            collections.push(state);
            return {
                set: (next) => { setCalls++; state.items = next; return []; },
                clear: () => { state.items = []; },
            };
        },
        createContextKey: () => ({ set: () => {}, get: () => false, reset: () => {} }),
        addAction: () => ({ dispose: () => {} }),
        onMouseMove: fn => addListener('mouseMove', fn),
        onMouseLeave: fn => addListener('mouseLeave', fn),
        onMouseDown: fn => addListener('mouseDown', fn),
        onDidChangeCursorPosition: fn => addListener('cursorPosition', fn),
        onDidScrollChange: fn => addListener('scroll', fn),
        onDidLayoutChange: fn => addListener('layout', fn),
        onDidChangeModel: fn => addListener('model', fn),
        onDidChangeModelContent: fn => addListener('content', fn),
        onKeyDown: fn => addListener('keyDown', fn),
        onDidBlurEditorWidget: fn => addListener('blur', fn),
    };

    const controller = attachEditorHttpLinks(editor, { getLabels: () => pickEditorHttpLinkLabels(), isMac: true });
    assert.equal(getLineContentCalls, 0);
    assert.equal(getValueInRangeCalls, 1);
    assert.equal(setCalls, 1);
    assert.equal(collections[0].items.length, 1);
    assert.equal(collections[0].items[0].range.startColumn, hugeLine.indexOf('https://early') + 1);

    // Repeated horizontal layout with unchanged version/visibleRanges skips rescan and set()
    const rangeCallsBeforeLayout = getValueInRangeCalls;
    for (const fn of handlers.get('layout') ?? []) fn();
    assert.equal(getValueInRangeCalls, rangeCallsBeforeLayout);
    assert.equal(setCalls, 1);

    // Hovering a late URL on the oversized line reads only a bounded window via getValueInRange
    const tailCol = hugeLine.indexOf(tailUrl) + 5;
    for (const fn of handlers.get('mouseMove') ?? []) {
        fn({
            target: { type: 6, position: { lineNumber: 1, column: tailCol } },
            event: { browserEvent: { metaKey: true, ctrlKey: false, altKey: false } },
        });
    }
    assert.equal(getLineContentCalls, 0);
    assert.equal(collections[1].items.length, 1);
    assert.equal(collections[1].items[0].range.startColumn, hugeLine.indexOf(tailUrl) + 1);

    // Model content change invalidates cache so decorations refresh
    versionId = 2;
    for (const fn of handlers.get('content') ?? []) fn();
    controller.dispose();
});
