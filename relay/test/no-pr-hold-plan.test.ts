// The no-PR hold rule (relay/no-pr-hold-plan.ts): each case has one input it must refuse and one it must allow. The clock is the one the test hands in.
import test from 'node:test';
import assert from 'node:assert';
import { stepOf, itemOf, idleOf, holdsStarts, fresh } from '../no-pr-hold-plan.ts';

const MIN = 60000;
const T0 = Date.UTC(2026, 11, 26, 9, 0);
const end = (task, n, extra?) => Object.assign({ kind: 'ended', task, ticket: 'T' + task, at: T0 + n * MIN, last: 'said ' + task, commits: 0 }, extra);
const run = (events) => events.reduce((s, e) => stepOf(s, e).state, fresh());

test('two no-PR ends in a row hold new starts, and one no-PR end holds nothing', () => {
  assert.strictEqual(holdsStarts(run([end(1, 0)])), false);
  const two = run([end(1, 0), end(2, 5)]);
  assert.strictEqual(holdsStarts(two), true);
  assert.strictEqual(two.hold.since, T0 + 5 * MIN);
});

test('one no-PR end between two tasks that made a PR holds nothing, however long the run', () => {
  const s = run([{ kind: 'pr', task: 1 }, end(2, 1), { kind: 'pr', task: 3 }, end(4, 9), { kind: 'pr', task: 5 }]);
  assert.strictEqual(holdsStarts(s), false);
  assert.deepStrictEqual(s.streak, []);
});

test('a PR between two no-PR ends breaks the streak, and a no-PR end with a commit is not one', () => {
  assert.strictEqual(holdsStarts(run([end(1, 0), { kind: 'pr', task: 9 }, end(2, 5)])), false);
  assert.strictEqual(holdsStarts(run([end(1, 0), end(2, 5, { commits: 3 })])), false);
  assert.strictEqual(holdsStarts(run([end(1, 0, { commits: null }), end(2, 5, { commits: null })])), true, 'commits not known counts as none');
});

test('the same task ending twice counts once', () => {
  assert.strictEqual(holdsStarts(run([end(1, 0), end(1, 3)])), false);
});

test('a PR lifts the hold once for each task, and the person answering lifts it', () => {
  const held = run([end(1, 0), end(2, 5)]);
  const lifted = stepOf(held, { kind: 'pr', task: 7 });
  assert.strictEqual(lifted.state.hold, null);
  assert.strictEqual(stepOf(lifted.state, { kind: 'pr', task: 7 }).changed, false);
  const answered = stepOf(held, { kind: 'answered' });
  assert.strictEqual(answered.state.hold, null);
  assert.deepStrictEqual(answered.state.streak, []);
  assert.strictEqual(stepOf(fresh(), { kind: 'answered' }).changed, false);
});

test('a later pair of no-PR ends after a lift is a new hold with a new item id', () => {
  const first = run([end(1, 0), end(2, 5)]);
  const again = run([end(1, 0), end(2, 5), { kind: 'answered' }, end(3, 60), end(4, 70)]);
  assert.notStrictEqual(itemOf(first.hold).id, itemOf(again.hold).id);
});

test('the item holds one line with the last message of each Dev, cut, and none without a hold', () => {
  assert.strictEqual(itemOf(null), null);
  const long = 'x'.repeat(500);
  const item = itemOf(run([end(1, 0, { last: 'I am blocked: no git identity' }), end(2, 5, { last: long })]).hold);
  assert.strictEqual(item.kind, 'no-pr-hold');
  assert.match(item.line, /T1: "I am blocked: no git identity"/);
  assert.match(item.line, /T2: "x{240}"/);
  assert.ok(!/x{241}/.test(item.line));
  assert.ok(item.line.length <= 900);
  assert.match(itemOf(run([end(1, 0, { last: '' }), end(2, 5)]).hold).line, /T1: "no message found"/);
});

test('the idle line names both tickets', () => {
  assert.match(idleOf(run([end(1, 0), end(2, 5)]).hold), /^Held: 2 tasks in a row.*\(T1, T2\)/);
});
