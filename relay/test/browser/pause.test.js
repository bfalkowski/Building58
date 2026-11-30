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
  window.requestAnimationFrame = (f) => { if (f.name === 'frame') window.__raf++; return raf(f); };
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
  const stopped = await count(p);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 1500)));
  assert.strictEqual(await count(p), stopped, 'the room asked for no frame while paused');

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

pageTest('a resize while paused draws the room once', () => o, async (p) => {
  await p.open();
  const page = p.page;
  await page.evaluate(() => window.run.ready());
  await page.evaluate(() => { window.__draws = 0; for (const C of [WebGLRenderingContext, window.WebGL2RenderingContext]) for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const f = C && C.prototype[k]; if (f) C.prototype[k] = function () { window.__draws++; return f.apply(this, arguments); }; } });
  await page.locator('#pause-btn').dispatchEvent('click');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 1500)));
  const before = await page.evaluate(() => window.__draws);
  await page.evaluate(() => { window.dispatchEvent(new Event('resize')); });
  assert.ok(await page.evaluate(() => window.__draws) > before, 'resize drew the room');
  assert.strictEqual(await page.evaluate(() => window.run.state().paused), true);
}, SOFTWARE);

test('with no WebGL a stored pause is ignored: no Pause button, and the room still runs', async () => {
  const n = await office();
  try {
    const p = await n.page();
    try {
      await p.page.addInitScript(() => { try { localStorage.setItem('office.paused', '1'); } catch (e) { void e; } });
      await p.open();
      assert.strictEqual(await p.page.locator('#pause-btn').isHidden(), true);
      assert.strictEqual(await p.page.evaluate(() => window.run.state().paused), false);
    } finally { await p.context.close().catch(() => {}); }
  } finally { await n.stop(); }
});
