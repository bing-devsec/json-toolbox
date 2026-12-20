import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import puppeteer from 'puppeteer-core';

const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { url: { type: 'string' } },
});
assert(
    positionals.length <= 1 && !(values.url && positionals.length),
    'Pass an unpacked extension directory or --url <web URL>.',
);
const dist = positionals.length
    ? resolve(positionals[0])
    : fileURLToPath(new URL('../../dist', import.meta.url));

const STYLES = ['default', 'ide', 'paper', 'glass', 'brutal'];
const MODES = ['light', 'dark'];

const browser = await puppeteer.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true,
    pipe: true,
    enableExtensions: !values.url,
    defaultViewport: { width: 1450, height: 940 },
    args: values.url ? [] : ['--enable-unsafe-extension-debugging'],
});

const pageErrors = [];

try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    page.on('pageerror', err => pageErrors.push(err?.message || String(err)));

    const target = values.url || `chrome-extension://${await browser.installExtension(dist)}/index.html`;
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.monaco-editor .view-lines', { visible: true });
    await page.click('.monaco-editor');
    await page.keyboard.sendCharacter('{"smoke":true}');
    await page.locator('.main-action-group .el-button').click();
    await page.waitForSelector('.transfer-button:not(.is-disabled)', { visible: true });

    await page.locator('.settings-tool-button').click();
    const themeCollapseHeader = '.settings-dialog-wrapper .el-collapse-item__header';
    await page.waitForSelector(themeCollapseHeader, { visible: true });
    if (await page.$eval(themeCollapseHeader, el => el.getAttribute('aria-expanded') !== 'true')) {
        await page.locator(themeCollapseHeader).click();
    }
    await page.waitForSelector('.appearance-settings', { visible: true });

    const summary = [];

    for (const style of STYLES) {
        for (const mode of MODES) {
            await page.locator(`.appearance-style-card[data-style="${style}"]`).click();
            const modeSelector = mode === 'light'
                ? '.appearance-mode button:first-child'
                : '.appearance-mode button:last-child';
            await page.locator(modeSelector).click();

            await page.waitForFunction(
                (expectedStyle, expectedMode) => {
                    const scope = document.querySelector('.json-tool-theme-scope') || document.body;
                    if (scope.getAttribute('data-interface-style') !== expectedStyle) return false;
                    const isDark = scope.classList.contains('json-tool-theme-dark');
                    if (isDark !== (expectedMode === 'dark')) return false;
                    if (expectedStyle !== 'default') {
                        const controlBg = getComputedStyle(scope).getPropertyValue('--control-neutral-bg').trim();
                        if (!controlBg) return false;
                    }
                    return true;
                },
                {},
                style,
                mode,
            );

            const metrics = await page.evaluate(async () => {
                await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
                await Promise.allSettled(
                    document.getAnimations()
                        .filter(
                            animation => animation.timeline === document.timeline
                                && animation.playState === 'running'
                                && animation.effect?.getTiming?.().iterations !== Infinity,
                        )
                        .map(animation => animation.finished),
                );
                await new Promise(done => requestAnimationFrame(done));

                const parseRgba = str => {
                    const m = str && str.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/);
                    if (!m) return null;
                    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
                };

                const extractGradientStop = bgImage => {
                    if (!bgImage || bgImage === 'none') return null;
                    const m = bgImage.match(/rgba?\([^)]+\)/);
                    return m ? parseRgba(m[0]) : null;
                };

                const blendOver = (fg, bg) => {
                    const a = fg[3];
                    if (a >= 0.999) return [fg[0], fg[1], fg[2], 1];
                    return [
                        fg[0] * a + bg[0] * (1 - a),
                        fg[1] * a + bg[1] * (1 - a),
                        fg[2] * a + bg[2] * (1 - a),
                        1,
                    ];
                };

                const effectiveSurfaceRgb = el => {
                    const chain = [];
                    let cur = el;
                    while (cur && cur.nodeType === 1) {
                        const cs = getComputedStyle(cur);
                        const bgColor = parseRgba(cs.backgroundColor);
                        const gradStop = extractGradientStop(cs.backgroundImage);
                        if (gradStop && gradStop[3] > 0) chain.push(gradStop);
                        if (bgColor && bgColor[3] > 0) chain.push(bgColor);
                        cur = cur.parentElement;
                    }
                    let acc = [255, 255, 255, 1];
                    for (let i = chain.length - 1; i >= 0; i--) {
                        acc = blendOver(chain[i], acc);
                    }
                    return acc;
                };

                const luminance = rgb => {
                    const lin = [rgb[0], rgb[1], rgb[2]].map(v => {
                        const s = v / 255;
                        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
                    });
                    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
                };

                const contrast = (rgbA, rgbB) => {
                    const l1 = luminance(rgbA);
                    const l2 = luminance(rgbB);
                    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
                };

                const inspectControl = selector => {
                    const el = document.querySelector(selector);
                    if (!el) return null;
                    const bg = effectiveSurfaceRgb(el);
                    const rawFg = parseRgba(getComputedStyle(el).color) || [0, 0, 0, 1];
                    const fg = blendOver(rawFg, bg);
                    return {
                        bgLum: Number(luminance(bg).toFixed(4)),
                        contrast: Number(contrast(fg, bg).toFixed(2)),
                    };
                };

                return {
                    transfer: inspectControl('.transfer-button'),
                    panelDanger: inspectControl('.panel-actions .el-button[data-action-role="danger"]'),
                    panelSecondary: inspectControl('.panel-actions .el-button[data-action-role="secondary"]'),
                    toolbarPrimary: inspectControl('.main-action-group .el-button'),
                    dialog: inspectControl('.settings-dialog-wrapper'),
                    dialogClose: inspectControl('.settings-dialog-wrapper .dialog-close-btn'),
                };
            });

            const tag = `${style}/${mode}`;
            for (const [key, info] of Object.entries(metrics)) {
                assert.ok(info, `${tag}: missing element for ${key}`);
            }

            if (mode === 'dark') {
                assert.ok(metrics.transfer.bgLum < 0.18, `${tag}: .transfer-button dark bg luminance too bright (${metrics.transfer.bgLum})`);
                assert.ok(metrics.panelSecondary.bgLum < 0.20, `${tag}: panel button dark bg luminance too bright (${metrics.panelSecondary.bgLum})`);
                assert.ok(metrics.dialog.bgLum < 0.18, `${tag}: dialog dark bg luminance too bright (${metrics.dialog.bgLum})`);
            } else {
                assert.ok(metrics.transfer.bgLum > 0.45, `${tag}: .transfer-button light bg luminance too dark (${metrics.transfer.bgLum})`);
                assert.ok(metrics.panelSecondary.bgLum > 0.50, `${tag}: panel button light bg luminance too dark (${metrics.panelSecondary.bgLum})`);
                assert.ok(metrics.dialog.bgLum > 0.60, `${tag}: dialog light bg luminance too dark (${metrics.dialog.bgLum})`);
            }

            const minTransferContrast = style === 'default' && mode === 'light' ? 2.1 : 3.0;
            assert.ok(
                metrics.transfer.contrast >= minTransferContrast,
                `${tag}: .transfer-button glyph contrast too low (${metrics.transfer.contrast} < ${minTransferContrast})`,
            );
            assert.ok(metrics.panelDanger.contrast >= 3.0, `${tag}: panel danger contrast too low (${metrics.panelDanger.contrast})`);
            assert.ok(metrics.panelSecondary.contrast >= 3.5, `${tag}: panel secondary contrast too low (${metrics.panelSecondary.contrast})`);
            assert.ok(metrics.toolbarPrimary.contrast >= 3.5, `${tag}: toolbar primary contrast too low (${metrics.toolbarPrimary.contrast})`);
            assert.ok(metrics.dialogClose.contrast >= 3.0, `${tag}: dialog close icon contrast too low (${metrics.dialogClose.contrast})`);

            summary.push(`${tag}(transfer=${metrics.transfer.contrast}:1)`);
        }
    }

    assert.deepEqual(pageErrors, [], `Unexpected runtime page errors: ${pageErrors.join('; ')}`);
    console.log(`PASS: verified real-browser computed cascade across all 10 theme×mode combinations: ${summary.join(', ')}`);
} finally {
    await browser.close();
}
