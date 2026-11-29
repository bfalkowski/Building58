// checkOnce (relay/pr-comments.js): a check asked for while one runs starts one more gh round, and waiters share it.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-check-once-')));
Object.assign(process.env, {
  RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(home, 'ticket-history.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'),
  RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_REVIEW_POLL_SECONDS: '0',
});
const door = require('../gh.js');
const tasks = require('../tasks.js');
const comments = require('../pr-comments.js');

const PR = 'https://github.com/o/r/pull/7';

function slowGh(t) {
  const real = { exec: door.exec, save: tasks.save, record: tasks.record };
  const rounds = { started: 0, ended: 0 };
  const open = [];
  door.exec = (args) => {
    if (args[3].includes('/issues/')) rounds.started++;
    return new Promise((resolve) => open.push(() => { if (args[3].includes('/issues/')) rounds.ended++; resolve({ err: null, stdout: '[]', stderr: '' }); }));
  };
  tasks.save = () => {};
  tasks.record = () => {};
  t.after(() => Object.assign(door, { exec: real.exec }) && Object.assign(tasks, { save: real.save, record: real.record }));
  const release = async () => { while (open.length) open.shift()(); await new Promise((r) => setImmediate(r)); };
  return { rounds, release };
}

test('a check asked for while one runs starts one more round after it ends, and two such waiters share it', async (t) => {
  const { rounds, release } = slowGh(t);
  const task = { id: 'T-1', pr: PR, session: false };
  const done = async (p) => { let ok = false; p.then(() => { ok = true; }); while (!ok) await release(); };
  const first = comments.checkOnce('c', task);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(rounds.started, 1);
  const a = comments.checkOnce('c', task), b = comments.checkOnce('c', task);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(rounds.started, 1, 'no second round while the first runs');
  await done(first);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(rounds.started, 2, 'one more round starts after the first ends');
  await done(Promise.all([a, b]));
  assert.strictEqual(rounds.started, 2, 'the two waiters shared it');
});
