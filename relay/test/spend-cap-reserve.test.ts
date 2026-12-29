// A start that would pass the total spend cap is refused before any checkout is made (relay/tasks.ts create), and
// with Spend cap per ticket off the same start is not refused for spend.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
process.env.RELAY_STATE_DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-spend-reserve-')));
const test = require('node:test');
const assert = require('node:assert');
const { fake } = require('./fake-module.ts');
const settings: Record<string, any> = { spendCap: true, spendCapUsd: 20, spendCapWarnPercent: 80, spendCapReservePercent: 50, spendCapTotalUsd: 5, wipLimit: 3 };
fake('config.ts', { get: (name) => (name in settings ? settings[name] : undefined) });
const tasks = require('../tasks.ts');

test('a start whose reserve passes the total is refused with spend_reserve', async () => {
  const [code, out] = await tasks.create('c', { title: 'Something' }, { log() {} });
  assert.equal(code, 409);
  assert.equal(out.error, 'spend_reserve');
  assert.match(out.message, /\$10\.00 reserved/);
});

test('with the cap off, or no total, the start is not refused for spend', async () => {
  for (const off of [{ spendCap: false }, { spendCapTotalUsd: 0 }]) {
    Object.assign(settings, { spendCap: true, spendCapTotalUsd: 5 }, off);
    const [, out] = await tasks.create('c', { title: 'Something', repo: '/nowhere' }, { log() {} });
    assert.notEqual(out.error, 'spend_reserve');
  }
});

test('a task held at its cap still counts toward the total, and a resume that passes it is refused', () => {
  Object.assign(settings, { spendCap: true, spendCapTotalUsd: 30, spendCapReservePercent: 50 });
  const held = { id: 'h1', ticket: '9', state: 'building', spentUsd: 20, spendCapUsd: 20, spendHold: { kept: false, spentUsd: 20, capUsd: 20 } };
  const other = { id: 'h2', ticket: '10', state: 'building', spentUsd: 20, spendCapUsd: 20, spendHold: { kept: false, spentUsd: 20, capUsd: 20 } };
  tasks.list('c').push(held, other);
  assert.match(tasks.reserveProblem('c', held, 40), /hold \$20\.00 of the \$30\.00 .* needs \$20\.00 reserved/, 'the other held task counts, this one does not');
  assert.equal(tasks.reserveProblem('c', held, 4), null, 'a small enough cap still fits');
  settings.spendCapTotalUsd = 0;
  assert.equal(tasks.reserveProblem('c', held, 40), null, 'no total, no refusal');
  other.spendHold.kept = true;
  settings.spendCapTotalUsd = 30;
  assert.equal(tasks.reserveProblem('c', held, 40), null, 'a task kept stopped holds nothing');
});
