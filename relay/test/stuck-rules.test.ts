// The stuck rows (relay/stuck-rules.ts): each row acts on its case and refuses the near miss, names a counted jam kind, and has the owner of relay/stuck.ts.
import test from 'node:test';
import assert from 'node:assert';
import { wanted, ROWS, LEAD_ROWS, WATCHED, PASSES, GONE_MS, jamOf } from '../stuck-rules.ts';
import { JAM_KINDS } from '../metrics-plan.ts';
import { OWNERS } from '../stuck.ts';

const NOW = 10 * 60 * 60 * 1000, MIN = 60000;
const seat = (o?) => Object.assign({ terminal: 'aaaaaaaaaaaa', who: 'Ada', role: 'Dev', live: 'idle', screen: null, stuckJobs: [], since: 0, typedAt: null, task: null }, o);
const ctx = (o?) => Object.assign({ now: NOW, board: { empty: false }, tasks: [], leadFirst: true, limits: { holdMs: 30000, pmIdleMs: 30 * MIN } }, o);
const ids = (seats, c?) => wanted(seats, c || ctx()).map((w) => w.id);
const task = (o?) => Object.assign({ id: 'k1', ticket: 'T-5', state: 'building', pr: null }, o);

test('every row names a counted jam kind and the owner the stuck list gives that kind', () => {
  for (const r of [...ROWS, ...LEAD_ROWS]) assert.ok(Object.hasOwn(JAM_KINDS, r.jam), r.id);
  for (const r of ROWS) assert.strictEqual(OWNERS[r.jam], r.owner, r.id);
  assert.strictEqual(jamOf('menu'), 'menu-open');
  assert.strictEqual(jamOf('nothing'), 'other');
  assert.deepStrictEqual(ROWS.map((r) => r.id), ['menu', 'job', 'idle-pm', 'dev-stopped', 'dev-waits']);
  assert.ok(WATCHED.test('dev-waits aaaaaaaaaaaa') && !WATCHED.test('session aaaaaaaaaaaa'));
});

test('menu: a menu or trust question is wanted, a plain screen and a gone seat are not', () => {
  assert.deepStrictEqual(ids([seat({ screen: 'menu' })]), ['menu aaaaaaaaaaaa']);
  assert.match(wanted([seat({ screen: 'trust' })], ctx())[0].text, /trusts its folder/);
  assert.deepStrictEqual(ids([seat({ screen: null }), seat({ screen: 'menu', live: 'gone' })]), []);
});

test('job: each stuck job is wanted by pid, a seat with none is not', () => {
  assert.deepStrictEqual(ids([seat({ stuckJobs: [{ pid: 4, command: 'sleep 9', minutes: 31 }, { pid: 5, command: 'x', minutes: 40 }] })]), ['job aaaaaaaaaaaa 4', 'job aaaaaaaaaaaa 5']);
  assert.deepStrictEqual(ids([seat()]), []);
});

test('idle-pm: an idle PM with an empty board, quiet for the limit, is wanted; a talked-to PM, a busy board and a Dev are not', () => {
  const empty = ctx({ board: { empty: true } });
  const pm = (o?) => seat({ role: 'PM', since: NOW - 31 * MIN, ...o });
  assert.deepStrictEqual(ids([pm()], empty), ['idle-pm aaaaaaaaaaaa']);
  assert.deepStrictEqual(ids([pm({ typedAt: NOW - MIN })], empty), []);
  assert.deepStrictEqual(ids([pm()]), []);
  assert.deepStrictEqual(ids([pm({ role: 'Dev' })], empty), []);
  assert.deepStrictEqual(ids([pm({ live: 'working' })], empty), []);
});

test('dev-stopped: an idle Dev on a building task with no PR is wanted only with the Lead rung on; a PR, a fresh Dev and a running setup are not', () => {
  const s = seat({ task: 'k1' });
  const c = (t, o?) => ctx({ tasks: [t], ...o });
  assert.deepStrictEqual(ids([s], c(task())), ['dev-stopped aaaaaaaaaaaa']);
  assert.deepStrictEqual(ids([s], c(task(), { leadFirst: false })), []);
  assert.deepStrictEqual(ids([s], c(task({ pr: 'https://x/pull/1' }))), []);
  assert.deepStrictEqual(ids([seat({ task: 'k1', fresh: true })], c(task())), []);
  assert.deepStrictEqual(ids([s], c(task({ setup: { state: 'running' } }))), []);
});

test('dev-waits: an idle Dev on a task in Waiting on you is wanted; a working Dev is not', () => {
  const c = ctx({ tasks: [task({ state: 'waiting_on_you' })] });
  assert.deepStrictEqual(ids([seat({ task: 'k1' })], c), ['dev-waits aaaaaaaaaaaa']);
  assert.deepStrictEqual(ids([seat({ task: 'k1', live: 'working' })], c), []);
});

test('the Lead rows keep the limits the counter uses', () => {
  assert.deepStrictEqual([PASSES, GONE_MS], [3, 60 * MIN]);
  assert.deepStrictEqual(LEAD_ROWS.map((r) => [r.id, r.limit]), [['lead-passes', 3], ['lead-gone', 60 * MIN]]);
});
