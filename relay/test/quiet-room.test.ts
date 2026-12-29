// The quiet-room watch (relay/quiet-room.ts) with made-up facts: the push, the jam, the Needs you item and the mechanic pass,
// and that the item reaches the Needs you list.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-quiet-room-')));
Object.assign(process.env, { RELAY_STATE_DIR: home, RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json') });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const quiet = require('../quiet-room.ts');
const jams = require('../jams.ts');
const needsPlan = require('../needs-you-plan.ts');

const MIN = 60000;
const T0 = Date.UTC(2026, 11, 26, 8, 0);
const facts = (o?) => Object.assign({ now: T0, on: true, paused: false, limitReached: false, ready: [], prs: [{ ticket: '1895', pr: 'https://github.com/o/r/pull/9' }], idle: 'Nothing in Ready that a person approved', activeAt: T0 - 31 * MIN, mergedAt: 0, quietMs: 30 * MIN, canPush: true }, o);

test('a quiet room runs the fixes once, then shows one item, pushes once, logs one jam; moving work removes the item', async () => {
  const pushed = []; let fixes = 0; let current = facts();
  const run = (at) => quiet.sweep(at, async (line, title) => { pushed.push(title + '|' + line); return true; }, () => ['chan'], async (c, now) => Object.assign({}, current, { now }), async () => { fixes++; });
  await run(T0);
  assert.strictEqual(fixes, 1);
  assert.deepStrictEqual(quiet.needsOf('chan'), []);
  assert.strictEqual(pushed.length, 0);
  await run(T0 + 60000);
  assert.strictEqual(fixes, 1, 'the second pass does not run the fixes again');
  assert.strictEqual(pushed.length, 1);
  assert.match(pushed[0], /^1895 room is quiet\|Open the room: Autopilot has stopped with work left\.$/);
  const items = quiet.needsOf('chan');
  assert.strictEqual(items.length, 1);
  assert.strictEqual(needsPlan.listOf({ seats: [], tasks: [], quietRoom: items })[0].kind, 'quiet-room');
  const logged = jams.listOf('chan').filter((j) => /^quiet-room:/.test(j.fix));
  assert.strictEqual(logged.length, 1);
  assert.strictEqual(logged[0].kind, 'other');
  assert.strictEqual(logged[0].by, 'the relay');
  await run(T0 + 2 * 60000);
  assert.strictEqual(pushed.length, 1, 'no second push in the same period');
  assert.strictEqual(jams.listOf('chan').filter((j) => /^quiet-room:/.test(j.fix)).length, 1);
  await run(T0 + 2 * 60 * MIN + 60000);
  assert.strictEqual(pushed.length, 1, 'none after 2 hours');
  await run(T0 + 6 * 60 * MIN + 60000);
  assert.strictEqual(pushed.length, 2, 'one more after 6 hours');
  assert.match(pushed[1], /^1895 room still quiet\|/);
  current = facts({ activeAt: T0 + 7 * 60 * MIN });
  await run(T0 + 7 * 60 * MIN + 60000);
  assert.deepStrictEqual(quiet.needsOf('chan'), [], 'work moved, so the item goes');
});

test('a paused room pushes nothing and shows nothing', async () => {
  const pushed = [];
  for (let i = 0; i < 3; i++) await quiet.sweep(T0 + i * 60000, async (l) => { pushed.push(l); return true; }, () => ['other'], async (c, now) => Object.assign(facts({ paused: true }), { now }), async () => {});
  assert.deepStrictEqual(pushed, []);
  assert.deepStrictEqual(quiet.needsOf('other'), []);
});

test('a quiet period is kept in the metrics store with its minutes from the first quiet minute, and one with no work counts none', async () => {
  const metrics = require('../metrics.ts');
  const T1 = T0 + 24 * 60 * MIN;
  const run = (c, now, over) => quiet.sweep(now, async () => true, () => [c], async (ch, n) => Object.assign({}, facts({ activeAt: T1 - 31 * MIN }), over, { now: n }), async () => {});
  for (let i = 0; i <= 40; i++) await run('zero', T1 + i * MIN, {});
  for (let i = 0; i <= 40; i++) await run('idle', T1 + i * MIN, { prs: [] });
  const mine = metrics.inputOf('zero', '1d', T1 + 40 * MIN).quiet;
  assert.strictEqual(mine.length, 1);
  assert.strictEqual(mine[0].from, T1 - MIN);
  assert.strictEqual(require('../metrics-plan.ts').quietOf(mine, T1 - 2 * 60 * MIN, T1 + 41 * MIN).total, 41);
  assert.strictEqual(require('../metrics-plan.ts').quietOf(metrics.inputOf('idle', '1d', T1).quiet, T1 - 2 * 60 * MIN, T1 + 41 * MIN).total, 0);
  assert.strictEqual(await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000), true);
  assert.ok(fs.readFileSync(metrics.FILE, 'utf8').includes('"quiet"'), 'saved to the store');
});

test('held tickets with a fake clock: the item at 15 minutes, the push at 30, neither while a task builds', async () => {
  const pushed = [];
  const T2 = T0 + 48 * 60 * MIN;
  let building = false;
  const look = async (c, now) => facts({ now, prs: [], ready: [], held: [{ id: '2186', why: 'In Triage' }], building, activeAt: T2 });
  const run = (at) => quiet.sweep(at, async (l, title) => { pushed.push(title); return true; }, () => ['held'], look, async () => {});
  await run(T2 + 14 * MIN);
  assert.deepStrictEqual(quiet.needsOf('held'), []);
  await run(T2 + 15 * MIN);
  assert.strictEqual(quiet.needsOf('held').length, 1);
  assert.match(quiet.needsOf('held')[0].line, /2186 \(In Triage\)/);
  assert.strictEqual(pushed.length, 0);
  await run(T2 + 30 * MIN);
  assert.strictEqual(pushed.length, 1);
  building = true;
  await run(T2 + 31 * MIN);
  assert.deepStrictEqual(quiet.needsOf('held'), [], 'a building task ends it');
  const other = [];
  building = true;
  for (const m of [15, 30, 60]) await quiet.sweep(T2 + m * MIN, async (l, t) => { other.push(t); return true; }, () => ['busy'], look, async () => {});
  assert.deepStrictEqual(other, []);
  assert.deepStrictEqual(quiet.needsOf('busy'), []);
});
