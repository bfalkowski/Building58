// The Waiting list on the room page (office/waits.js; page.js, WebGL off): the work table as one list with four columns, soonest look again first,
// and a plain line for an empty table.
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest } from './page.ts';

let o;
test.before(async () => { o = await office({ scene: false }); });
test.after(() => o && o.stop());

pageTest('Waiting shows the four columns and one row for each thing that waits', () => o, async (p) => {
  await p.open();
  const { page } = p;
  await page.locator('#waits:not([hidden])').waitFor();
  assert.strictEqual(await page.innerText('#waits-title'), 'Waiting');
  assert.strictEqual(await page.innerText('#waits-empty'), 'Nothing waits.');
  assert.strictEqual(await page.locator('#waits-table').isVisible(), false);
  const now = Date.parse('2026-12-27T12:00:00Z'), iso = (ms) => new Date(now + ms).toISOString();
  const row = { item: { kind: 'task', id: 'ab12cd' }, channel: 'office', state: 'in_review', owner: 'relay', code: 'review', reason: 'Its PR waits for a review.', pr: null, since: iso(-20 * 60000), lookAt: iso(5 * 60000), step: 1, tries: 0 };
  await page.clock.setFixedTime(new Date(now));
  await page.route(/\/waits(\?|$)/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, at: iso(0), waits: [row] }) }));
  await page.waitForFunction(() => document.querySelectorAll('#waits-rows tr').length === 1, null, { timeout: 15000 });
  assert.deepStrictEqual(await page.locator('#waits-table th').allInnerTexts(), ['What waits', 'On whom', 'Since', 'Looks again']);
  assert.deepStrictEqual(await page.locator('#waits-rows tr td').allInnerTexts(), ['Task ab12cd (in_review): Its PR waits for a review.', 'the relay, step 1: a relay rule', '20 min ago', 'in 5 min']);
  assert.strictEqual(await page.innerText('#waits-count'), '1');
  assert.strictEqual(await page.locator('#waits-empty').isVisible(), false);
  assert.deepStrictEqual(p.errors, []);
});
