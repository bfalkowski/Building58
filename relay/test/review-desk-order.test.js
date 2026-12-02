'use strict';
// T-374 follow-ups: a review that waits for a desk is listed only once it could start, and the relay
// checks a finished Dev's checkout for unsaved work once in a while, not every second.
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

test('deskQueue leaves out a follow-up that has to wait for its Dev or for notBefore', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-desk-order-'));
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const n = (x) => 'https://github.com/a/b/pull/' + x;
  const rec = (pending) => ({ count: 1, head: 'h', pending, waits: false });
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify({ c: { prs: {
    [n(1)]: rec({ desk: true, at: 1, from: dir }),
    [n(2)]: rec({ desk: true, at: 2, from: dir, notBefore: Date.now() + 600000 }),
  } } }));
  const reviews = require('../reviews.js');
  assert.deepStrictEqual(reviews.deskQueue('c'), [n(1)]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('freeForReview asks for a checkout\'s unsaved work once in 10 seconds', () => {
  const hold = require('../merge-hold.js');
  let calls = 0;
  hold.unsavedWork = () => { calls += 1; return 'its checkout has 1 uncommitted file'; };
  const terminal = require('../terminal.js');
  const floor = require('../floor.js');
  const tasks = require('../tasks.js'), wasList = tasks.list;
  tasks.list = () => [{ id: 'x', state: 'done', worktree: '/nowhere' }];
  const was = terminal.all, wasQ = terminal.questionOnScreen;
  terminal.questionOnScreen = () => false;
  terminal.all = () => [{ id: 't', task: 'x', cwd: '/nowhere', exited: false, stopped: false, lastActAt: 0 }];
  try {
    for (let i = 0; i < 3; i++) floor.freeForReview('c', 1e9 + i * 1000, () => false, 'for a test');
  } finally { tasks.list = wasList; terminal.all = was; terminal.questionOnScreen = wasQ; }
  assert.ok(calls <= 1, 'asked ' + calls + ' times');
});
