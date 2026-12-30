// The bar of a rung (relay/shadow-bar.ts): it is read against the shadow records, too few cases is "not yet"
// whatever the share, a bar changed while shadow runs is marked, a met bar puts one item on Needs you and turns
// nothing on, and only the person sets a bar.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, sessionToken, until } from './helpers.ts';
import { readOf, needsOf } from '../shadow-bar.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-06-30T00:00:00Z');
const cases = (n, matches) => Array.from({ length: n }, (_, i) => ({ k: 'case', channel: 't', rung: 3, move: 'start', id: 'T-' + i, kind: 'feature', result: i < matches ? 'match' : 'wrong', at: new Date(NOW - 8 * DAY + i).toISOString() }));

test('a bar is read against the records: too few cases is not yet whatever the share, and so is too low a share or too few days', () => {
  const met = readOf(3, cases(20, 18), NOW - 8 * DAY, NOW);
  assert.deepStrictEqual([met.state, met.share, met.cases, met.days], ['met', 90, 20, 8]);
  assert.strictEqual(readOf(3, cases(5, 5), NOW - 8 * DAY, NOW).state, 'not-yet', '100% of 5 cases is below the 20 the bar asks');
  assert.strictEqual(readOf(3, cases(20, 15), NOW - 8 * DAY, NOW).state, 'not-yet', '75% is below 80%');
  assert.strictEqual(readOf(3, cases(20, 20).map((r) => ({ ...r, at: new Date(NOW - DAY).toISOString() })), NOW - DAY, NOW).state, 'not-yet', 'one day is below the 7 the bar asks');
  assert.strictEqual(readOf(3, [], null, NOW).state, 'none', 'no switch and no record is no shadow run');
  assert.strictEqual(readOf(3, [], NOW - DAY, NOW).state, 'not-yet', 'a switch with no case yet is not yet');
});

test('only a met bar gives a Needs you line, and it says the numbers and that nothing was turned on', () => {
  const stand = (state) => ({ rung: 3, state, share: 90, cases: 20, matches: 18, days: 8, bar: { share: 80, cases: 20, days: 7, setAt: null }, changedDuringRun: true });
  assert.deepStrictEqual(needsOf([stand('not-yet'), stand('none')]), []);
  const [one, ...rest] = needsOf([stand('met')]);
  assert.strictEqual(rest.length, 0);
  assert.match(one.line, /rung 3 .* is met: 90% agreement over 20 cases in 8 days/);
  assert.match(one.line, /changed during the run/);
  assert.match(one.line, /Nothing was turned on/);
});

test('a bar changed while shadow runs is marked, and a session\'s change is 403', async (t) => {
  const R = await relay();
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const bar = async (rung) => (await R.call('GET', '/shadow')).body.bars.find((b) => b.rung === rung);
  assert.deepStrictEqual([(await bar(3)).bar.share, (await bar(3)).bar.cases, (await bar(3)).bar.days, (await bar(3)).bar.setAt, (await bar(3)).state], [80, 20, 7, null, 'none']);
  assert.strictEqual((await R.call('POST', '/settings', { values: { barShare3: 70 } })).status, 200);
  const set = await bar(3);
  assert.deepStrictEqual([set.bar.share, set.changedDuringRun], [70, false]);
  assert.ok(Date.parse(set.bar.setAt) > 0, 'the bar keeps the time it was set');
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 3, on: true })).status, 200);
  assert.deepStrictEqual([(await bar(3)).state, (await bar(3)).changedDuringRun], ['not-yet', false], 'set before the run: not marked');
  assert.strictEqual((await R.call('POST', '/settings', { values: { barCases3: 5 } })).status, 200);
  assert.strictEqual((await bar(3)).changedDuringRun, true, 'set during the run: marked');
  assert.strictEqual((await bar(4)).changedDuringRun, false, 'another rung is not marked');

  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  const refused = await R.call('POST', '/settings', { values: { barShare3: 1 } }, { 'X-Office-Token': token });
  assert.strictEqual(refused.status, 403);
  assert.strictEqual((await bar(3)).bar.share, 70, 'the session changed nothing');
});

test('a met bar puts one item on Needs you and turns nothing on', async (t) => {
  const first = await relay();
  await first.kill();
  const dir = path.join(first.home, '.office-world');
  const at = (n) => new Date(Date.parse('2020-01-05T00:00:00Z') - n * DAY).toISOString();
  fs.writeFileSync(path.join(dir, 'shadow.json'), JSON.stringify({ t: { 3: { since: Date.parse('2020-01-01T00:00:00Z') } } }));
  fs.writeFileSync(path.join(dir, 'shadow.jsonl'), Array.from({ length: 3 }, (_, i) => JSON.stringify({ k: 'case', channel: 't', rung: 3, move: 'start', id: 'T-' + i, kind: 'feature', result: 'match', at: at(2 - i * 0.1) })).join('\n') + '\n');
  const R = await relay({}, first.home);
  t.after(() => R.stop());
  const items = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'shadow-bar');
  assert.strictEqual((await items()).length, 0, 'the default bar of 20 cases is not met by 3');
  assert.strictEqual((await R.call('POST', '/settings', { values: { barShare3: 90, barCases3: 3, barDays3: 2 } })).status, 200);
  const found = await items();
  assert.strictEqual(found.length, 1);
  assert.strictEqual((await items()).length, 1, 'still one item');
  assert.match(found[0].line, /rung 3 .* is met: 100% agreement over 3 cases/);
  assert.match(found[0].line, /changed during the run/);
  const after = (await R.call('GET', '/shadow')).body;
  assert.deepStrictEqual(after.rungs.map((r) => [r.rung, r.on, r.active]), [[3, true, true], [4, false, false], [5, false, false]]);
  assert.strictEqual((await R.call('GET', '/autopilot')).body.on, false, 'Autopilot stays off');
  assert.strictEqual((await R.call('POST', '/settings', { values: { barCases3: 4 } })).status, 200);
  assert.strictEqual((await items()).length, 0, 'a bar that is no longer met has no item');
});
