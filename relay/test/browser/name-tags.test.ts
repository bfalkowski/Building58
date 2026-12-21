// What the name tags over each person show: the Lead, the PM and the Manager show their name and role, and a
// reviewer shows the ticket number and title. They follow the scene, so this file draws it in software. The
// choice to show them and the Name tags button are in name-tags-choice.test.ts, on the page with no scene.
// The page hides each tag on its next frame, so a test waits for that, not for the call to return.
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest, SOFTWARE } from './page.ts';

let o;
test.before(async () => { o = await office({ webgl: true }); });
test.after(() => o && o.stop());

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
  await p.page.evaluate(async () => { await window.run.ready(); });
  assert.strictEqual(await p.page.locator('#tags .tag:not([hidden])').count(), 0);
  await p.page.evaluate(() => window.run.tags(true, false));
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

