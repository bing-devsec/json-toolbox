import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';
import { effectScope } from 'vue';

const require = createRequire(import.meta.url);

const floatingMenuBundle = await build({
    entryPoints: ['src/components/workbench/useFloatingMenu.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['vue'],
    write: false,
});

function loadFloatingMenu({ innerWidth = 1280, innerHeight = 800 } = {}) {
    const listeners = [];
    const fakeWindow = {
        innerWidth,
        innerHeight,
        addEventListener(type, fn, capture) { listeners.push({ type, fn, capture }); },
        removeEventListener(type, fn, capture) {
            const idx = listeners.findIndex(item => item.type === type && item.fn === fn && item.capture === capture);
            if (idx >= 0) listeners.splice(idx, 1);
        },
    };
    const mod = { exports: {} };
    runInNewContext(floatingMenuBundle.outputFiles[0].text, {
        module: mod,
        exports: mod.exports,
        require,
        window: fakeWindow,
    });
    return { useFloatingMenu: mod.exports.useFloatingMenu, fakeWindow, listeners };
}

const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
};

test('useFloatingMenu with align=center centers popper under trigger, uses gap=12, and centers arrow', async () => {
    const { useFloatingMenu } = loadFloatingMenu({ innerWidth: 1280, innerHeight: 800 });
    const scope = effectScope();
    let menu;
    scope.run(() => {
        menu = useFloatingMenu({ disabled: () => false, align: 'center' });
    });
    menu.triggerRef.value = { getBoundingClientRect: () => ({ left: 400, top: 60, width: 100, height: 32, bottom: 92 }) };
    menu.popperRef.value = { getBoundingClientRect: () => ({ width: 180, height: 220 }) };

    menu.open();
    await flush();

    assert.equal(menu.isOpen.value, true);
    assert.equal(menu.placement.value, 'bottom');
    assert.equal(menu.popperStyle.value.position, 'fixed');
    assert.equal(menu.popperStyle.value.top, '104px');
    assert.equal(menu.popperStyle.value.left, '360px');
    // Trigger center is 450px -> relative to 360px popper left, minus half of 10px arrow = 85px
    assert.equal(menu.arrowStyle.value.left, '85px');

    menu.close(false);
    scope.stop();
});

test('useFloatingMenu clamps popper to viewport margins while tracking trigger center for the arrow', async () => {
    const { useFloatingMenu } = loadFloatingMenu({ innerWidth: 1000, innerHeight: 800 });
    const scope = effectScope();
    let menu;
    scope.run(() => {
        menu = useFloatingMenu({ disabled: () => false, align: 'center' });
    });
    menu.triggerRef.value = { getBoundingClientRect: () => ({ left: 10, top: 50, width: 40, height: 32, bottom: 82 }) };
    menu.popperRef.value = { getBoundingClientRect: () => ({ width: 200, height: 150 }) };

    menu.open();
    await flush();

    assert.equal(menu.popperStyle.value.left, '8px');
    // Trigger center is 30px -> 30 - 8 - 5 = 17px (>= 12px corner padding)
    assert.equal(menu.arrowStyle.value.left, '17px');

    menu.close(false);
    scope.stop();
});

test('useFloatingMenu flips to top placement when bottom overflows viewport and matches trigger width for selects', async () => {
    const { useFloatingMenu } = loadFloatingMenu({ innerWidth: 1280, innerHeight: 300 });
    const scope = effectScope();
    let menu;
    scope.run(() => {
        menu = useFloatingMenu({ disabled: () => false, matchTriggerWidth: true, minWidth: 88 });
    });
    menu.triggerRef.value = { getBoundingClientRect: () => ({ left: 500, top: 220, width: 96, height: 32, bottom: 252 }) };
    menu.popperRef.value = { getBoundingClientRect: () => ({ width: 96, height: 180 }) };

    menu.open();
    await flush();

    assert.equal(menu.placement.value, 'top-start');
    assert.equal(menu.popperStyle.value.top, '28px');
    assert.equal(menu.popperStyle.value.left, '500px');
    assert.equal(menu.popperStyle.value.width, '96px');
    assert.equal(menu.arrowStyle.value.left, '43px');

    menu.close(false);
    scope.stop();
});

test('WorkbenchLevelSelect and WorkbenchDropdown render .el-popper__arrow and primitives.css defines arrow geometry without !important', () => {
    const levelSelectSrc = readFileSync('src/components/workbench/WorkbenchLevelSelect.vue', 'utf8');
    const dropdownSrc = readFileSync('src/components/workbench/WorkbenchDropdown.vue', 'utf8');
    const primitivesCss = readFileSync('src/components/workbench/styles/primitives.css', 'utf8');

    assert.equal(levelSelectSrc.includes('class="el-popper__arrow"'), true);
    assert.equal(levelSelectSrc.includes('data-popper-arrow'), true);
    assert.match(levelSelectSrc, /<div class="el-select-dropdown__wrap" data-overlay-scrollbar>\s*<ul ref="listRef" class="el-select-dropdown__list" role="listbox"/);
    assert.equal(dropdownSrc.includes('class="el-popper__arrow"'), true);
    assert.equal(dropdownSrc.includes('data-popper-arrow'), true);
    assert.equal(dropdownSrc.includes("align: 'center'"), true);

    assert.equal(primitivesCss.includes('.el-popper__arrow::before'), true);
    assert.match(primitivesCss, /\.el-select-dropdown__wrap\s*\{[\s\S]*max-height:\s*274px;[\s\S]*overflow-y:\s*auto;/);
    assert.equal(primitivesCss.includes('!important'), false);
});
