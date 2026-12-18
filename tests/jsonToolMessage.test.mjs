import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const bundle = await build({
    entryPoints: ['src/utils/jsonToolMessage.ts'],
    bundle: true, write: false, format: 'cjs', platform: 'node',
    loader: { '.css': 'empty' },
});

function fixture() {
    const values = new Map(), listeners = new Map(), observers = [];
    const timers = new Map();
    let nextTimerId = 1;
    const setTimeoutMock = (fn, ms) => {
        const id = nextTimerId++;
        timers.set(id, { id, fn, ms });
        return id;
    };
    const clearTimeoutMock = id => {
        timers.delete(id);
    };
    const flushNextTimer = () => {
        const first = timers.values().next().value;
        if (!first) return null;
        timers.delete(first.id);
        first.fn();
        return first.ms;
    };
    const flushAllTimers = () => {
        while (timers.size > 0) flushNextTimer();
    };
    const toolbarStyle = { borderTopWidth: '0px', borderBottomWidth: '0px' };
    const view = {
        getComputedStyle: () => toolbarStyle,
        innerWidth: 1200,
        ResizeObserver: class {
            targets = []; disconnected = false;
            constructor(callback) { this.callback = callback; observers.push(this); }
            observe(target) { this.targets.push(target); }
            disconnect() { this.disconnected = true; }
        },
        addEventListener: (name, callback) => listeners.set(name, callback),
        removeEventListener: (name, callback) => { if (listeners.get(name) === callback) listeners.delete(name); },
        matchMedia: () => ({ matches: false }),
    };
    const created = [];
    const makeNode = (tag = 'div', ns = '') => {
        const nodeListeners = new Map();
        return {
            tag, ns, className: '', title: '', textContent: '', attrs: new Map(),
            children: [], parentElement: null, removed: false,
            setAttribute(name, value) { this.attrs.set(name, value); },
            addEventListener(name, fn) { nodeListeners.set(name, fn); },
            removeEventListener(name, fn) { if (nodeListeners.get(name) === fn) nodeListeners.delete(name); },
            dispatch(name) { nodeListeners.get(name)?.(); },
            appendChild(child) {
                this.children.push(child);
                child.parentElement = this;
                child.removed = false;
                return child;
            },
            remove() {
                this.removed = true;
                if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
                this.parentElement = null;
            },
        };
    };
    const body = makeNode('body');
    body.style = {
        getPropertyValue: name => values.get(name) || '',
        setProperty: (name, value) => values.set(name, value),
        removeProperty: name => values.delete(name),
    };
    const stacks = [];
    const document = {
        body, defaultView: view,
        createElement: tag => {
            const node = makeNode(tag);
            created.push(node);
            if (tag === 'div') stacks.push(node);
            return node;
        },
        createElementNS: (ns, tag) => makeNode(tag, ns),
    };
    const parent = { parentElement: body };
    let rect = { top: 0, height: 44, width: 1200, right: 1200 };
    const toolbar = { ownerDocument: document, parentElement: parent, getBoundingClientRect: () => rect };
    const module = { exports: {} };
    runInNewContext(bundle.outputFiles[0].text, {
        module, exports: module.exports,
        setTimeout: setTimeoutMock, clearTimeout: clearTimeoutMock,
    });
    const getStacks = () => created.filter(n => n.className === 'json-tool-message-stack');
    const getMessages = () => created.filter(n => n.className.includes('el-message json-tool-message'));
    return {
        ...module.exports, values, listeners, observers, toolbar, parent, body, view,
        toolbarStyle, timers, flushNextTimer, flushAllTimers, getStacks, getMessages,
        move: next => { rect = { ...rect, ...next }; },
    };
}

test('the feedback center follows the toolbar when an import notice appears, grows and closes', () => {
    const f = fixture();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    assert.equal(f.values.get('--json-tool-message-center-y'), '22px');
    assert.ok(f.observers[0].targets.includes(f.parent), 'observe the flex ancestor, not just toolbar height');
    f.move({ top: 32 });
    f.observers[0].callback();
    assert.equal(f.values.get('--json-tool-message-center-y'), '54px');
    f.move({ top: 64 });
    f.observers[0].callback();
    assert.equal(f.values.get('--json-tool-message-center-y'), '86px');
    f.move({ top: 0 });
    f.observers[0].callback();
    assert.equal(f.values.get('--json-tool-message-center-y'), '22px');
    dispose();
});

test('mode height and viewport changes use actual bounds and retain the right inset', () => {
    const f = fixture();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    f.move({ top: 40, height: 50, right: 1100, width: 1000 });
    f.listeners.get('resize')();
    assert.equal(f.values.get('--json-tool-message-center-y'), '65px');
    assert.equal(f.values.get('--json-tool-message-right'), '115px');
    assert.equal(f.values.get('--json-tool-message-width'), '970px');
    f.move({ top: 20, height: 40 });
    f.listeners.get('scroll')();
    assert.equal(f.values.get('--json-tool-message-center-y'), '40px');
    dispose();
});

test('warnings and successes from one action coexist in arrival order with independent lifetimes', () => {
    const f = fixture();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    f.showMessageWarning('long line protection enabled', 7000);
    f.showMessageSuccess('compressed');
    f.showMessageError('<invalid> JSON', 0);
    const messages = f.getMessages();
    assert.equal(messages.length, 3);
    assert.ok(messages.every(el => !el.removed), 'new feedback must not close earlier feedback');
    assert.ok(messages[0].className.includes('el-message--warning'));
    assert.ok(messages[1].className.includes('el-message--success'));
    assert.ok(messages[2].className.includes('el-message--error'));
    assert.deepEqual([...f.timers.values()].map(t => t.ms), [7000, 3000], 'duration 0 remains persistent without auto timer');
    const stack = f.getStacks()[0];
    assert.equal(stack.parentElement, f.body);
    assert.deepEqual(stack.children, messages);
    assert.equal(messages[2].children[1].children[0].textContent, '<invalid> JSON');
    assert.equal(messages[2].children[1].children[0].title, '<invalid> JSON');
    dispose();
    assert.ok(messages.every(el => el.removed), 'release every active message immediately on dispose');
    assert.equal(f.timers.size, 0);
});

test('closing the middle or first message fades smoothly without affecting survivors', () => {
    const f = fixture();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    const m1 = f.showMessageWarning('first', 7000);
    const m2 = f.showMessageSuccess('middle');
    f.showMessageSuccess('last');
    const [el1, el2, el3] = f.getMessages();
    m2.close();
    m1.close();
    assert.ok(el1.className.includes('el-message-fade-leave-active'));
    assert.ok(el2.className.includes('el-message-fade-leave-active'));
    assert.equal(el3.removed, false);
    f.showMessageError('new last');
    const [, , , el4] = f.getMessages();
    assert.equal(el4.removed, false);
    dispose();
    assert.equal(el3.removed, true);
    assert.equal(el4.removed, true);
    assert.equal(f.timers.size, 0);
});

test('messages share a flow container that survives fade callbacks until toolbar teardown', () => {
    const f = fixture();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    assert.equal(f.getStacks().length, 0, 'create the container only when there is feedback');
    const m1 = f.showMessageWarning('first', 7000);
    const m2 = f.showMessageSuccess('second');
    assert.equal(f.getStacks().length, 1);
    const stack = f.getStacks()[0];
    assert.notEqual(stack, f.body, 'messages need a dedicated flow container');
    assert.equal(stack.parentElement, f.body);
    m2.close();
    m1.close();
    assert.equal(stack.removed, false, 'keep container mounted during fade');
    f.showMessageSuccess('arrives while old messages fade');
    assert.equal(f.getStacks().length, 1);
    assert.equal(f.getMessages()[2].parentElement, stack);
    dispose();
    assert.equal(stack.removed, true);
    assert.equal(f.body.children.length, 0);
});

test('hovering pauses auto-dismiss and leaving restarts it', () => {
    const f = fixture();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    f.showMessageSuccess('hover me', 2500);
    const [toastEl] = f.getMessages();
    assert.equal(f.timers.size, 1);
    toastEl.dispatch('mouseenter');
    assert.equal(f.timers.size, 0);
    toastEl.dispatch('mouseleave');
    assert.equal(f.timers.size, 1);
    assert.equal(f.flushNextTimer(), 2500);
    assert.ok(toastEl.className.includes('el-message-fade-leave-active'));
    assert.equal(f.flushNextTimer(), 320);
    assert.equal(toastEl.removed, true);
    dispose();
});

test('a new message reads moved bounds even before the resize observer delivers', () => {
    const f = fixture();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    f.move({ top: 70 });
    f.showMessageSuccess('formatted');
    assert.equal(f.values.get('--json-tool-message-center-y'), '92px');
    dispose();
});

test('rebinding releases the entire old stack and ignores stale cleanup and close callbacks', () => {
    const f = fixture();
    f.values.set('--json-tool-message-center-y', '100px');
    const oldDispose = f.bindJsonToolMessageToolbar(f.toolbar);
    const m1 = f.showMessageSuccess('first');
    const m2 = f.showMessageWarning('second', 7000);
    const [el1, el2] = f.getMessages();
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    assert.equal(el1.removed, true);
    assert.equal(el2.removed, true);
    assert.equal(f.getStacks()[0].removed, true);
    f.showMessageSuccess('new owner');
    const stacks = f.getStacks();
    assert.equal(stacks.length, 2);
    assert.equal(f.getMessages()[2].parentElement, stacks[1]);
    oldDispose();
    m1.close();
    m2.close();
    assert.equal(f.getMessages()[2].removed, false, 'stale cleanup must not close the new owner');
    assert.equal(stacks[1].removed, false);
    dispose();
    dispose();
    assert.equal(f.getMessages()[2].removed, true);
    assert.equal(stacks[1].removed, true);
    assert.equal(f.listeners.size, 0);
    assert.ok(f.observers.every(observer => observer.disconnected));
    assert.equal(f.values.get('--json-tool-message-center-y'), '100px');
    assert.equal(f.values.has('--json-tool-message-width'), false);
    f.move({ top: 200 });
    f.observers[1].callback();
    assert.equal(f.values.get('--json-tool-message-center-y'), '100px');
});

test('feedback shares the button area center as separator widths change', () => {
    const f = fixture();
    f.move({ top: 100, height: 43 });
    f.toolbarStyle.borderBottomWidth = '1px';
    const dispose = f.bindJsonToolMessageToolbar(f.toolbar);
    assert.equal(f.values.get('--json-tool-message-center-y'), '121px');

    f.move({ height: 42.5 });
    f.toolbarStyle.borderBottomWidth = '0.5px';
    f.showMessageSuccess('formatted');
    assert.equal(f.values.get('--json-tool-message-center-y'), '121px');

    f.move({ height: 47 });
    f.toolbarStyle.borderTopWidth = '3px';
    f.toolbarStyle.borderBottomWidth = '2px';
    f.listeners.get('resize')();
    assert.equal(f.values.get('--json-tool-message-center-y'), '124px');
    dispose();
});
