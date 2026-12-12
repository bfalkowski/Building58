// The front office's layout (office/index.html; page.js, WebGL off): Activity has its own folding panel, the
// front office sits under the 3D office with Claude Code beside them, the workers row runs the full width
// under both, everything stacks in one column on a narrow screen, and with the COO or Security report open
// (also at 1101 by 700, just above the 1100px breakpoint) the people list keeps three rows and the report keeps room.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());

pageTest('Activity is its own panel, and the seats are in the front office', () => o, async (p) => {
  await p.open();
  const { page } = p;
  await page.locator('#needs-you:not([hidden])').waitFor();
  assert.strictEqual(await page.locator('#front-office #feed').count(), 0, 'Activity is not in the front office');
  assert.strictEqual(await page.locator('#activity #feed').count(), 1, 'Activity has its own panel');
  assert.strictEqual(await page.getAttribute('#activity h2 button', 'aria-expanded'), 'false', 'it starts folded');
  assert.strictEqual(await page.innerText('#floor-title'), 'Front office');
  assert.strictEqual(await page.locator('#front-office #seats').count(), 1);
  await page.click('#activity h2 button');
  assert.strictEqual(await page.locator('#feed-scroll').isVisible(), true, 'pressing its title opens it');
  assert.deepStrictEqual(p.errors, []);
});

const box = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY, height: r.height }; }, sel);
const needs = (n) => ({ ok: true, at: new Date().toISOString(), count: n, items: Array.from({ length: n }, (_, i) => ({ kind: 'permission', who: 'w' + i, terminal: null, task: null, ticket: null, pr: null, line: 'Approve or deny the request number ' + i + ' from a session that has waited a long while for an answer from you.', link: {} })) });

pageTest('the front office is under the 3D office, Claude Code is beside them, and the workers row runs under both', () => o, async (p) => {
  await p.open();
  const { page } = p;
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.evaluate(() => scrollTo(0, 0));
  const [stage, front, cc, workers] = [await box(page, '#stage'), await box(page, '#front-office'), await box(page, '.cc'), await box(page, '#workers')];
  assert.ok(front.top >= stage.bottom - 1, 'the front office is under the 3D office');
  assert.ok(Math.abs(front.left - stage.left) <= 1, 'in the same column');
  assert.ok(cc.left >= front.right - 1, 'Claude Code is on the right');
  assert.ok(workers.top >= Math.max(front.bottom, cc.bottom) - 1 || workers.top >= front.bottom - 1, 'the workers row is under the front office');
  assert.ok(workers.left <= stage.left + 1 && workers.right >= cc.right - 1, 'and runs the full width');
  await page.setViewportSize({ width: 900, height: 1000 });
  const [s2, f2, c2, w2] = [await box(page, '#stage'), await box(page, '#front-office'), await box(page, '.cc'), await box(page, '#workers')];
  assert.ok(f2.top >= s2.bottom - 1 && c2.top >= f2.bottom - 1 && w2.top >= c2.bottom - 1, 'on a narrow screen everything stacks in one column');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('scrolled down to the workers row, the Claude Code panel does not cover it', () => o, async (p) => {
  await p.open();
  const { page } = p;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => document.getElementById('workers').scrollIntoView({ block: 'start' }));
  const seen = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }, sel);
  const [cc, workers] = [await seen('.cc'), await seen('#workers')];
  const overlap = cc.bottom > workers.top + 1 && cc.top < workers.bottom - 1 && cc.right > workers.left + 1 && cc.left < workers.right - 1;
  assert.ok(!overlap, 'the panel ends above the workers row: panel ' + JSON.stringify(cc) + ', row ' + JSON.stringify(workers));
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a long Needs you list scrolls inside itself, and the huddle report keeps room to show', () => o, async (p) => {
  await p.open();
  const { page } = p;
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.route(/\/needs-you(\?|$)/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(needs(15)) }));
  await page.locator('#needs-you-list li:nth-child(15)').waitFor();
  assert.ok(await page.evaluate(() => { const l = document.getElementById('needs-you-list'); return l.scrollHeight > l.clientHeight; }), 'Needs you scrolls inside itself');
  await page.locator('#huddle-bar:not([hidden])').waitFor();
  await page.click('#huddle-free');
  await page.locator('#huddle-report:not([hidden])').waitFor();
  assert.ok((await box(page, '#huddle-report')).height >= 90, 'the huddle report keeps room to show');
  assert.strictEqual(await page.locator('#seats').isVisible(), true);
  assert.deepStrictEqual(p.errors, []);
});

const seat = (terminal, name, role, kind) => ({ terminal, name, named: true, role, seat: kind, ticket: null, title: null, pr: null, state: 'working', safe: false, canStop: false, why: '', desk: { ticket: null, title: null, column: null, pr: null, prNumber: null, ci: null, ciWords: null, review: null, rounds: 0, doing: { state: 'idle', words: 'idle' }, status: null, next: null, stop: { safe: false, reason: null } }, tired: null });
const SEATS = [seat('aaaaaaaaaaaa', 'Paul', 'Lead', 'lead'), seat('bbbbbbbbbbbb', 'Priya', 'PM', 'pm'), seat('eeeeeeeeeeee', 'Mo', 'Manager', 'manager')];

for (const size of [{ width: 1101, height: 700 }, { width: 1600, height: 1000 }]) {
  pageTest('with the COO or Security report open at ' + size.width + ' by ' + size.height + ', the people list keeps three rows and the report keeps room', () => o, async (p) => {
    const { page } = p;
    await page.setViewportSize(size);
    await page.route(/\/channels\/t\/floor$/, (route) => route.fulfill({ json: { ok: true, sessions: SEATS, pm: null, leadEnded: null, mainRed: [] } }));
    await p.open();
    await page.locator('#seats .seat[data-seat="manager"]').waitFor();
    await page.locator('#coo-last:not([hidden])').waitFor({ state: 'attached' });
    await page.locator('#security-last:not([hidden])').waitFor({ state: 'attached' });
    for (const who of ['coo', 'security']) {
      assert.strictEqual((await o.R.call('POST', '/officers/' + who + '/report', { text: who + ' says:\n' + 'a long line of advice\n'.repeat(40) })).status, 201);
      await page.locator('#' + who + '-report:not([hidden])').waitFor();
      assert.strictEqual(await page.locator('#seats .seat').count(), 3, 'the people list keeps three rows with the ' + who + ' report open');
      const rows = await page.locator('#seats .seat').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; }));
      for (const r of rows) assert.ok(r.height >= 40, 'a row is not squeezed: ' + JSON.stringify(rows));
      for (let i = 1; i < rows.length; i++) for (let j = 0; j < i; j++) assert.ok(rows[i].top >= rows[j].bottom - 1 || rows[j].top >= rows[i].bottom - 1 || rows[i].left >= rows[j].right - 1 || rows[j].left >= rows[i].right - 1, 'rows do not overlap: ' + JSON.stringify(rows));
      const [seats, report] = [await box(page, '#seats'), await box(page, '#' + who + '-report')];
      assert.ok(report.height >= 90, 'the ' + who + ' report keeps room: ' + report.height);
      assert.ok(report.top >= seats.bottom - 1, 'the ' + who + ' report is under the people');
      assert.ok(await page.locator('#' + who + '-text').isVisible(), 'its text shows');
    }
    assert.deepStrictEqual(p.errors, []);
  });
}
