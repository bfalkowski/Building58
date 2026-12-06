'use strict';
// Which processes a done task left running (relay/leftovers-plan.js), from a fake process list shaped like the one
// found on 2026-12-06: relays and test children with their folder in done tasks' checkouts, and one in an open task's.
const test = require('node:test');
const assert = require('node:assert');
const { planOf, cwdOf } = require('../leftovers-plan.js');

const W = '/home/node/.office-world/worktrees/Building58/';
const DONE = W + 'github-store-check-an-issue-first-read-t-b7e7a0', OPEN = W + 'a-done-task-s-test-relays-keep-running-a-bf7349';
const CHECKOUTS = [{ id: 'done1', folder: DONE, done: true }, { id: 'open1', folder: OPEN, done: false }];

test('a done task\'s leftover process is in the plan, and a process in an open task\'s checkout is not', () => {
  const procs = [{ pid: 10, cwd: DONE }, { pid: 11, cwd: DONE + '/relay/test' }, { pid: 12, cwd: OPEN }, { pid: 13, cwd: '/home/node/building58' }, { pid: 14, cwd: null }];
  assert.deepStrictEqual(planOf({ procs, checkouts: CHECKOUTS }), [{ id: 'done1', folder: DONE, pids: [10, 11] }]);
});

test('a folder that only starts with the checkout\'s name is not in it', () => {
  assert.deepStrictEqual(planOf({ procs: [{ pid: 10, cwd: DONE + '-2' }], checkouts: CHECKOUTS }), []);
});

test('a process whose folder was removed is still in the plan', () => {
  assert.strictEqual(cwdOf(DONE + ' (deleted)'), DONE);
  assert.deepStrictEqual(planOf({ procs: [{ pid: 10, cwd: DONE + ' (deleted)' }], checkouts: CHECKOUTS })[0].pids, [10]);
});

test('the deepest checkout decides, so an open task inside a done one keeps its processes', () => {
  const checkouts = [{ id: 'outer', folder: DONE, done: true }, { id: 'inner', folder: DONE + '/nested', done: false }];
  const procs = [{ pid: 10, cwd: DONE + '/nested/relay' }, { pid: 11, cwd: DONE + '/relay' }];
  assert.deepStrictEqual(planOf({ procs, checkouts }), [{ id: 'outer', folder: DONE, pids: [11] }]);
});

test('the pids named in keep are never in the plan', () => {
  assert.deepStrictEqual(planOf({ procs: [{ pid: 10, cwd: DONE }, { pid: 11, cwd: DONE }], checkouts: CHECKOUTS, keep: [10] })[0].pids, [11]);
});

test('processes are grouped by task', () => {
  const other = W + 'match-pr-urls-loosely-in-needs-you-revie-9142dc';
  const checkouts = CHECKOUTS.concat([{ id: 'done2', folder: other, done: true }]);
  const plan = planOf({ procs: [{ pid: 3, cwd: other }, { pid: 2, cwd: DONE }, { pid: 1, cwd: other }], checkouts });
  assert.deepStrictEqual(plan.map((r) => [r.id, r.pids]), [['done2', [1, 3]], ['done1', [2]]]);
});
