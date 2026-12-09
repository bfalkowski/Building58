'use strict';
// The main poll never starts an Update for the commit an Update went back from, even after a person checks out
// main, and does start one for a main that moved past it (relay/relay-behind.ts).
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

test('the poll skips the commit that failed and takes a newer main', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const was = { dir: process.env.RELAY_UPDATE_DIR, file: process.env.RELAY_GOOD_FILE, state: process.env.RELAY_STATE_DIR };
  process.env.RELAY_UPDATE_DIR = path.join(home, 'folder'); process.env.RELAY_GOOD_FILE = path.join(home, 'good-commit.json'); process.env.RELAY_STATE_DIR = home;
  const rollback = require('../rollback.js'), update = require('../update.js'), behind = require('../relay-behind.ts');
  const saved = { loaded: update.loaded, updating: update.updating, ctxOf: update.ctxOf, run: update.run };
  t.after(() => {
    Object.assign(update, saved); behind.reset();
    for (const [k, v] of [['RELAY_UPDATE_DIR', was.dir], ['RELAY_GOOD_FILE', was.file], ['RELAY_STATE_DIR', was.state]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const started = [];
  Object.assign(update, { loaded: () => 'good1', updating: () => false, ctxOf: () => ({ log() {} }), run: async () => { started.push(1); return [202, { message: 'ok' }]; } });
  rollback.noteRollback('bad1', 'good1', 'it stopped with exit code 1', ['a line']);
  const look = async (target) => { await behind.check(target, 1000); await behind.check(target, 2000); };

  await look('bad1');
  assert.strictEqual(started.length, 0, 'not the commit that failed');
  await look('new1');
  assert.strictEqual(started.length, 1, 'a main that moved past it');
});

test('without a rollback the poll starts an Update for a newer main as before', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const was = { dir: process.env.RELAY_UPDATE_DIR, file: process.env.RELAY_GOOD_FILE };
  process.env.RELAY_UPDATE_DIR = path.join(home, 'folder'); process.env.RELAY_GOOD_FILE = path.join(home, 'good-commit.json');
  const update = require('../update.js'), behind = require('../relay-behind.ts');
  const saved = { loaded: update.loaded, updating: update.updating, ctxOf: update.ctxOf, run: update.run };
  t.after(() => {
    Object.assign(update, saved); behind.reset();
    for (const [k, v] of [['RELAY_UPDATE_DIR', was.dir], ['RELAY_GOOD_FILE', was.file]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(home, { recursive: true, force: true });
  });
  let started = 0;
  Object.assign(update, { loaded: () => 'good1', updating: () => false, ctxOf: () => ({ log() {} }), run: async () => { started++; return [202, { message: 'ok' }]; } });
  await behind.check('new1', 1000); await behind.check('new1', 2000);
  assert.strictEqual(started, 1);
});
