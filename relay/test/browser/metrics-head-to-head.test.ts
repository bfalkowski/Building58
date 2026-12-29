// The Head-to-head card on Metrics (office/metrics.js): a finished pair shows its two runs as two columns, side by side, and
// a pair with a run still going says which and shows no columns.
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { office, pageTest } from './page.ts';

const NOW = Math.round(performance.timeOrigin + performance.now());
const iso = (at) => new Date(at).toISOString();
const PR = (n) => 'https://github.com/o/r/pull/' + n;
let o, home;
test.before(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-h2h-page-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const task = (id, ticket, pair, side, set, pr, state) => ({ id, ticket, title: 'T', brief: 'B', state, repo: '/r', pr: PR(pr), skillSet: set, headToHead: { id: pair, side, role: 'dev' }, createdAt: iso(NOW - 3600000), history: [{ at: iso(NOW - 3600000), type: 'created' }, { at: iso(NOW - 600000), type: 'ci', head: 'h', result: 'green' }] });
  const verdicts = (kind, mins) => [{ kind, commit: 'abc123', at: iso(NOW - mins * 60000), posted: 'https://x/y' }];
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ t: [
    task('b1', '984', 'p1', 'a', 'ours', 1, 'done'), task('b2', '984', 'p1', 'b', 'theirs', 2, 'done'),
    task('b3', '985', 'p2', 'a', 'ours', 3, 'done'), task('b4', '985', 'p2', 'b', 'theirs', 4, 'building')] }));
  const rec = (v) => ({ verdicts: v, conflictAt: null, handedOver: null });
  fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ t: { on: false, only: null, day: null, merged: 0, notes: [], runs: {}, prs: { [PR(1)]: rec(verdicts('merge', 30)), [PR(2)]: rec(verdicts('merge', 20)), [PR(3)]: rec(verdicts('merge', 10)), [PR(4)]: rec([]) } } }));
  fs.writeFileSync(path.join(dir, 'metrics.json'), JSON.stringify({ findings: [{ pr: PR(1), commit: 'abc123', at: NOW, label: 'wording', weight: 'follow-up', state: 'open', text: 'a nit' }] }));
  o = await office({ scene: false, home });
});
test.after(async () => { if (o) await o.stop(); if (home) fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

pageTest('Metrics shows the two runs of a finished head-to-head in two columns, and says which run is not finished', () => o, async (p) => {
  await p.page.addInitScript(() => window.localStorage.setItem('office.metricsLook', 'plain'));
  await p.page.goto('http://127.0.0.1:' + o.R.port + '/office/metrics.html?channel=t&key=test-key-for-the-relay-tests');
  const done = p.page.locator('#chart-head-to-head .h2h[data-pair="p1"]');
  await done.locator('table').waitFor();
  const heads = await done.locator('thead th[data-side]').allInnerTexts();
  assert.deepStrictEqual(heads, ['Side a', 'Side b']);
  const row = async (name) => done.locator('tbody tr', { has: p.page.locator('th', { hasText: name }) }).locator('td').allInnerTexts();
  assert.deepStrictEqual(await row('Skill set'), ['ours', 'theirs']);
  assert.deepStrictEqual(await row('Review rounds'), ['1', '1']);
  assert.deepStrictEqual(await row('CI'), ['green', 'green']);
  assert.match((await row('Findings of the last round'))[0], /wording/);
  const a = await done.locator('td[data-side="a"]').first().boundingBox();
  const b = await done.locator('td[data-side="b"]').first().boundingBox();
  assert.ok(b.x > a.x + a.width - 1 && Math.abs(a.y - b.y) < 2, 'the two columns sit side by side');
  const open = p.page.locator('#chart-head-to-head .h2h[data-pair="p2"]');
  await open.waitFor();
  assert.match(await open.innerText(), /side b has not ended/);
  assert.strictEqual(await open.locator('table').count(), 0);
});
