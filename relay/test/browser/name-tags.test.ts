// The name tags over each person start off, and the choice is kept in this browser. The Lead, the PM and
// the Manager show their name and role, and a reviewer shows the ticket number and title.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest, SOFTWARE } = require('./page.ts');

let o;
test.before(async () => { o = await office({ webgl: true }); });
test.after(() => o && o.stop());

pageTest('name tags are off on a fresh page, and stay on after a press and a reload', () => o, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const btn = p.page.locator('#tags-btn');
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(await p.page.evaluate(() => window.run.tags('state')), false);
  assert.strictEqual(await p.page.locator('#tags .tag:not([hidden])').count(), 0);
  await btn.click();
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
  await p.page.reload();
  await p.page.evaluate(() => window.run.ready());
  assert.strictEqual(await p.page.locator('#tags-btn').getAttribute('aria-pressed'), 'true');
  assert.strictEqual(await p.page.evaluate(() => window.run.tags('state')), true);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);
