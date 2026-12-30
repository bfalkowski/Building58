// A hand-over clears itself when its reason no longer holds (569). On 2026-11-27 and 28 PRs handed over for
// red CI or a conflict stayed in Needs you after the cause cleared, until a person moved each card.
import test from 'node:test';
import assert from 'node:assert';
import { handedStillHolds } from '../autopilot-plan.ts';

const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const green = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const red = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const pr = (extra?) => Object.assign({ state: 'OPEN', url: 'https://github.com/a/b/pull/7', headRefOid: OLD, mergeStateStatus: 'CLEAN', statusCheckRollup: green }, extra);
const check = (reason, p, extra?) => handedStillHolds({ reason, head: OLD, pr: p, devRunning: false, ...extra });

test('stalled clears after a push, not before', () => {
  assert.match(check('stalled', pr({ headRefOid: NEW })), /^its Dev pushed bbbbbbb$/);
  assert.strictEqual(check('stalled', pr()), null);
});
test('stalled clears when a review was posted since, with no push', () => {
  assert.match(check('stalled', pr(), { review: 'merge' }), /^a review of PR 7 was posted with the verdict merge$/);
});
test('ci-red clears when CI is green on a newer head, not on the same head or a red one', () => {
  assert.match(check('ci-red', pr({ headRefOid: NEW })), /^CI is green on bbbbbbb/);
  assert.match(check('ci-red', pr()), /^CI is green on aaaaaaa, the same commit that failed: it is green now$/, 'the same commit, green after a rerun');
  for (const [what, rollup] of [['red', red], ['running', [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '' }]], ['no checks', []]] as any[]) assert.strictEqual(check('ci-red', pr({ statusCheckRollup: rollup }), { devRunning: true }), null, 'the same commit, ' + what + ', the Dev runs');
  assert.strictEqual(check('ci-red', pr({ state: 'CLOSED' })), null, 'closed');
  assert.strictEqual(check('ci-red', pr(), { head: null }), null, 'no recorded head, so no same commit to compare');
  assert.strictEqual(check('ci-red', pr({ headRefOid: NEW, statusCheckRollup: red }), { devRunning: true }), null);
  assert.match(check('ci-red', pr({ headRefOid: NEW, statusCheckRollup: [] })), /^CI is running on bbbbbbb, a newer commit than the one that failed$/, 'a newer commit in CI');
  assert.strictEqual(check('ci-red', pr({ headRefOid: OLD, statusCheckRollup: [] })), null, 'the same commit, CI running again');
});
test('2361: ci-red with a red check on the head clears when the Dev is gone, not while it runs or after the person stopped it', () => {
  for (const [what, extra] of [['the same head', {}], ['a newer head', { headRefOid: NEW }]] as any[]) {
    assert.match(check('ci-red', pr({ ...extra, statusCheckRollup: red })), /^CI is red on [ab]{1}\w{6} and its Dev is not running, so its Dev is brought back to fix it$/, what);
    assert.strictEqual(check('ci-red', pr({ ...extra, statusCheckRollup: red }), { devRunning: true }), null, what + ', the Dev runs');
    assert.strictEqual(check('ci-red', pr({ ...extra, statusCheckRollup: red }), { stopped: true }), null, what + ', the person stopped the Dev');
  }
  assert.strictEqual(check('ci-red', pr({ statusCheckRollup: [] })), null, 'no check on the same head stays');
  assert.match(check('ci-red', pr(), { stopped: true }), /green now/, 'a stop does not hold back a green commit');
});
test('conflict-dropped clears when the conflict is gone', () => {
  assert.match(check('conflict-dropped', pr()), /^PR 7 no longer conflicts with main$/);
  assert.strictEqual(check('conflict-dropped', pr({ mergeStateStatus: 'DIRTY' })), null);
  assert.strictEqual(check('conflict-dropped', pr({ mergeStateStatus: 'UNKNOWN' })), null);
});
test('dev-gone clears when the Dev runs again', () => {
  assert.strictEqual(check('dev-gone', pr(), { devRunning: true }), 'its Dev is running again');
  assert.strictEqual(check('dev-gone', pr()), null);
});
test('rounds, protected-file and pr-closed stay with the person', () => {
  const fixed = pr({ headRefOid: NEW });
  for (const reason of ['rounds', 'protected-file', 'pr-closed']) assert.strictEqual(check(reason, fixed, { devRunning: true }), null, reason);
  assert.strictEqual(check('ci-red', pr({ headRefOid: NEW, state: 'CLOSED' })), null);
});

const RED_MAIN = 'Nothing moved it for 30 minutes (Waiting: main is red (CI https://x/1)).';
test('2116: stalled on a red main clears when main is green, not while it is red, unknown or has no run', () => {
  assert.strictEqual(check('stalled', pr(), { why: RED_MAIN, main: 'green' }), 'main is green again');
  for (const main of ['red', 'unknown', 'none', null]) assert.strictEqual(check('stalled', pr(), { why: RED_MAIN, main }), null, String(main));
  assert.strictEqual(check('stalled', pr(), { why: 'Nothing moved it for 30 minutes (Waiting for CI).', main: 'green' }), null, 'a stall that was not about main stays');
});
test('2116: work left out clears when the checkout has no tracked change, not while it has one', () => {
  const why = 'Its Dev stopped, but its checkout has uncommitted changes, so the PR does not hold all its work.';
  assert.match(check('work-left-out', pr(), { why, checkout: 'clean' }), /no uncommitted change to a tracked file/);
  for (const checkout of ['dirty', 'unknown', null]) assert.strictEqual(check('work-left-out', pr(), { why, checkout }), null, String(checkout));
});
test('2116: a closed PR clears none of them', () => {
  const closed = pr({ state: 'CLOSED', headRefOid: NEW });
  assert.strictEqual(check('stalled', closed, { why: RED_MAIN, main: 'green' }), null);
  assert.strictEqual(check('work-left-out', closed, { why: 'x', checkout: 'clean' }), null);
});

test('update-stuck and update-failed clear when the PR is no longer behind main, not while it is behind or unknown', () => {
  for (const reason of ['update-stuck', 'update-failed']) {
    assert.match(check(reason, pr()), /^PR 7 is no longer behind main$/, reason);
    assert.strictEqual(check(reason, pr({ mergeStateStatus: 'BEHIND' })), null, reason);
    assert.strictEqual(check(reason, pr({ mergeStateStatus: 'UNKNOWN' })), null, reason);
    assert.strictEqual(check(reason, pr({ mergeStateStatus: '' })), null, reason);
    assert.strictEqual(check(reason, { ...pr(), state: 'CLOSED' }), null, reason);
  }
});
test('update-workflow clears only when a person pushed and the PR is no longer behind', () => {
  assert.match(check('update-workflow', pr({ headRefOid: NEW })), /^a person updated PR 7 with main \(head bbbbbbb\) and it is no longer behind$/);
  assert.strictEqual(check('update-workflow', pr()), null, 'not pushed');
  assert.strictEqual(check('update-workflow', pr({ headRefOid: NEW, mergeStateStatus: 'BEHIND' })), null, 'pushed but still behind');
});

test('main-kept-moving clears when the PR no longer conflicts, not while it is dirty or unknown', () => {
  assert.match(check('main-kept-moving', pr()), /^PR 7 no longer conflicts with main$/);
  assert.strictEqual(check('main-kept-moving', pr({ mergeStateStatus: 'DIRTY' })), null);
  assert.strictEqual(check('main-kept-moving', pr({ mergeStateStatus: 'UNKNOWN' })), null);
  assert.strictEqual(check('main-kept-moving', { ...pr(), state: 'CLOSED' }), null);
});
test('queue-removed-twice and merge-failed clear on a newer head that CI does not fail and that does not conflict', () => {
  for (const reason of ['queue-removed-twice', 'merge-failed']) {
    assert.match(check(reason, pr({ headRefOid: NEW })), /^its Dev pushed bbbbbbb, a newer commit than the one that .*, and CI is (green|running) on it$/, reason);
    assert.strictEqual(check(reason, pr()), null, reason + ' not pushed');
    assert.strictEqual(check(reason, pr({ headRefOid: NEW, statusCheckRollup: [{ name: 'p', status: 'COMPLETED', conclusion: 'FAILURE' }] })), null, reason + ' red');
    assert.strictEqual(check(reason, pr({ headRefOid: NEW, mergeStateStatus: 'DIRTY' })), null, reason + ' conflicts');
    assert.strictEqual(check(reason, { ...pr({ headRefOid: NEW }), state: 'CLOSED' }), null, reason + ' closed');
  }
});

test('2131 part 3: exhibit clears on meets_policy for the current head, not on another verdict, an older head or none', () => {
  const ok = { verdict: 'meets_policy', commit: OLD };
  assert.match(check('exhibit', pr(), { exhibit: ok }), /^Exhibit says meets_policy at aaaaaaa$/);
  for (const exhibit of [{ verdict: 'needs_person', commit: OLD }, { verdict: 'inconclusive', commit: OLD }, { verdict: 'meets_policy', commit: NEW }, { failed: 'x' }, null]) assert.strictEqual(check('exhibit', pr(), { exhibit }), null);
  assert.strictEqual(check('exhibit', pr({ state: 'CLOSED' }), { exhibit: ok }), null);
});
test('2131 part 3: review-unlisted clears when a review was posted since, not while none was', () => {
  assert.match(check('review-unlisted', pr(), { review: 'merge' }), /^a review of PR 7 was posted with the verdict merge/);
  assert.strictEqual(check('review-unlisted', pr({ headRefOid: NEW })), null, 'a push alone is no review');
  assert.strictEqual(check('review-unlisted', pr({ state: 'CLOSED' }), { review: 'merge' }), null);
});

test('no-ci clears when the head now has checks, in any state, and holds while it has none', () => {
  assert.match(check('no-ci', pr()), /^CI has started on aaaaaaa \(green\)$/);
  assert.match(check('no-ci', pr({ statusCheckRollup: red })), /^CI has started on aaaaaaa \(red\)$/);
  assert.match(check('no-ci', pr({ headRefOid: NEW, statusCheckRollup: [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: null }] })), /^CI has started on bbbbbbb \(pending\)$/);
  assert.strictEqual(check('no-ci', pr({ statusCheckRollup: [] })), null);
  assert.strictEqual(check('no-ci', pr({ statusCheckRollup: [], headRefOid: NEW })), null);
  assert.strictEqual(check('no-ci', pr({ state: 'CLOSED' })), null);
});
