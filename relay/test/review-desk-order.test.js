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

const seat = { calls: 0, answer: 'its checkout has 1 uncommitted file' };
require('../merge-hold.js').unsavedWork = () => { seat.calls += 1; return seat.answer; };
function withDev(run) {
  const terminal = require('../terminal.js'), tasks = require('../tasks.js');
  const chat = require('../chat.js');
  const saved = [terminal.all, terminal.questionOnScreen, terminal.stop, tasks.list, tasks.record, tasks.save, chat.announce];
  const stopped = [];
  tasks.list = () => [{ id: 'x', state: 'done', worktree: '/nowhere' }];
  terminal.questionOnScreen = () => false;
  terminal.all = () => [{ id: 't', task: 'x', cwd: '/nowhere', exited: false, stopped: false, lastActAt: 0 }];
  tasks.record = () => {}; tasks.save = () => {}; chat.announce = () => {};
  terminal.stop = (...a) => { stopped.push(a); return { ok: true }; };
  try { run(require('../floor.js'), stopped); } finally { [terminal.all, terminal.questionOnScreen, terminal.stop, tasks.list, tasks.record, tasks.save, chat.announce] = saved; }
}

test('freeForReview asks for a checkout\'s unsaved work once in 10 seconds', () => {
  seat.calls = 0; seat.answer = 'its checkout has 1 uncommitted file';
  withDev((floor) => { for (let i = 0; i < 3; i++) floor.freeForReview('c', 1e9 + i * 1000, () => false, 'for a test'); });
  assert.strictEqual(seat.calls, 1, 'asked ' + seat.calls + ' times');
});

test('freeForReview never stops a Dev on a cached "clean": it asks again for the one it would stop', () => {
  seat.answer = 'its checkout has 1 uncommitted file';
  withDev((floor, stopped) => {
    seat.answer = null;
    const now = 2e9;
    floor.freeForReview('c2', now, () => false, 'for a test');
    assert.strictEqual(stopped.length, 1, 'a clean checkout is stopped');
    stopped.length = 0;
    seat.answer = 'its checkout has 1 uncommitted file';
    assert.strictEqual(floor.freeForReview('c2', now + 1000, () => false, 'for a test'), null);
    assert.strictEqual(stopped.length, 0, 'the checkout became dirty inside the 10 seconds');
  });
});
