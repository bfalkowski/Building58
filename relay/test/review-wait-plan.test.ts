// The review-start limit (relay/review-wait-plan.ts): time is a number the test hands in, so nothing sleeps. Each case has a PR that must still hold the start next to one that must not.
import test from 'node:test';
import assert from 'node:assert';
import { stepOf, holdsOf, jamOf, itemOf, fresh } from '../review-wait-plan.ts';
import { LIMITS } from '../wait-ladder.ts';

const A = 'https://github.com/o/r/pull/1', B = 'https://github.com/o/r/pull/2';
const T0 = 1_000_000_000_000;

test('a review that waits past the limit stops holding the start, and one inside the limit still does', () => {
  const first = stepOf(fresh(), [A], T0);
  assert.deepStrictEqual(first.stuck, []);
  const inside = stepOf(first.state, [A], T0 + LIMITS.reviewMs - 1);
  assert.deepStrictEqual(inside.stuck, [], 'inside the limit it still goes first');
  const late = stepOf(inside.state, [A, B], T0 + LIMITS.reviewMs);
  assert.deepStrictEqual(late.stuck, [A], 'the late review stops holding the start; the one that just began waiting does not');
});

test('one jam for each stuck review, not one for each look', () => {
  let r = stepOf(fresh(), [A], T0);
  r = stepOf(r.state, [A], T0 + LIMITS.reviewMs);
  assert.deepStrictEqual(r.fresh, [A]);
  r = stepOf(r.state, [A, B], T0 + LIMITS.reviewMs + 1000);
  assert.deepStrictEqual(r.fresh, [], 'A is not logged twice');
  r = stepOf(r.state, [A, B], T0 + 2 * LIMITS.reviewMs + 1000);
  assert.deepStrictEqual(r.fresh, [B], 'B is a second stuck review with its own jam');
});

test('a review that starts leaves the list and the wait is forgotten', () => {
  let r = stepOf(fresh(), [A], T0);
  r = stepOf(r.state, [A], T0 + LIMITS.reviewMs);
  r = stepOf(r.state, [], T0 + LIMITS.reviewMs + 1);
  assert.deepStrictEqual(r.stuck, []);
  assert.deepStrictEqual(r.state, fresh());
  r = stepOf(r.state, [A], T0 + 2 * LIMITS.reviewMs);
  assert.deepStrictEqual(r.stuck, [], 'a new wait counts from its own start');
});

test('the limit can be set, and the jam and the item name the PR', () => {
  const r = stepOf(fresh(), [A], T0, { reviewMs: 1000 });
  assert.deepStrictEqual(stepOf(r.state, [A], T0 + 1000, { reviewMs: 1000 }).stuck, [A]);
  assert.deepStrictEqual(stepOf(r.state, [A], T0 + 999, { reviewMs: 1000 }).stuck, []);
  assert.match(jamOf(A, 30).fix, /pull\/1 did not start in 30 minutes/);
  assert.strictEqual(jamOf(A, 30).kind, 'no-first-review');
  const item = itemOf(A, T0, 30);
  assert.strictEqual(item.kind, 'review-stuck');
  assert.strictEqual(item.pr, A);
  assert.match(item.line, /pull\/1/);
});

test('a review that waits on a busy Dev holds no start, and one that can start now does', () => {
  const busy = holdsOf(fresh(), [{ pr: A, canStart: false }, { pr: B, canStart: true }], T0);
  assert.deepStrictEqual(busy.holds, [B]);
  assert.deepStrictEqual(Object.keys(busy.state.since), [B], 'the busy one has no clock');
  const later = holdsOf(busy.state, [{ pr: A, canStart: false }, { pr: B, canStart: true }], T0 + 5 * 60000);
  assert.deepStrictEqual(later.holds, [B]);
  const free = holdsOf(later.state, [{ pr: A, canStart: true }], T0 + 6 * 60000);
  assert.deepStrictEqual(free.holds, [A], 'its clock starts when it can start');
});

test('the idle line stops naming the same PR after 10 minutes', () => {
  assert.strictEqual(LIMITS.reviewMs, 10 * 60000);
  let r = holdsOf(fresh(), [{ pr: A, canStart: true }], T0);
  r = holdsOf(r.state, [{ pr: A, canStart: true }], T0 + 10 * 60000 - 1);
  assert.deepStrictEqual(r.holds, [A], 'inside 10 minutes it still goes first');
  r = holdsOf(r.state, [{ pr: A, canStart: true }], T0 + 10 * 60000);
  assert.deepStrictEqual(r.holds, [], 'at 10 minutes it holds no start');
});
