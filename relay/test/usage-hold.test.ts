// The usage hold (Hold new starts above a usage level, off by default): the rule in relay/claude-usage.ts holdProblem, and the start refusal
// in relay/tasks.ts create (409 usage_hold).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
process.env.RELAY_STATE_DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-usage-hold-')));
const test = require('node:test');
const assert = require('node:assert');
const { fake } = require('./fake-module.ts');
const settings: Record<string, any> = { usageHold: true, usageHoldPercent: 80, spendCap: false, wipLimit: 3 };
fake('config.ts', { get: (name) => (name in settings ? settings[name] : undefined) });
const usage = require('../claude-usage.ts');
const tasks = require('../tasks.ts');

const NOW = Date.parse('2026-12-29T12:00:00Z');
const reading = (five, seven) => {
  usage.forget();
  const resets = NOW / 1000 + 3600;
  const w = (u) => (u === null ? undefined : { used_percentage: u, resets_at: resets });
  usage.note({ five_hour: w(five), seven_day: w(seven) }, NOW);
};
const problem = (over = {}) => usage.holdProblem(Object.assign({ on: true, level: 80, view: usage.view(NOW) }, over));

test('the rule holds above the level and not at or below it, for either window', () => {
  reading(81, 10);
  assert.match(problem(), /5-hour usage limit is 81% used, above the 80%/);
  reading(10, 95);
  assert.match(problem(), /weekly usage limit is 95% used/);
  reading(80, 10);
  assert.strictEqual(problem(), null);
});

test('the switch off, or a window with no reading, holds nothing', () => {
  reading(99, 99);
  assert.strictEqual(problem({ on: false }), null);
  reading(null, null);
  assert.strictEqual(problem(), null);
  reading(null, 50);
  assert.strictEqual(problem(), null);
  assert.strictEqual(usage.holdProblem({ on: true, level: 80, view: null }), null);
});

test('a Lead start above the level is refused with usage_hold, and not an own start or when the switch is off', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  reading(95, null);
  const lead = { lead: true, starts: 1 };
  const [code, out] = await tasks.create('c', { title: 'Something', repo: '/nowhere', lead }, { log() {} });
  assert.strictEqual(code, 409);
  assert.strictEqual(out.error, 'usage_hold');
  const [, own] = await tasks.create('c', { title: 'Something', repo: '/nowhere' }, { log() {} });
  assert.notStrictEqual(own.error, 'usage_hold');
  settings.usageHold = false;
  const [, again] = await tasks.create('c', { title: 'Something', repo: '/nowhere', lead }, { log() {} });
  assert.notStrictEqual(again.error, 'usage_hold');
});
