// 2186 part 4: an idle Dev with unpushed commits, an unanswered review or no PR is told once (relay/idle-dev-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import { moveOf } from '../idle-dev-plan.ts';

const MIN = 60 * 1000;
const facts = (over: any = {}) => ({
  task: { state: 'building', pr: null, refused: null, told: null, ...(over.task || {}) },
  watch: false,
  dev: { live: 'idle', since: 0, turnAt: 7, denied: null, ...(over.dev || {}) },
  unpushed: 0, now: 16 * MIN, waitMs: 15 * MIN,
  ...Object.fromEntries(Object.entries(over).filter(([k]) => !['task', 'dev'].includes(k))),
});

test('an idle Dev with unpushed commits is told to push, once, and a Dev at work or with all pushed is not', () => {
  const move = moveOf(facts({ unpushed: 2 }));
  assert.strictEqual(move.cause, 'push');
  assert.match(move.text, /2 commits/);
  assert.strictEqual(moveOf(facts({ unpushed: 2, task: { told: move.key } })), null, 'the second check');
  const next = moveOf(facts({ unpushed: 2, dev: { turnAt: 9 }, task: { told: move.key } }));
  assert.ok(next && next.key !== move.key, 'told again after it took a turn');
  for (const live of ['working', 'quiet', 'job', 'waiting', 'stuck', 'gone']) assert.strictEqual(moveOf(facts({ unpushed: 2, dev: { live } })), null, live);
  assert.strictEqual(moveOf(facts({ unpushed: 0, task: { state: 'changes_requested' } })), null, 'pushed, no PR, at changes requested');
});

test('an idle Dev at changes requested with a PR and nothing pushed is told to fix, once', () => {
  const at = { state: 'changes_requested', pr: 'https://github.com/a/b/pull/1' };
  const move = moveOf(facts({ task: at }));
  assert.strictEqual(move.cause, 'review');
  assert.strictEqual(moveOf(facts({ task: { ...at, told: move.key } })), null);
  assert.strictEqual(moveOf(facts({ task: at, now: 2 * MIN })), null, 'just idle: the review message comes first');
  assert.strictEqual(moveOf(facts({ task: { ...at, state: 'in_review' } })), null, 'it pushed and the review restarted');
});

test('the PR watch owns a task with a PR while it is on, so there is one tell', () => {
  const pr = 'https://github.com/a/b/pull/1';
  assert.strictEqual(moveOf(facts({ unpushed: 1, watch: true, task: { pr } })), null);
  assert.ok(moveOf(facts({ unpushed: 1, watch: false, task: { pr } })));
  assert.ok(moveOf(facts({ unpushed: 1, watch: true })), 'watch on, no PR: still ours');
});

test('a building task with no PR and a Dev idle 16 minutes is told, idle 5 minutes is not', () => {
  const move = moveOf(facts());
  assert.strictEqual(move.cause, 'nopr');
  assert.strictEqual(moveOf(facts({ now: 5 * MIN })), null);
  assert.strictEqual(moveOf(facts({ task: { told: move.key } })), null);
});

test('a refused Dev is left to relay/refused.ts', () => {
  assert.strictEqual(moveOf(facts({ dev: { denied: { at: 1 } } })), null);
  assert.strictEqual(moveOf(facts({ task: { refused: { at: 1 } } })), null);
});

test('each tell says what to do, and the idle time is a boundary of exactly the wait', () => {
  assert.match(moveOf(facts({ unpushed: 1 })).text, /1 commit that|1 commit /);
  assert.doesNotMatch(moveOf(facts({ unpushed: 1 })).text, /commits/);
  assert.match(moveOf(facts({ unpushed: 1 })).text, /then open the pull request/);
  assert.doesNotMatch(moveOf(facts({ unpushed: 1, task: { pr: 'https://github.com/a/b/pull/1' } })).text, /open the pull request/);
  assert.match(moveOf(facts({ task: { state: 'changes_requested', pr: 'https://github.com/a/b/pull/1' } })).text, /Fix each blocking/);
  assert.match(moveOf(facts()).text, /open the pull request/);
  assert.ok(moveOf(facts({ now: 15 * MIN })), 'idle exactly the wait');
  assert.strictEqual(moveOf(facts({ now: 15 * MIN - 1 })), null);
  assert.strictEqual(moveOf(facts({ dev: { since: null } })), null);
  assert.strictEqual(moveOf(facts({ task: { state: 'changes_requested', pr: 'https://github.com/a/b/pull/1' }, now: 15 * MIN - 1 })), null);
});
