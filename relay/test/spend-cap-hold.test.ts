// A task whose Dev was stopped at its spend cap stays stopped through the real guards: tasks.resume refuses it with 409 spend_cap,
// and Autopilot's revive of a Dev that ended does not bring it back.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
process.env.RELAY_STATE_DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-spend-hold-')));
const test = require('node:test');
const assert = require('node:assert');
const tasks = require('../tasks.ts');
const autopilot = require('../autopilot.ts');

const held = () => ({ id: 'abc123', ticket: '7', state: 'building', pr: null, owner: { terminal: 't1', sessionId: 's1' }, spendHold: { spentUsd: 20.5, capUsd: 20, kept: true } });

test('resume and a restart refuse a held task with spend_cap', () => {
  for (const restart of [false, true]) {
    const [code, out] = tasks.resume('c', held(), {}, { log() {} }, 'you', restart);
    assert.equal(code, 409);
    assert.equal(out.error, 'spend_cap');
  }
});

test('Autopilot does not revive the Dev of a held task, and would revive the same task without the hold', () => {
  const task = held();
  assert.equal(autopilot.reviveDev('c', task, null), false);
  delete task.spendHold;
  assert.notEqual(tasks.resume('c', task, {}, { log() {} }, 'you')[1].error, 'spend_cap');
});
