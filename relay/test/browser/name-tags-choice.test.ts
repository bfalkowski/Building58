// The name tags over each person start off, and the choice is kept in this browser. run.tags(on, false)
// shows or hides them without changing the kept choice, run.tagsOn() reads the state, and the Name tags button
// follows whoever calls run.tags(). This file checks the choice and the button on the page with no 3D scene
// (?scene=off, relay/test/browser/scene-off.test.ts); what the tags show is in name-tags.test.ts.
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest } from './page.ts';

let o;
test.before(async () => { o = await office({ scene: false }); });
test.after(() => o && o.stop());

pageTest('name tags are off on a fresh page, and stay on after a press and a reload', () => o, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const btn = p.page.locator('#tags-btn');
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), false);
  await btn.click();
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
  await p.page.reload();
  await p.page.evaluate(() => window.run.ready());
  assert.strictEqual(await p.page.locator('#tags-btn').getAttribute('aria-pressed'), 'true');
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), true);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('run.tags(on, false) shows or hides the tags and leaves the kept choice alone, and the button follows', () => o, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const btn = p.page.locator('#tags-btn');
  const kept = () => p.page.evaluate(() => localStorage.getItem('office.tags'));
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  await p.page.evaluate(() => window.run.tags(true, false));
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), true);
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
  assert.notStrictEqual(await kept(), 'on');
  await p.page.evaluate(() => window.run.tags(true));
  assert.strictEqual(await kept(), 'on');
  await p.page.evaluate(() => window.run.tags(false, false));
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), false);
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(await kept(), 'on');
  assert.deepStrictEqual(p.errors, []);
});
