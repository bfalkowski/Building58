// T-374 follow-ups: a review that waits for a desk is listed only once it could start, and the relay
// checks a finished Dev's checkout for unsaved work once in a while, not every second. The no-desk note
// lists at most 9 desks and says none for no desks. holdersOf and freeForReview share one candidate builder.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

test('deskQueue leaves out a follow-up that has to wait for its Dev or for notBefore', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-desk-order-'));
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const n = (x) => 'https://github.com/a/b/pull/' + x;
  const rec = (pending) => ({ count: 1, head: 'h', pending, waits: false });
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify({ c: { prs: {
    [n(1)]: rec({ desk: true, at: 1, from: dir }),
    [n(2)]: rec({ desk: true, at: 2, from: dir, notBefore: Date.now() + 600000 }),
  } } }));
  const reviews = require('../reviews.ts');
  assert.deepStrictEqual(reviews.deskQueue('c'), [n(1)]);
  fs.rmSync(dir, { recursive: true, force: true });
});

const seat = { calls: 0, answer: 'its checkout has 1 uncommitted file' };
require('./fake-module.ts').fake('merge-hold.ts', { unsavedWork: () => { seat.calls += 1; return seat.answer; } });
function withDev(run) {
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), tasks = require('./fake-module.ts').swappable('tasks.ts');
  const { fake } = require('./fake-module.ts');
  const saved = [terminal.all, terminal.questionOnScreen, terminal.stop, tasks.list, tasks.record, tasks.save];
  const stopped = [];
  tasks.list = () => [{ id: 'x', state: 'done', worktree: '/nowhere' }];
  terminal.questionOnScreen = () => false;
  terminal.all = () => [{ id: 't', task: 'x', cwd: '/nowhere', exited: false, stopped: false, lastActAt: 0 }];
  tasks.record = () => {}; tasks.save = () => {}; fake('chat.ts', { announce: () => {} });
  terminal.stop = (...a) => { stopped.push(a); return { ok: true }; };
  try { run(require('../floor.ts'), stopped); } finally { [terminal.all, terminal.questionOnScreen, terminal.stop, tasks.list, tasks.record, tasks.save] = saved; fake('chat.ts', {}); }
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

test('holdersOf names every desk with its holder and why the relay may not stop it', () => {
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), tasks = require('./fake-module.ts').swappable('tasks.ts');
  const saved = [terminal.all, terminal.questionOnScreen, tasks.list];
  tasks.list = () => [{ id: 'a', state: 'review', pr: 'https://github.com/a/b/pull/7', worktree: '/nowhere' }];
  terminal.questionOnScreen = () => false;
  terminal.all = () => [
    { id: 't1', who: 'Ann', task: 'a', cwd: '/nowhere', state: 'working', lastActAt: 0 },
    { id: 't2', who: 'Bo', task: 'a', cwd: '/nowhere', state: 'idle', lastActAt: 0 },
    { id: 't3', who: 'Cy', role: 'pm', state: 'idle', lastActAt: 0 },
    { id: 't4', who: 'Di', lead: true, state: 'idle', lastActAt: 0 },
    { id: 't5', who: 'Ed', role: 'reviewer', reviewOf: 'https://github.com/a/b/pull/7', posted: true, state: 'idle', lastActAt: 0 },
    { id: 't6', who: 'Flo', role: 'reviewer', reviewOf: 'https://github.com/a/b/pull/7', state: 'idle', lastActAt: 0 },
    { id: 't7', who: 'Gus', state: 'waiting', message: 'line one\nline two', lastActAt: 0 },
  ];
  try {
    const list = require('../floor.ts').holdersOf('c3', 3e9, () => false);
    assert.deepStrictEqual(list.map((h) => h.name), ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus']);
    assert.match(list[0].why, /working/);
    assert.match(list[1].why, /PR has not merged/);
    assert.match(list[2].why, /it is the PM/);
    assert.match(list[3].why, /it is the Lead/);
    assert.match(list[4].why, /review is posted/);
    assert.match(list[5].why, /review is not posted/);
    assert.match(list[6].why, /line one line two/);
    assert.ok(list.every((h) => !/\n/.test(h.why)));
  } finally { [terminal.all, terminal.questionOnScreen, tasks.list] = saved; }
});

test('holdersOf says what unsaved work a finished or merged Dev has, and nothing it did not find', () => {
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), tasks = require('./fake-module.ts').swappable('tasks.ts'), { fake } = require('./fake-module.ts');
  const saved = [terminal.all, terminal.questionOnScreen, tasks.list];
  const pr = (n) => 'https://github.com/a/b/pull/' + n;
  tasks.list = () => [
    { id: 'd', state: 'done', pr: pr(1), worktree: '/done-dir' },
    { id: 'm', state: 'review', pr: pr(2), worktree: '/merged-dir' },
  ];
  terminal.questionOnScreen = () => false;
  fake('chat.ts', { prMerged: (c, p) => p === pr(2) });
  terminal.all = () => [
    { id: 'u1', who: 'Dee', task: 'd', cwd: '/done-dir', state: 'idle', lastActAt: 0 },
    { id: 'u2', who: 'Mo', task: 'm', cwd: '/merged-dir', state: 'idle', lastActAt: 0 },
  ];
  try {
    seat.answer = 'its checkout has uncommitted changes';
    let list = require('../floor.ts').holdersOf('c4', 4e9, () => false);
    assert.match(list[0].why, /uncommitted changes/);
    assert.match(list[1].why, /uncommitted changes/);
    seat.answer = null;
    list = require('../floor.ts').holdersOf('c4', 5e9, () => false);
    assert.match(list[0].why, /it may be stopped now/);
    assert.match(list[1].why, /it may be stopped now/);
  } finally { [terminal.all, terminal.questionOnScreen, tasks.list] = saved; fake('chat.ts', {}); }
});

test('holdersOf names a Dev whose task is not on the board, and the relay may not stop it', () => {
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), tasks = require('./fake-module.ts').swappable('tasks.ts');
  const saved = [terminal.all, terminal.questionOnScreen, tasks.list];
  tasks.list = () => [{ id: 'on', state: 'done', worktree: '/nowhere' }];
  terminal.questionOnScreen = () => false;
  terminal.all = () => [{ id: 'g1', who: 'Gone', task: 'missing', cwd: '/nowhere', state: 'idle', lastActAt: 0 }];
  try {
    const list = require('../floor.ts').holdersOf('c5', 6e9, () => false);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].task, 'missing');
    assert.match(list[0].why, /its task is not on the board/);
    assert.strictEqual(require('../floor.ts').freeForReview('c5', 6e9, () => false, 'for a test'), null);
  } finally { [terminal.all, terminal.questionOnScreen, tasks.list] = saved; }
});

test('the no-desk note says none for no desks and stops at 9 desks of long reasons', () => {
  const { noDeskNote } = require('../reviews.ts');
  assert.match(noDeskNote('#2', []), /The desks: none\.$/);
  const long = 'x'.repeat(160);
  const holders = Array.from({ length: 12 }, (_, i) => ({ name: 'Dev' + i, role: 'dev', task: String(100 + i), why: long }));
  const note = noDeskNote('#2', holders);
  assert.match(note, /Dev8 \(dev, task 108\)/);
  assert.ok(!/Dev9/.test(note), 'the tenth desk is left out');
  assert.match(note, /; and 3 more\.$/);
  assert.ok(note.length < 2300, String(note.length));
  assert.ok(!/and \d+ more/.test(noDeskNote('#2', holders.slice(0, 9))), 'nine desks are all listed');
});
