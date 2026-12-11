// The COO's stall watch raises a session silent past the stall time into relay/stuck.ts, and clears it when
// the session goes on (503). A quiet session that still prints is not raised.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import os from 'os';
import path from 'path';

process.env.RELAY_STUCK_FILE = path.join(os.tmpdir(), 'coo-stall-stuck-' + process.pid + '.json');
process.env.RELAY_COO_FILE = path.join(os.tmpdir(), 'coo-stall-coo-' + process.pid + '.json');
const { plant } = require('./fake-module.js');
const fake = (name, exports) => plant(name.replace(/^\.\.\//, ''), exports);
let live = [];
fake('../terminal.js', { all: () => live, everyone: () => [], onEnd() {}, leadOf: () => null });
fake('../tasks.js', { channels: () => [], list: () => [], events: new (require('events'))() });
fake('../delivery.ts', { pending: () => [], onStuck() {} });
fake('../tickets.js', {});
const stuck = require('../stuck.ts');
const coo = require('../coo.ts');

const STALL = 30 * 60 * 1000;
const session = (o) => Object.assign({ id: 'abcdef123456', channel: 't', who: 'Ada', state: 'working', lastActAt: 0, lastOutAt: 0 }, o);
const ids = () => stuck.list('t').map((i) => i.id + ' ' + i.kind);

test.beforeEach(() => { live = []; stuck.reset(); });

test('a session with no hook and no output for the stall time is raised, once, and cleared when it goes on', () => {
  const now = Date.now();
  live = [session({ lastActAt: now - STALL - 60000, lastOutAt: now - STALL - 60000 })];
  coo.noteHook('t', {});
  coo.noteHook('t', {});
  assert.deepStrictEqual(ids(), ['session abcdef123456 dev-idle']);
  assert.match(stuck.list('t')[0].text, /Ada is stuck/);
  live = [session({ lastActAt: Date.now(), lastOutAt: Date.now() })];
  coo.noteHook('t', {});
  assert.deepStrictEqual(ids(), []);
});

test('a quiet session that still prints is not raised', () => {
  const now = Date.now();
  live = [session({ id: 'quiet0000000', lastActAt: now - STALL - 60000, lastOutAt: now - 1000 })];
  coo.noteHook('t', {});
  assert.deepStrictEqual(ids(), []);
  live = [];
});
