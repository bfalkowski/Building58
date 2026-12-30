// The main poll never starts an Update for the commit an Update went back from, even after a person checks out
// main, and does start one for a main that moved past it (relay/relay-behind.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { fake } = require('./fake-module.ts');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

test('the poll tries the commit that failed once more, skips it after two failures and takes a newer main', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const was = { dir: process.env.RELAY_UPDATE_DIR, file: process.env.RELAY_GOOD_FILE, state: process.env.RELAY_STATE_DIR };
  process.env.RELAY_UPDATE_DIR = path.join(home, 'folder'); process.env.RELAY_GOOD_FILE = path.join(home, 'good-commit.json'); process.env.RELAY_STATE_DIR = home;
  const rollback = require('../rollback.ts'), behind = require('../relay-behind.ts');
  t.after(() => {
    fake('update.ts', {}); behind.reset();
    for (const [k, v] of [['RELAY_UPDATE_DIR', was.dir], ['RELAY_GOOD_FILE', was.file], ['RELAY_STATE_DIR', was.state]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const started = [];
  fake('update.ts', { leftOff: async () => null, loaded: () => 'good1', updating: () => false, ctxOf: () => ({ log() {} }), run: async () => { started.push(1); return [202, { message: 'ok' }]; } });
  rollback.noteRollback('bad1', 'good1', 'it stopped with exit code 1', ['a line']);
  const look = async (target) => { await behind.check(target, 1000); await behind.check(target, 2000); };

  await look('bad1');
  assert.strictEqual(started.length, 1, 'control: the commit that failed once is tried again');
  rollback.noteRollback('bad1', 'good1', 'it stopped with exit code 1', ['a line']);
  behind.reset();
  await look('bad1');
  assert.strictEqual(started.length, 1, 'not the commit that failed twice');
  await look('new1');
  assert.strictEqual(started.length, 2, 'a main that moved past it');
});

test('without a rollback the poll starts an Update for a newer main as before', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const was = { dir: process.env.RELAY_UPDATE_DIR, file: process.env.RELAY_GOOD_FILE };
  process.env.RELAY_UPDATE_DIR = path.join(home, 'folder'); process.env.RELAY_GOOD_FILE = path.join(home, 'good-commit.json');
  const behind = require('../relay-behind.ts');
  t.after(() => {
    fake('update.ts', {}); behind.reset();
    for (const [k, v] of [['RELAY_UPDATE_DIR', was.dir], ['RELAY_GOOD_FILE', was.file]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(home, { recursive: true, force: true });
  });
  let started = 0;
  fake('update.ts', { leftOff: async () => null, loaded: () => 'good1', updating: () => false, ctxOf: () => ({ log() {} }), run: async () => { started++; return [202, { message: 'ok' }]; } });
  await behind.check('new1', 1000); await behind.check('new1', 2000);
  assert.strictEqual(started, 1);
});

test('a folder left off main files one Needs you item at once with the command, and clears when it is back', async (t) => {
  const behind = require('../relay-behind.ts');
  t.after(() => { fake('update.ts', {}); behind.reset(); });
  let off = { dir: '/room', branch: '' };
  let started = 0;
  fake('update.ts', { leftOff: async () => off, loaded: () => 'good1', updating: () => false, fileRollbackTicket() {}, ctxOf: () => ({ log() {} }), run: async () => { started++; return [409, { message: 'no' }]; } });
  assert.strictEqual(behind.offMainOf(), null);
  await behind.check('good1', 1000);
  assert.deepStrictEqual(behind.offMainOf(), { dir: '/room', branch: '' }, 'at the first look, even when main is the commit it went back to');
  assert.strictEqual(started, 0);
  off = null;
  await behind.check('good1', 2000);
  assert.strictEqual(behind.offMainOf(), null);
});
