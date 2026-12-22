// The jam log (relay/jams.ts): POST /jams and GET /jams for the person only, kept 90 days, and counted in
// Stalls by kind on GET /metrics.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay, sessionToken, until } = require('./helpers.ts');
const jams = require('../jams.ts');

const HOUR = 3600000;
const iso = (at) => new Date(at).toISOString();

test('make keeps a jam, refuses a bad one, and keeps nothing older than 90 days', () => {
  const now = Date.parse('2026-11-24T12:00:00.000Z');
  const ok = jams.make({ kind: 'dev-idle', ticket: 'T-5', pr: 'https://github.com/o/r/pull/5', since: '2026-11-24T10:00:00Z', fix: ' Nudged\nthe Dev. ', by: 'Sam' }, now);
  assert.deepStrictEqual(ok.jam, { at: iso(now), kind: 'dev-idle', ticket: 'T-5', pr: 'https://github.com/o/r/pull/5', since: '2026-11-24T10:00:00.000Z', fix: 'Nudged the Dev.', by: 'Sam' });
  assert.strictEqual(jams.make({ kind: 'other', fix: 'x' }, now).jam.by, 'you');
  for (const body of [{ kind: 'nope', fix: 'x' }, { kind: 'other' }, { kind: 'other', fix: '   ' }, { kind: 'other', fix: 'x'.repeat(201) }, { kind: 'other', fix: 'x', ticket: 'has space' }, { kind: 'other', fix: 'x', since: 'yesterday' }, { kind: 'other', fix: 'x', since: '2026-11-25T00:00:00Z' }, { kind: 'other', fix: 'x', since: '2020-01-01T00:00:00Z' }, null]) {
    assert.ok(jams.make(body, now).error, JSON.stringify(body) + ' is refused');
  }
  const old = [{ at: iso(now - 91 * 24 * HOUR) }, { at: iso(now - 89 * 24 * HOUR) }];
  assert.deepStrictEqual(jams.prune(old, now), [old[1]]);
});

test('make keeps the worker of a relay fix and refuses a worker that is not one of the relay\'s', () => {
  const now = Date.parse('2026-11-24T12:00:00.000Z');
  assert.strictEqual(jams.make({ kind: 'no-first-review', fix: 'x', by: 'the relay', worker: 'mechanic' }, now).jam.worker, 'mechanic');
  assert.strictEqual(jams.make({ kind: 'no-first-review', fix: 'x' }, now).jam.worker, undefined);
  assert.ok(jams.make({ kind: 'no-first-review', fix: 'x', worker: 'nobody' }, now).error);
});

test('record keeps a hand-over by autopilot for each reason, and keeps the jam without a bad ticket or pr', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-jams-record-')));
  const saved = process.env.RELAY_JAMS_FILE;
  process.env.RELAY_JAMS_FILE = path.join(home, 'jams.json');
  delete require.cache[require.resolve('../jams.ts')];
  const fresh = require('../jams.ts');
  try {
    const a = fresh.record('c', { kind: 'handed-over', fix: 'Main kept moving. Reason main-kept-moving.', ticket: 'T-1', pr: 'https://github.com/o/r/pull/1', by: 'autopilot' });
    assert.deepStrictEqual([a.kind, a.by, a.ticket, a.pr], ['handed-over', 'autopilot', 'T-1', 'https://github.com/o/r/pull/1']);
    const b = fresh.record('c', { kind: 'handed-over', fix: 'Reason conflict-dropped.', ticket: 'has space', pr: 'bad pr', by: 'autopilot' });
    assert.deepStrictEqual([b.ticket, b.pr, b.fix], [null, null, 'Reason conflict-dropped.']);
    assert.strictEqual(fresh.listOf('c').length, 2);
  } finally {
    if (saved === undefined) delete process.env.RELAY_JAMS_FILE; else process.env.RELAY_JAMS_FILE = saved;
    delete require.cache[require.resolve('../jams.ts')];
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a jam posted with the person\'s key is kept and listed, a session\'s token gets 403, an unknown kind gets 400, and Stalls by kind counts it', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-jams-')));
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const since = iso(Date.now() - 3 * HOUR);

  const made = await R.call('POST', '/jams', { kind: 'no-first-review', ticket: 'T-9', since, fix: 'Pressed Get a review.', by: 'you' });
  assert.strictEqual(made.status, 201);
  assert.strictEqual(made.body.jam.kind, 'no-first-review');
  await R.call('POST', '/jams', { kind: 'tunnel-down', fix: 'Restarted it.' });

  const listed = await R.call('GET', '/jams?range=1d');
  assert.strictEqual(listed.status, 200);
  assert.deepStrictEqual(listed.body.jams.map((j) => j.kind), ['no-first-review', 'tunnel-down']);
  assert.strictEqual((await R.call('GET', '/jams?range=3d')).status, 400);
  assert.strictEqual((await R.call('POST', '/jams', { kind: 'bogus', fix: 'x' })).status, 400);
  assert.strictEqual((await R.call('POST', '/jams', { kind: 'other', fix: 'x', since: 'later' })).status, 400);

  const m = (await R.call('GET', '/metrics?range=7d')).body;
  const by = Object.fromEntries(m.stalls.kinds.map((k) => [k.kind, k]));
  assert.deepStrictEqual(by['no-first-review'].hand, { count: 1, hours: 3 });
  assert.deepStrictEqual(by['tunnel-down'].hand, { count: 1, hours: 0 });
  assert.strictEqual(m.numbers.jamsFixedByHand, 2);

  const s = (await R.call('POST', '/terminals', { cwd: home })).body;
  const token = await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  const agent = { 'X-Office-Token': token };
  assert.strictEqual((await R.call('POST', '/jams', { kind: 'other', fix: 'x' }, agent)).status, 403);
  assert.strictEqual((await R.call('GET', '/jams', null, agent)).status, 403);
  const other = await fetch(R.base + '/jams', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests', Host: 'example.com', Origin: 'https://evil.example' } });
  assert.strictEqual(other.status, 403, 'a page from another site gets nothing');
  assert.strictEqual((await R.call('GET', '/jams', null, { Authorization: 'Bearer wrong' })).status, 401);

  const file = JSON.parse(fs.readFileSync(path.join(home, '.office-world', 'jams.json'), 'utf8'));
  assert.strictEqual(file.t.length, 2, 'kept in jams.json in the state folder');
});

test('each jam kind from the stall analysis is kept, and Stalls by kind counts it under its own name', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-jams-')));
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const kinds = ['stuck-job', 'stale-cache', 'out-of-rounds', 'permission-prompt', 'news-behind-menu', 'dev-asks', 'not-needed', 'handover-starts-new', 'flake-blocks', 'push-hold-red-ci', 'update-waits', 'silent-ended'];
  for (const kind of kinds) assert.strictEqual((await R.call('POST', '/jams', { kind, fix: 'Fixed by hand.' })).status, 201, kind);
  assert.deepStrictEqual((await R.call('GET', '/jams?range=1d')).body.jams.map((j) => j.kind), kinds);
  const m = (await R.call('GET', '/metrics?range=7d')).body;
  const by = Object.fromEntries(m.stalls.kinds.map((k) => [k.kind, k]));
  for (const kind of kinds) assert.strictEqual(by[kind].hand.count, 1, kind);
  assert.strictEqual(m.numbers.jamsFixedByHand, kinds.length);
});
