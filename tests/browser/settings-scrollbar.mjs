import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import puppeteer from 'puppeteer-core';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { url: { type: 'string' } } });
assert(positionals.length <= 1 && !(values.url && positionals.length), 'Pass an unpacked extension directory or --url <web URL>.');
const dist = positionals.length ? resolve(positionals[0]) : fileURLToPath(new URL('../../dist/', import.meta.url));
const section = '.settings-dialog-wrapper [data-guide-section="theme"] .el-collapse-item__header';

async function measure(viewport) {
  return viewport.evaluate((element, selector) => {
    const header = document.querySelector(selector).getBoundingClientRect();
    return {
      left: header.left, right: header.right, width: header.width,
      overflow: element.scrollHeight - element.clientHeight,
      horizontalOverflow: element.scrollWidth - element.clientWidth,
    };
  }, section);
}

async function settle(page) {
  // Element Plus starts the accordion animation on the next frame.
  await page.evaluate(async () => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const dialog = document.querySelector('.settings-dialog-wrapper');
    await Promise.allSettled(dialog.getAnimations({ subtree: true })
      .filter(animation => animation.timeline === document.timeline && animation.playState === 'running' && animation.effect.getTiming().iterations !== Infinity)
      .map(animation => animation.finished));
  });
}

function sameEdges(baseline, actual) {
  for (const edge of ['left', 'right']) {
    assert(Math.abs(baseline[edge] - actual[edge]) <= 0.5,
      `Settings header ${edge} moved from ${baseline[edge]} to ${actual[edge]} CSS px (width ${baseline.width} → ${actual.width}).`);
  }
}

const browser = await puppeteer.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  headless: true, pipe: true, enableExtensions: !values.url,
  ignoreDefaultArgs: ['--hide-scrollbars'],
  defaultViewport: { width: 1450, height: 940 },
  args: [
    '--disable-features=OverlayScrollbar,FluentOverlayScrollbar',
    ...(values.url ? [] : ['--enable-unsafe-extension-debugging']),
  ],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const nativeWidth = await page.evaluate(() => {
    const control = document.createElement('div');
    control.style.cssText = 'width:100px;height:100px;overflow:scroll';
    document.body.append(control);
    const width = control.offsetWidth - control.clientWidth;
    control.remove();
    return width;
  });
  console.log(`Native control scrollbar: ${nativeWidth} CSS px`);
  assert(nativeWidth > 0, 'A classic, space-consuming scrollbar is required. Configure the test browser or OS to always show scrollbars.');
  const target = values.url || `chrome-extension://${await browser.installExtension(dist)}/index.html`;
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await page.locator('.json-tool-welcome-dialog .el-dialog__footer button:first-child').click();
  await page.waitForSelector('.json-tool-welcome-dialog', { hidden: true });
  await page.locator('.settings-tool-button').click();
  await page.waitForSelector(section, { visible: true });
  const viewport = await page.evaluateHandle(selector => {
    const header = document.querySelector(selector);
    const dialog = header.closest('.settings-dialog-wrapper');
    for (let el = header.parentElement; el && dialog.contains(el); el = el.parentElement) {
      if (el.hasAttribute('data-overlayscrollbars-viewport') ||
          ['scroll', 'auto'].includes(getComputedStyle(el).overflowY)) return el;
    }
    // The website sets a non-overflowing OverlayScrollbars viewport to hidden.
    const body = dialog.querySelector('.el-dialog__body');
    if (body?.contains(header)) return body;
    throw new Error('Could not locate the settings scroll viewport.');
  }, section);
  if (await page.$eval(section, el => el.getAttribute('aria-expanded') === 'true')) {
    await page.locator(section).click();
  }
  await settle(page);
  const before = await measure(viewport);
  assert(before.overflow <= 1, `Collapsed settings must fit, got ${before.overflow}px overflow.`);
  await page.locator(section).click();
  await settle(page);
  const expanded = await measure(viewport);
  console.log('Settings geometry:', { before, expanded });
  assert(expanded.overflow > 1, 'Expanded settings must actually overflow.');
  assert(expanded.horizontalOverflow <= 1, 'Horizontal scrollbar appeared.');
  sameEdges(before, expanded);

  const { x, y } = await viewport.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  await page.mouse.move(x, y);
  // Both the extension and the website show their overlay thumb on hover.
  const thumb = '.settings-dialog-wrapper :is(.el-scrollbar__bar.is-vertical > .el-scrollbar__thumb, .os-scrollbar-vertical .os-scrollbar-handle)';
  await page.waitForSelector(thumb, { visible: true });
  const hit = await page.$eval(thumb, el => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  const beforeDrag = await viewport.evaluate(el => el.scrollTop);
  await page.mouse.move(hit.x, hit.y);
  await page.mouse.down();
  try {
    await page.mouse.move(hit.x, hit.y + 40, { steps: 5 });
  } finally {
    await page.mouse.up();
  }
  await page.waitForFunction((el, start) => el.scrollTop > start + 1, {}, viewport, beforeDrag);
  await viewport.evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }));
  await page.mouse.move(x, y);
  await page.mouse.wheel({ deltaY: expanded.overflow + 100 });
  const atEnd = el => el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
  await page.waitForFunction(atEnd, {}, viewport);
  // Start a fresh keyboard trial from the top, independently of wheel momentum.
  await viewport.evaluate(el => { el.focus(); el.scrollTo({ top: 0, behavior: 'instant' }); });
  assert(await viewport.evaluate(el => document.activeElement === el), 'Settings viewport must be keyboard-focusable.');
  assert(await viewport.evaluate(el => el.scrollTop <= 1), 'Keyboard trial must start at the top.');
  await page.keyboard.press('PageDown');
  await page.waitForFunction(atEnd, {}, viewport);
  assert(await viewport.evaluate(el => {
    const last = [...el.querySelectorAll('.el-collapse-item__header')].at(-1);
    const item = last.getBoundingClientRect();
    const viewport = el.getBoundingClientRect();
    return item.top >= viewport.top - 1 && item.bottom <= viewport.bottom + 1;
  }), 'Last settings group must be visible after scrolling to the end.');

  await page.locator(section).click();
  await settle(page);
  const after = await measure(viewport);
  sameEdges(before, after);
  assert(after.overflow <= 1 && after.horizontalOverflow <= 1, 'Collapsed settings overflow after re-closing.');
  console.log(`PASS: settings header widths ${before.width} → ${expanded.width} → ${after.width} CSS px. Thumb drag scrolled; wheel and keyboard reached the last group.`);
} finally {
  await browser.close();
}
