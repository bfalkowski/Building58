// The status of each jam kind (relay/jam-kinds.ts): POST /jams/kinds sets it, a jam of a kind marked fixed is
// flagged cameBack and reaches Needs you once, a jam of an open kind is not, and fixed-not-live turns fixed when
// the relay runs its commit.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay, sessionToken, until } = require('./helpers.ts');

const fresh = () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-jam-kinds-')));
  const saved = process.env.RELAY_JAM_KINDS_FILE;
  process.env.RELAY_JAM_KINDS_FILE = path.join(home, 'jam-kinds.json');
  delete require.cache[require.resolve('../jam-kinds.ts')];
  const kinds = require('../jam-kinds.ts');
  const done = () => { if (saved === undefined) delete process.env.RELAY_JAM_KINDS_FILE; else process.env.RELAY_JAM_KINDS_FILE = saved; delete require.cache[require.resolve('../jam-kinds.ts')]; fs.rmSync(home, { recursive: true, force: true }); };
  return { kinds, done };
};

test('a kind nobody marked is open, and a status needs a known kind, a known status, a good id and, for fixed-not-live, a commit', () => {
  const { kinds, done } = fresh();
  try {
    assert.strictEqual(kinds.statusOf('c', 'tunnel-down'), 'open');
    for (const body of [{ kind: 'nope', status: 'fixed' }, { kind: 'tunnel-down', status: 'done' }, { kind: 'tunnel-down' }, { kind: 'tunnel-down', status: 'fixed', ticket: 'has space' }, { kind: 'tunnel-down', status: 'fixed', commit: 'xyz' }, { kind: 'tunnel-down', status: 'fixed-not-live' }, null]) {
      assert.ok(kinds.set('c', body).error, JSON.stringify(body) + ' is refused');
    }
    assert.strictEqual(kinds.statusOf('c', 'tunnel-down'), 'open', 'a refused status changes nothing');
    const ok = kinds.set('c', { kind: 'tunnel-down', status: 'fixed-not-live', pr: 'https://github.com/o/r/pull/5', commit: 'abc1234' });
    assert.deepStrictEqual([ok.kind, ok.status, ok.commit, ok.ticket], ['tunnel-down', 'fixed-not-live', 'abc1234', null]);
    assert.strictEqual(kinds.list('c').find((k) => k.kind === 'tunnel-down').status, 'fixed-not-live');
    assert.strictEqual(kinds.list('c').find((k) => k.kind === 'other').status, 'open');
  } finally { done(); }
});

test('the first look seeds each kind from the ledger: a listed kind gets its verdict, an unlisted or disputed kind stays open, and the seed is not applied again', () => {
  const { kinds, done } = fresh();
  try {
    assert.deepStrictEqual(['waits-on-state', 'no-new-commit', 'person-merge', 'update-waits'].map((k) => kinds.statusOf('c', k)), ['fixed', 'handled', 'by-design', 'fixed']);
    assert.deepStrictEqual(['tunnel-down', 'other', 'handed-over', 'main-red', 'flake-blocks'].map((k) => kinds.statusOf('c', k)), ['open', 'open', 'open', 'open', 'open']);
    assert.strictEqual(kinds.entryOf('c', 'waits-on-state').ticket, null);
    kinds.set('c', { kind: 'waits-on-state', status: 'open' });
    assert.strictEqual(kinds.statusOf('c', 'waits-on-state'), 'open', 'the person change stands');
    assert.strictEqual(kinds.statusOf('c', 'push-refused'), 'fixed', 'the other seeded kinds stay');
  } finally { done(); }
});

test('fixed-not-live turns fixed when the relay runs a commit that holds the fix, and not before', async () => {
  const { kinds, done } = fresh();
  try {
    kinds.set('c', { kind: 'dev-idle', status: 'fixed-not-live', commit: 'aaaaaaa' });
    kinds.set('c', { kind: 'handed-over', status: 'fixed-not-live', commit: 'bbbbbbb' });
    kinds.set('c', { kind: 'other', status: 'handled' });
    const contains = async (commit) => commit === 'aaaaaaa';
    assert.strictEqual(await kinds.promote(null, contains), 0, 'no running commit, nothing changes');
    assert.strictEqual(await kinds.promote('ccccccc', contains), 1);
    assert.deepStrictEqual(['dev-idle', 'handed-over', 'other'].map((k) => kinds.statusOf('c', k)), ['fixed', 'fixed-not-live', 'handled']);
    assert.strictEqual(await kinds.promote('bbbbbbb', async () => false), 1, 'the running commit itself holds the fix');
    assert.strictEqual(kinds.statusOf('c', 'handed-over'), 'fixed');
    assert.strictEqual(kinds.set('c', { kind: 'other', status: 'fixed-not-live', commit: 'ddddddd' }).status, 'fixed-not-live');
    assert.strictEqual(await kinds.promote('eeeeeee', async () => { throw new Error('git failed'); }), 0, 'a failed check leaves it as it was');
  } finally { done(); }
});

test('one Needs you item for each kind that came back, none for a jam not flagged, and none after 3 days', () => {
  const { kinds, done } = fresh();
  try {
    const now = Date.parse('2026-12-22T12:00:00.000Z');
    const at = (h) => new Date(now - h * 3600000).toISOString();
    const jams = [{ at: at(5), kind: 'dev-idle', fix: 'Nudged.', cameBack: true }, { at: at(2), kind: 'dev-idle', fix: 'Nudged again.', cameBack: true }, { at: at(1), kind: 'handed-over', fix: 'Took it.' }, { at: at(80), kind: 'other', fix: 'Old.', cameBack: true }];
    const items = kinds.itemsOf(jams, now);
    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0].id, 'came-back|dev-idle|' + at(5));
    assert.match(items[0].line, /Dev idle.*came back.*did not hold/);
  } finally { done(); }
});

test('a jam of a fixed kind is flagged came-back and on Needs you, a jam of an open kind is not, and a session token cannot set one', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-jam-kinds-http-')));
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const jam = (kind) => R.call('POST', '/jams', { kind, fix: 'Fixed by hand.' });

  assert.strictEqual((await R.call('GET', '/jams/kinds')).body.kinds.find((k) => k.kind === 'no-first-review').status, 'open');
  assert.strictEqual((await R.call('POST', '/jams/kinds', { kind: 'nope', status: 'fixed' })).status, 400);
  assert.strictEqual((await R.call('POST', '/jams/kinds', { kind: 'no-first-review', status: 'fixed-not-live' })).status, 400);
  const set = await R.call('POST', '/jams/kinds', { kind: 'no-first-review', status: 'fixed', ticket: 'T-5' });
  assert.strictEqual(set.status, 201, JSON.stringify(set.body));
  assert.deepStrictEqual([set.body.kind.status, set.body.kind.ticket], ['fixed', 'T-5']);

  const back = await jam('no-first-review');
  assert.strictEqual(back.body.jam.cameBack, true);
  const open = await jam('dev-idle');
  assert.strictEqual(open.body.jam.cameBack, undefined);
  await jam('no-first-review');
  const listed = (await R.call('GET', '/jams')).body.jams;
  assert.deepStrictEqual(listed.map((j) => j.cameBack === true), [true, false, true]);
  const items = await until(async () => { const r = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'came-back'); return r.length ? r : null; }, 'the came-back item');
  assert.strictEqual(items.length, 1, 'two jams of one kind, one item');
  assert.match(items[0].line, /No first review/);

  const s = (await R.call('POST', '/terminals', { cwd: home })).body;
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
  assert.strictEqual((await R.call('POST', '/jams/kinds', { kind: 'dev-idle', status: 'fixed' }, token)).status, 401);
  assert.strictEqual((await R.call('GET', '/jams/kinds', null, token)).status, 401, 'a Dev\'s token reads nothing here');
  assert.strictEqual((await jam('dev-idle')).body.jam.cameBack, undefined);
});
