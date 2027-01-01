// config.every (relay/config.ts): a setting turned on from 0 runs its first call after the short
// first wait, not the full interval. The hold-mark test in autopilot.test.ts turns comment checks
// on with POST /settings and waits on that first call, so a change here fails this small test first (T-301).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'config-every-'));
process.env.RELAY_SETTINGS_FILE = path.join(home, 'settings.json');
delete process.env.RELAY_REVIEW_POLL_SECONDS;
const config = await import('../config.ts');

test('a setting turned on from 0 runs its first call after firstMs, not the full interval', (t) => {
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.strictEqual(config.set({ values: { reviewPollSeconds: 0 } })[0], 200);
  let calls = 0;
  config.every('reviewPollSeconds', () => { calls++; }, 5000);
  t.mock.timers.tick(60 * 1000);
  assert.strictEqual(calls, 0, 'no call while the setting is 0');

  assert.strictEqual(config.set({ values: { reviewPollSeconds: 3600 } })[0], 200);
  t.mock.timers.tick(4999);
  assert.strictEqual(calls, 0, 'not before firstMs');
  t.mock.timers.tick(1);
  assert.strictEqual(calls, 1, 'the first call comes after firstMs (5 seconds), not after an hour');

  t.mock.timers.tick(3600 * 1000 - 1);
  assert.strictEqual(calls, 1, 'the next call waits the full interval');
  t.mock.timers.tick(1);
  assert.strictEqual(calls, 2);
});

test('a slow timer waits twice as long while the pace is 2, a plain timer does not, and the pace applies on the next wait', (t) => {
  t.after(() => config.setPace(() => 1));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.strictEqual(config.set({ values: { reviewPollSeconds: 60 } })[0], 200);
  let pace = 1, slow = 0, plain = 0;
  config.setPace(() => pace);
  config.every('reviewPollSeconds', () => { slow++; }, undefined, 1000, undefined, true);
  config.every('reviewPollSeconds', () => { plain++; });
  pace = 2;
  t.mock.timers.tick(60 * 1000);
  assert.deepStrictEqual([slow, plain], [1, 1], 'the wait that was already set ends on time');
  t.mock.timers.tick(60 * 1000);
  assert.deepStrictEqual([slow, plain], [1, 2], 'the next slow wait is 120 seconds, the plain one 60');
  t.mock.timers.tick(60 * 1000);
  assert.deepStrictEqual([slow, plain], [2, 3]);
  pace = 1;
  t.mock.timers.tick(60 * 1000);
  assert.deepStrictEqual([slow, plain], [2, 4]);
  t.mock.timers.tick(60 * 1000);
  assert.deepStrictEqual([slow, plain], [3, 5], 'back to the full rate once the pace is 1');
});
