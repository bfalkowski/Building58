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
  const rounds = { started: 0, failNext: 0 };
  const open = [];
  door.exec = (args) => {
    if (args[3].includes('/issues/')) rounds.started++;
    return new Promise((resolve, reject) => open.push(() => {
      if (args[3].includes('/issues/') && rounds.failNext > 0) { rounds.failNext--; reject(new Error('boom')); } else resolve({ err: null, stdout: '[]', stderr: '' });
    }));
  };
  tasks.save = () => {};
  tasks.record = () => {};
  t.after(() => {
    door.exec = real.exec;
    tasks.save = real.save;
    tasks.record = real.record;
  });
  const tick = () => new Promise((r) => setImmediate(r));
  const release = async () => { while (open.length) open.shift()(); await tick(); };
  const done = async (p) => { let ok = false; p.then(() => { ok = true; }, () => { ok = true; }); while (!ok) await release(); };
  return { rounds, tick, done };
}

test('a check asked for while one runs starts one more round after it ends, and two such waiters share it', async (t) => {
  const { rounds, tick, done } = slowGh(t);
  const task = { id: 'T-1', pr: PR, session: false };
  const first = comments.checkOnce('c', task);
  await tick();
  assert.strictEqual(rounds.started, 1);
  const a = comments.checkOnce('c', task), b = comments.checkOnce('c', task);
  await tick();
  assert.strictEqual(rounds.started, 1, 'no second round while the first runs');
  await done(first);
  await tick();
  assert.strictEqual(rounds.started, 2, 'one more round starts after the first ends');
  await done(Promise.all([a, b]));
  assert.strictEqual(rounds.started, 2, 'the two waiters shared it');
});

test('when the shared round fails, both waiters get the failure', async (t) => {
  const { rounds, tick, done } = slowGh(t);
  const task = { id: 'T-2', pr: PR, session: false };
  const first = comments.checkOnce('c', task);
  await tick();
  const a = comments.checkOnce('c', task).then(() => 'ok', (e) => e.message);
  const b = comments.checkOnce('c', task).then(() => 'ok', (e) => e.message);
  await done(first);
  await tick();
  rounds.failNext = 1;
  await done(Promise.all([a, b]));
  assert.deepStrictEqual(await Promise.all([a, b]), ['boom', 'boom']);
  assert.strictEqual(rounds.started, 2);
});

test('when the first check fails, the waiters still get a fresh round', async (t) => {
  const { rounds, tick, done } = slowGh(t);
  const task = { id: 'T-3', pr: PR, session: false };
  rounds.failNext = 1;
  const first = comments.checkOnce('c', task).then(() => 'ok', (e) => e.message);
  await tick();
  const a = comments.checkOnce('c', task), b = comments.checkOnce('c', task);
  await done(first);
  assert.strictEqual(await first, 'boom');
  await tick();
  assert.strictEqual(rounds.started, 2, 'a fresh round starts after the failed one');
  await done(Promise.all([a, b]));
  assert.deepStrictEqual(await Promise.all([a, b]), [true, true]);
  assert.strictEqual(rounds.started, 2);
});
