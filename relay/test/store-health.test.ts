// The store watch (relay/store-health.ts) with a fake store and a fake clock: the Needs you item, the push, and the line on Health.
import { createRequire } from 'node:module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
const require = createRequire(import.meta.url);
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-store-health-')));
Object.assign(process.env, { RELAY_STATE_DIR: home, NTFY_TOPIC: 'test-topic', RELAY_NEEDS_PUSH: '0' });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const watch = require('../store-health.ts');
const needsPlan = require('../needs-you-plan.ts');
const store = require('../store.ts');

const MIN = 60000, HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 28, 8, 0);
const facts = (o?) => () => Object.assign({ store: 'postgres', queue: 0, lastSaveAt: T0, lastBackupAt: T0 - HOUR, tried: null }, o);

test('a queue that does not drain for 5 minutes gives one item and one push; the item reaches Needs you', async () => {
  const pushed = [];
  const push = async (line, title) => { pushed.push(title + '|' + line); return true; };
  for (let m = 0; m <= 8; m++) await watch.sweep(T0 + m * MIN, push, facts({ queue: 4 }));
  assert.strictEqual(pushed.length, 1);
  assert.match(pushed[0], /^saves are not written\|The store holds 4 unwritten saves/);
  const items = watch.needsOf();
  assert.strictEqual(items.length, 1);
  const listed = needsPlan.listOf({ seats: [], tasks: [], storeHealth: items });
  assert.strictEqual(listed.length, 1);
  assert.strictEqual(listed[0].kind, 'store-queue');
  await watch.sweep(T0 + 9 * MIN, push, facts({ queue: 0 }));
  assert.deepStrictEqual(watch.needsOf(), []);
});

test('a backup of 37 hours gives one item and one push, a backup of 35 hours none', async () => {
  const pushed = [];
  const push = async (line, title) => { pushed.push(title); return true; };
  await watch.sweep(T0 + 20 * MIN, push, facts({ lastBackupAt: T0 + 20 * MIN - 35 * HOUR }));
  await watch.sweep(T0 + 21 * MIN, push, facts({ lastBackupAt: T0 + 21 * MIN - 35 * HOUR }));
  assert.deepStrictEqual(watch.needsOf(), []);
  assert.strictEqual(pushed.length, 0);
  for (let m = 22; m < 26; m++) await watch.sweep(T0 + m * MIN, push, facts({ lastBackupAt: T0 + m * MIN - 37 * HOUR }));
  assert.strictEqual(watch.needsOf().length, 1);
  assert.strictEqual(needsPlan.listOf({ seats: [], tasks: [], storeHealth: watch.needsOf() })[0].kind, 'store-backup');
  assert.strictEqual(pushed.length, 1);
});

test('the files store reports its own writes and an empty queue', () => {
  store.save(path.join(home, 'x.json'), { a: 1 });
  const v = watch.view();
  assert.strictEqual(v.store, 'files');
  assert.strictEqual(v.queue, 0);
  assert.ok(Date.parse(v.lastSaveAt) > 0);
  assert.strictEqual(v.backup, null);
});

test('a stuck ticket mirror reaches Needs you through setMirror: the oldest write of 16 minutes gives a high item, 14 minutes none', async () => {
  const at = Date.UTC(2026, 11, 29, 0, 0);
  let trouble: any = { since: at, queue: 380, ticket: '1963', error: 'did not sign' };
  watch.setMirror(() => null, () => trouble);
  const push = async () => true;
  await watch.sweep(at + 14 * MIN, push);
  assert.deepStrictEqual(watch.needsOf(), []);
  await watch.sweep(at + 16 * MIN, push);
  const listed = needsPlan.listOf({ seats: [], tasks: [], storeHealth: watch.needsOf() });
  assert.deepStrictEqual([listed.length, listed[0].kind, needsPlan.severityOf(listed[0].kind)], [1, 'ticket-mirror', 'high']);
  trouble = null;
  await watch.sweep(at + 17 * MIN, push);
  assert.deepStrictEqual(watch.needsOf(), []);
  watch.setMirror(() => null);
});
