// The Pause button at the bottom of the scene (office/office.js), drawn in software. Paused, the room
// stops its requestAnimationFrame loop and shows a Paused label, and the relay side of the page keeps
// updating. The choice is kept in this browser, so a reload stays paused.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { office, pageTest, SOFTWARE } = require('./page.js');

let o;
test.before(async () => { o = await office({ webgl: true }); });
test.after(() => o && o.stop());

const count = (p) => p.page.evaluate(() => window.__raf);
const watchFrames = (p) => p.page.addInitScript(() => {
  window.__raf = 0;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => { window.__raf++; return raf(f); };
});

pageTest('Pause stops the drawing loop, shows a label, and a second press resumes', () => o, async (p) => {
  await watchFrames(p);
  await p.open();
  const page = p.page;
  const btn = page.locator('#pause-btn');
  await btn.waitFor();
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(await page.locator('#paused-label').isHidden(), true);
  await page.evaluate(() => window.run.ready());

  await btn.dispatchEvent('click');
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
  await page.locator('#paused-label').waitFor();
  assert.strictEqual(await page.evaluate(() => window.run.state().paused), true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const stopped = await count(p) + 0;
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.strictEqual(await count(p), stopped + 2, 'only the test itself asked for frames while paused');

  await btn.dispatchEvent('click');
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(await page.locator('#paused-label').isHidden(), true);
  const before = await count(p);
  await page.waitForFunction((n) => window.__raf > n + 3, before);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

pageTest('a reload stays paused, and the sim still answers while paused', () => o, async (p) => {
  await watchFrames(p);
  await p.open();
  const page = p.page;
  await page.locator('#pause-btn').dispatchEvent('click');
  await page.reload();
  await page.locator('#paused-label').waitFor();
  assert.strictEqual(await page.locator('#pause-btn').getAttribute('aria-pressed'), 'true');
  const s = await page.evaluate(() => window.run.ready());
  assert.ok(s.people >= 1, 'the world still answers ready while paused');
  await page.locator('#pause-btn').dispatchEvent('click');
  assert.strictEqual(await page.evaluate(() => window.localStorage.getItem('office.paused')), '0');
}, SOFTWARE);
