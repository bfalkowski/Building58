// The name tags over each person start off, and the choice is kept in this browser. The Lead, the PM and
// the Manager show their name and role, and a reviewer shows the ticket number and title. run.tags(on, false)
// shows or hides them without changing the kept choice, run.tagsOn() reads the state, and the Name tags button
// follows whoever calls run.tags(). The tags show and hide on the next drawn frame, which takes seconds in
// software, so the test waits for the page to draw them and does not count them at once.
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest, SOFTWARE } from './page.ts';

let o;
test.before(async () => { o = await office({ webgl: true }); });
test.after(() => o && o.stop());

pageTest('name tags are off on a fresh page, and stay on after a press and a reload', () => o, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const btn = p.page.locator('#tags-btn');
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), false);
  assert.strictEqual(await p.page.locator('#tags .tag:not([hidden])').count(), 0);
  await btn.click();
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
  await p.page.reload();
  await p.page.evaluate(() => window.run.ready());
  assert.strictEqual(await p.page.locator('#tags-btn').getAttribute('aria-pressed'), 'true');
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), true);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

const row = (id, who, extra) => Object.assign({ id, sessionId: id + '-0000-0000-0000-000000000000', who, state: 'working', project: 'repo' }, extra);
const TITLE = 'Follow-ups of PR 931 with a title long enough to be cut short';

pageTest('tags read Paul · Lead with no task line, a reviewer\'s ticket and title, needs you, and the full title in the hover', () => o, async (p) => {
  const rows = [row('lead00000001', 'Paul', { lead: true, work: { role: 'lead', label: 'Lead' } }), row('revaaaaa0001', 'Farah', { work: { role: 'reviewer', label: 'reviewing 933 · ' + TITLE } }), row('revbbbbb0002', 'Gus', { state: 'waiting', message: 'ok?', work: { role: 'reviewer', label: 'reviewing 933 · ' + TITLE } })];
  await p.page.route((u) => u.pathname === '/channels/t/terminals', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch(), body = await res.json();
    if (body.enabled) body.terminals = (body.terminals || []).concat(rows);
    return route.fulfill({ response: res, json: body });
  });
  await p.open();
  await p.page.evaluate(async () => { await window.run.ready(); window.run.tags(true, false); });
  const tag = (name) => p.page.locator('#tags .tag', { has: p.page.locator('b', { hasText: new RegExp('^' + name + '$') }) });
  const byTip = (tip) => p.page.locator('#tags .tag', { has: p.page.locator('span[title=' + JSON.stringify(tip) + ']') });
  const read = (loc) => loc.evaluate((el) => ({ named: el.querySelector('em').textContent, said: el.querySelector('span').textContent, tip: el.querySelector('span').title }));
  await p.page.waitForFunction(() => [...document.querySelectorAll('#tags .tag em')].some((e) => e.textContent === ' · Lead'));
  const lead = await tag('Paul').and(p.page.locator('[data-state=work]')).evaluate((el) => ({ named: el.querySelector('em').textContent, said: el.querySelector('span').textContent }));
  assert.deepStrictEqual([lead.named, lead.said], [' · Lead', '']);
  const full = '933 ' + TITLE;
  await p.page.waitForFunction((f) => [...document.querySelectorAll('#tags .tag span')].some((e) => e.title === f), full);
  const rev = await read(byTip(full));
  assert.strictEqual(rev.named, '');
  assert.ok(rev.said.startsWith('933 Follow-ups') && rev.said.endsWith('…') && rev.said.length <= 36, rev.said);
  assert.strictEqual(rev.tip, full);
  await p.page.waitForFunction(() => [...document.querySelectorAll('#tags .tag span')].some((e) => e.textContent.startsWith('needs you · ')));
  const waiting = await read(byTip('needs you · ' + full));
  assert.ok(waiting.said.startsWith('needs you · 933 Follow-ups'), waiting.said);
  assert.strictEqual(waiting.tip, 'needs you · ' + full);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

pageTest('run.tags(on, false) shows or hides the tags and leaves the kept choice alone, and the button follows', () => o, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const btn = p.page.locator('#tags-btn');
  const kept = () => p.page.evaluate(() => localStorage.getItem('office.tags'));
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  await p.page.evaluate(() => window.run.tags(true, false));
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), true);
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
  await p.page.waitForFunction(() => document.querySelector('#tags .tag:not([hidden])'));
  assert.notStrictEqual(await kept(), 'on');
  await p.page.evaluate(() => window.run.tags(true));
  assert.strictEqual(await kept(), 'on');
  await p.page.evaluate(() => window.run.tags(false, false));
  assert.strictEqual(await p.page.evaluate(() => window.run.tagsOn()), false);
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(await kept(), 'on');
  await p.page.waitForFunction(() => !document.querySelector('#tags .tag:not([hidden])'));
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);
