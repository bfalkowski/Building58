// The Metrics card of the manager's pauses by month (relay/pause-months-plan.ts): counts for each month and verdict, the time
// paused, the person's answer over the retro, and a pause that is still on. Then the same through a real relay, where a manager
// pause shows in GET /metrics (relay/incidents.ts, relay/metrics.ts).
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../pause-months-plan.ts';
import * as H from './helpers.ts';

const row = (at, minutes, verdict) => ({ at, minutes, verdict });

test('each month counts its pauses by verdict and adds up the minutes, and a bad row is left out', () => {
  const got = plan.monthsOf([
    row('2026-11-30T23:59:00.000Z', 30, 'no'),
    row('2026-12-01T00:00:00.000Z', 90, 'yes'),
    row('2026-12-10T10:00:00.000Z', 15, 'partly'),
    row('2026-12-11T10:00:00.000Z', 5, null),
    row('2026-12-12T10:00:00.000Z', null, null),
    row('2026-10-02T10:00:00.000Z', 10, 'yes'),
    row('not a time', 99, 'yes'),
    row('2026-12-13T10:00:00.000Z', 20, 'maybe'),
  ]);
  assert.deepStrictEqual(got.months.map((m) => m.month), ['2026-10', '2026-11', '2026-12']);
  assert.deepStrictEqual(got.months[0], { month: '2026-10', pauses: 1, yes: 1, partly: 0, no: 0, none: 0, minutes: 10 });
  assert.deepStrictEqual(got.months[1], { month: '2026-11', pauses: 1, yes: 0, partly: 0, no: 1, none: 0, minutes: 30 });
  assert.deepStrictEqual(got.months[2], { month: '2026-12', pauses: 5, yes: 1, partly: 1, no: 0, none: 3, minutes: 130 });
  assert.deepStrictEqual(got.total, { month: null, pauses: 7, yes: 2, partly: 1, no: 1, none: 3, minutes: 170 });
  assert.deepStrictEqual(plan.monthsOf([]), { months: [], total: { month: null, pauses: 0, yes: 0, partly: 0, no: 0, none: 0, minutes: 0 } });
});

test('a manager pause shows in the metrics by month, with the person\'s answer over the retro', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const token = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  const mgr = await token((await R.call('POST', '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body);
  await R.call('POST', '/settings', { values: { managerPausesRoom: true } });
  const empty = (await R.call('GET', '/metrics')).body.pauses;
  assert.deepStrictEqual(empty.months, []);
  assert.strictEqual((await R.call('POST', '/pause', { why: 'Main is red.' }, mgr)).status, 200);
  const open = (await R.call('GET', '/metrics')).body.pauses;
  assert.deepStrictEqual([open.total.pauses, open.total.none, open.total.minutes], [1, 1, 0], 'a pause still on counts, with no answer and no minutes');
  assert.strictEqual((await R.call('POST', '/resume')).status, 200);
  const id = await H.until(async () => { const p = (await R.call('GET', '/pause/past', undefined, mgr)).body.pauses[0]; return p && p.resumedAt ? p.id : null; }, 'the resume');
  assert.strictEqual((await R.call('POST', '/pause/retro', { id, needed: 'no' }, mgr)).status, 200);
  assert.strictEqual((await R.call('GET', '/metrics')).body.pauses.total.no, 1, 'the retro counts when the person has not answered');
  const done = (await R.call('GET', '/metrics')).body.pauses;
  assert.strictEqual(done.months.length, 1);
  const at = (await R.call('GET', '/pause/past', undefined, mgr)).body.pauses[0].at;
  assert.strictEqual(done.months[0].month, at.slice(0, 7));
  assert.ok(done.total.minutes >= 1);
});
