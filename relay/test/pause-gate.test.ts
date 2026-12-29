// While the room is paused (relay/pause.ts), nothing starts a session and nothing is typed into one:
// relay/terminal.ts as it is, relay/delivery.ts with a stand-in for what types. Resume delivers each held
// message once, in the order saved, and a timed pause and a usage-limit pause end by themselves.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { sleep, until } = require('./helpers.ts');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-pause-gate-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_STATE_DIR: home, RELAY_TOLD_HOLD_MS: '50', RELAY_DELIVERY_EVERY_MS: '50' });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const pause = require('../pause.ts');
const real = { ...require('../terminal.ts') };
const typed = [], sessions = [{ id: 's1', sessionId: 'sess-s1', state: 'idle' }];
const stand = Object.assign({}, real, {
  all: () => sessions, leadOf: () => null, find: () => null,
  notSafeToType: (t) => (real.notSafeToType(t || { exited: true }) === 'paused' ? 'paused' : !t ? 'ended' : t.state !== 'idle' ? t.state : null),
  typeIfSafe: (t, text, wanted, done) => { typed.push(text); done(null); }
});
require('./fake-module.ts').plant('terminal.ts', stand);
const delivery = require('../delivery.ts');
const jams = require('../jams.ts');

const wait = async (ms) => { await sleep(ms); };
const ctx = { log: () => {} };

test('paused, no task, reviewer, PM, manager or COO session starts, and a restored one is not refused', () => {
  assert.strictEqual(pause.pause({}, 'c').status, 200);
  assert.strictEqual(pause.isPaused(), true);
  for (const body of [{ task: 'x', cwd: home }, { role: 'reviewer', cwd: home }, { role: 'pm', cwd: home }, { role: 'manager', cwd: home }, { role: 'coo', cwd: home }]) {
    const r = real.start('c', body, ctx);
    assert.strictEqual(r.status, 409, JSON.stringify(body));
    assert.strictEqual(r.body.error, 'paused');
    assert.match(r.body.message, /^Paused by the person at \d\d:\d\d/);
  }
  assert.strictEqual(real.notSafeToType({ id: 'x' }), 'paused');
  assert.strictEqual(pause.resume('the person', 'c').status, 200);
  assert.notStrictEqual(real.notSafeToType({ id: 'x' }), 'paused');
});

test('paused, a saved message waits in its queue, and resume types each one once, in the order saved', async () => {
  const t = sessions[0];
  pause.pause({}, 'c');
  delivery.save('c', { key: 'review news', terminal: t.id, sessionId: t.sessionId, text: 'first' });
  await wait(5);
  delivery.save('c', { key: 'pr comment', terminal: t.id, sessionId: t.sessionId, text: 'second', expiresAt: Date.now() + 800 });
  delivery.save('c', { key: 'lead nudge', to: 'lead', text: 'third' });
  await wait(1500);
  assert.deepStrictEqual(typed, [], 'nothing typed while paused');
  assert.deepStrictEqual(delivery.pending('c').map((d) => [d.key, d.blocked]), [['review news', 'paused'], ['pr comment', 'paused'], ['lead nudge', 'ended']], 'a note waits, with the reason');
  assert.strictEqual(delivery.whyWaits('paused'), 'the room is paused');
  pause.resume('the person', 'c');
  await until(() => typed.length === 2, 'both messages');
  await wait(1200);
  assert.deepStrictEqual(typed, ['first', 'second'], 'each once, in order, and the one with a short deadline did not expire while paused');
  assert.deepStrictEqual(delivery.pending('c').map((d) => d.key), ['lead nudge']);
  delivery.drop('c', 'lead nudge');
});

test('a timed pause resumes by itself at its time, and the person can resume earlier', async () => {
  const soon = Date.now() + 700;
  assert.strictEqual(pause.pause({ until: soon }, 'c').status, 200);
  assert.strictEqual(pause.view().until, new Date(soon).toISOString());
  assert.match(pause.idleLine(), /^Paused by the person at \d\d:\d\d UTC, until (\d{4}-\d\d-\d\d )?\d\d:\d\d UTC$/);
  await until(() => !pause.isPaused(), 'the pause to end by itself');
  assert.strictEqual(pause.pause({ until: Date.now() + 3600000 }, 'c').status, 200);
  assert.strictEqual(pause.resume('the person', 'c').status, 200);
  assert.strictEqual(pause.isPaused(), false);
  assert.strictEqual(pause.resume('the person', 'c').status, 409, 'resume when not paused');
  assert.strictEqual(pause.pause({ until: 'soon' }, 'c').status, 400);
});

test('a usage-limit message pauses the room until its reset time, and says why', async () => {
  const at = Date.now() + 700;
  assert.strictEqual(pause.fromUsageLimit('c', at, 'Ada'), false, 'a pause that ended a moment ago keeps an old message from pausing again');
  fs.writeFileSync(process.env.RELAY_PAUSE_FILE, JSON.stringify({ on: null, ignored: null, resumedAt: 0 }));
  delete require.cache[require.resolve('../pause.ts')];
  const fresh = require('../pause.ts');
  assert.strictEqual(fresh.fromUsageLimit('c', at, 'Ada'), true);
  assert.strictEqual(fresh.view().why, 'usage-limit');
  assert.match(fresh.view().reason, /^Paused because Claude's usage limit was reached at \d\d:\d\d UTC\. It resumes by itself at (\d{4}-\d\d-\d\d )?\d\d:\d\d UTC\.$/);
  assert.strictEqual(fresh.fromUsageLimit('c', at + 5000, 'Bo'), false, 'already paused');
  await until(() => !fresh.isPaused(), 'the reset time');
  const early = Date.now() + 5000;
  fs.writeFileSync(process.env.RELAY_PAUSE_FILE, JSON.stringify({ on: null, ignored: null, resumedAt: 0 }));
  delete require.cache[require.resolve('../pause.ts')];
  const again = require('../pause.ts');
  assert.strictEqual(again.fromUsageLimit('c', early, 'Ada'), true);
  again.resume('the person', 'c');
  fs.writeFileSync(process.env.RELAY_PAUSE_FILE, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(process.env.RELAY_PAUSE_FILE, 'utf8')), { resumedAt: 0 })));
  delete require.cache[require.resolve('../pause.ts')];
  const same = require('../pause.ts');
  assert.strictEqual(same.fromUsageLimit('c', early + 1000, 'Ada'), false, 'the same limit, resumed early by the person, does not pause again');
});

test('each pause and resume is a jam of kind other that starts with pause:, which Metrics leaves out', () => {
  const list = jams.listOf('c');
  const mine = list.filter((j) => /^pause:/.test(j.fix));
  assert.ok(mine.length >= 6, 'logged ' + mine.length);
  assert.ok(mine.every((j) => j.kind === 'other' && j.by === 'the relay'));
  assert.ok(mine.some((j) => /resumed by the person/.test(j.fix)) && mine.some((j) => /paused by the person/.test(j.fix)));
  const plan = require('../metrics-plan.ts');
  const m = plan.build({ now: Date.now(), range: '7d', jams: list, runs: [], tasks: [], hands: [], events: [], reviews: [], desks: [], room: [], pm: [] });
  assert.strictEqual(m.numbers.jamsFixedByHand, 0, 'a paused hour is not a stall');
  assert.ok(!m.stalls.kinds.some((k) => k.kind === 'other'));
});
