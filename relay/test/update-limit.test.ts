// The limit on a commit that stops the relay at start (relay/update-steps.ts route, strikes, TRIES): after TRIES rollbacks
// on one commit Update stops trying it, and a newer head goes in past it at one step.
import test from 'node:test';
import assert from 'node:assert';
import * as steps from '../update-steps.ts';

const step = (sha, pr) => ({ sha, pr, subject: 'Merge pull request #' + pr });
const back = (failed) => ({ failed, running: 'good', at: '2026-12-30T04:30:00Z' });

test('a commit that failed once is tried again, and one that failed twice is not tried a third time', () => {
  const all = [step('bad', 2415)];
  assert.strictEqual(steps.TRIES, 2);
  assert.deepStrictEqual(steps.route(all, [back('bad')]).take, all, 'one rollback: tried again');
  const r = steps.route(all, [back('bad'), back('bad')]);
  assert.deepStrictEqual(r.take, [], 'two rollbacks: not tried');
  assert.strictEqual(r.blocked.sha, 'bad');
  assert.match(steps.blockedWords(r.blocked, false), /PR 2415.*failed its check 2 times.*until a newer commit changes a relay file/);
});

test('with a failing step 3 and a good head, the way goes straight to the head', () => {
  const all = [step('a', 1), step('b', 2), step('bad', 3), step('d', 4), step('head', 5)];
  const r = steps.route(all, [back('bad'), back('bad')]);
  assert.deepStrictEqual(r.take.map((s) => s.sha), ['head']);
  assert.strictEqual(r.blocked.sha, 'bad');
  assert.strictEqual(r.jump, true);
  const clean = steps.route(all, [back('bad')]);
  assert.deepStrictEqual(clean.take.map((s) => s.sha), ['a', 'b', 'bad', 'd', 'head'], 'control: below the limit every step is taken');
  assert.strictEqual(steps.route(all, [back('bad'), back('bad'), back('head'), back('head')]).take.length, 0, 'a head that failed twice too is not tried');
});
