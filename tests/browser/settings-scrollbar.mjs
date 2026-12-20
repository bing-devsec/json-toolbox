import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import puppeteer from 'puppeteer-core';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { url: { type: 'string' } } });
assert(positionals.length <= 1 && !(values.url && positionals.length), 'Pass an unpacked extension directory or --url <web URL>.');
const dist = positionals.length ? resolve(positionals[0]) : fileURLToPath(new URL('../../dist/', import.meta.url));
const section = '.settings-dialog-wrapper .el-collapse-item__header';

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
  const target = values.url || `chrome-extension://${await browser.installExtension(dist)}/index.html`;
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-classic-scrollbar') === '1');
  await page.locator('.settings-tool-button').click();
  await page.waitForSelector(section, { visible: true });
  const viewport = await page.evaluateHandle(selector => {
    const header = document.querySelector(selector);
    const dialog = header.closest('.settings-dialog-wrapper');
    const body = dialog?.querySelector('.el-dialog__body');
    if (body?.contains(header)) return body;
    throw new Error('Could not locate the settings scroll viewport.');
  }, section);

  const cssInfo = await viewport.evaluate(el => ({
    gutter: getComputedStyle(el).scrollbarGutter,
    webkitWidth: getComputedStyle(el, '::-webkit-scrollbar').width,
  }));
  assert.equal(cssInfo.gutter, 'stable', `Expected scrollbar-gutter: stable on .el-dialog__body, got ${cssInfo.gutter}`);
  assert.equal(cssInfo.webkitWidth, '6px', `Expected 6px WebKit classic scrollbar, got ${cssInfo.webkitWidth}`);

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
  await page.mouse.wheel({ deltaY: expanded.overflow + 100 });
  const atEnd = el => el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
  await page.waitForFunction(atEnd, {}, viewport);

  await page.locator(section).click();
  await settle(page);
  const after = await measure(viewport);
  sameEdges(before, after);
  assert(after.overflow <= 1 && after.horizontalOverflow <= 1, 'Collapsed settings overflow after re-closing.');
  console.log(`PASS: settings header widths ${before.width} → ${expanded.width} → ${after.width} CSS px (6px pure CSS scrollbar with stable gutter).`);
} finally {
  await browser.close();
}
