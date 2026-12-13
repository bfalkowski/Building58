// A Dev's saved session id catches up with its live terminal when the relay starts, if a session event was missed.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'follow-dev-start-'));
process.env.RELAY_STATE_DIR = dir;
const OLD = '11111111-1111-4111-8111-111111111111', NEW = '22222222-2222-4222-8222-222222222222';
const task = (id, terminalId) => ({ id, title: 'T', ticket: null, state: 'building', history: [], owner: { terminal: terminalId, sessionId: OLD } });
process.env.RELAY_TASKS_FILE = path.join(dir, 'tasks.json');
fs.writeFileSync(process.env.RELAY_TASKS_FILE, JSON.stringify({ room: [task('aaaaaa', 'moved'), task('bbbbbb', 'same'), task('cccccc', 'gone')] }));
const terminal = require('./fake-module.ts').swappable('terminal.ts');
const tasks = require('../tasks.ts');

test('a saved Dev session id follows its live terminal at start', (t) => {
  const live = { moved: { id: 'moved', sessionId: NEW }, same: { id: 'same', sessionId: OLD } };
  const real = terminal.find;
  terminal.find = (channel, id) => live[id] || null;
  t.after(() => { terminal.find = real; });
  tasks.followAll();
  const owner = (id) => tasks.list('room').find((x) => x.id === id).owner.sessionId;
  assert.strictEqual(owner('aaaaaa'), NEW, 'a moved session is saved');
  assert.strictEqual(owner('bbbbbb'), OLD, 'an unmoved one stays');
  assert.strictEqual(owner('cccccc'), OLD, 'a task with no live terminal stays');
  assert.strictEqual(JSON.parse(fs.readFileSync(process.env.RELAY_TASKS_FILE, 'utf8')).room[0].owner.sessionId, NEW, 'and written to disk');
});

test('tasks.begin runs it, and a done task with a leftover owner is harmless', (t) => {
  const live = { moved: { id: 'moved', sessionId: NEW } };
  const real = terminal.find;
  terminal.find = (channel, id) => live[id] || null;
  t.after(() => { terminal.find = real; });
  const one = tasks.list('room').find((x) => x.id === 'bbbbbb');
  one.owner = { terminal: 'moved', sessionId: OLD };
  one.state = 'done';
  tasks.begin({ log: () => {} });
  assert.strictEqual(one.owner.sessionId, NEW, 'begin follows the live session');
});
