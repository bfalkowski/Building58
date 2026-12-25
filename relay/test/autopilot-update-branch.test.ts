// A PR that is behind main is updated with a merge of main: GitHub reports BEHIND only when main requires up-to-date branches, so BEHIND is the sign (relay/autopilot-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../autopilot-plan.ts';
import * as mainMerge from '../main-merge.ts';

const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const green = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (extra?) => Object.assign({ state: 'OPEN', headRefOid: OLD, mergeStateStatus: 'CLEAN', statusCheckRollup: green, body: 'x'.repeat(plan.MIN_BODY) }, extra);
const FILES = ['relay/x.ts'];
const merge = { kind: 'merge', commit: OLD, posted: true };
const step = (p, v) => plan.forPr(p, FILES, v, 1, 2, false, undefined, undefined, 'main', false);

test('behind updates and says it is updating with main, and clean merges', () => {
  const d = step(pr({ mergeStateStatus: 'BEHIND' }), merge);
  assert.strictEqual(d.act, 'update');
  assert.match(d.why, /updating with main/i);
  assert.strictEqual(step(pr(), merge).act, 'merge');
});
test('behind does not update before the review or while CI is not green', () => {
  assert.strictEqual(step(pr({ mergeStateStatus: 'BEHIND' }), null).act, 'wait');
  assert.strictEqual(step(pr({ mergeStateStatus: 'BEHIND', statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] }), merge).act, 'wait');
});
test('a person\'s merge of a reviewed PR that is behind updates too', () => {
  assert.strictEqual(plan.forReviewed(pr({ mergeStateStatus: 'BEHIND' }), merge, 1, 2, false, undefined, undefined, 'main').act, 'update');
  assert.strictEqual(plan.forReviewed(pr(), merge, 1, 2, false, undefined, undefined, 'main').act, 'merge');
});
test('a verdict on the old head counts after an update that adds only main\'s commits', () => {
  const covered = mainMerge.coveredVerdict(merge, mainMerge.coveredHead({ covers: { [OLD]: NEW } }, OLD));
  assert.strictEqual(step(pr({ headRefOid: NEW }), covered).act, 'merge');
  assert.strictEqual(step(pr({ headRefOid: NEW, statusCheckRollup: [] }), covered).act, 'wait', 'it waits for the pipeline check on the new head');
});
test('a Dev commit after the review does not count', () => {
  const covered = mainMerge.coveredVerdict(merge, mainMerge.coveredHead({ covers: {} }, OLD));
  const d = step(pr({ headRefOid: NEW }), covered);
  assert.strictEqual(d.act, 'wait');
  assert.strictEqual(d.cond, 'review-not-on-head');
});

const refusal = (text) => mainMerge.refusal(text);
test('a refused update is told apart: workflows hand over, a conflict goes to the Dev, a moved head waits', () => {
  assert.strictEqual(refusal('gh: refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission (HTTP 422)').kind, 'workflow');
  assert.strictEqual(refusal('merge conflict between base and head (HTTP 422)').kind, 'conflict');
  assert.strictEqual(refusal('expected head sha didn\'t match current head ref. (HTTP 422)').kind, 'moved');
  assert.strictEqual(refusal('gh did not answer in time').kind, 'failed');
});
test('another PR updating with main holds the turn, and a PR that is gone or is the same one does not', () => {
  assert.strictEqual(plan.updateTurnOf({ updating: 'pr-1', me: 'pr-2', open: ['pr-1', 'pr-2'] }), 'pr-1');
  assert.strictEqual(plan.updateTurnOf({ updating: 'pr-1', me: 'pr-1', open: ['pr-1'] }), null);
  assert.strictEqual(plan.updateTurnOf({ updating: 'pr-1', me: 'pr-2', open: ['pr-2'] }), null);
  assert.strictEqual(plan.updateTurnOf({ updating: null, me: 'pr-2', open: ['pr-2'] }), null);
});

test('an update that never changes the head hands over after a count of looks, and a head that is no longer BEHIND is let go', () => {
  assert.deepStrictEqual(plan.updateStall({ waits: 0, cap: 3 }), { act: 'wait', waits: 1 });
  assert.deepStrictEqual(plan.updateStall({ waits: 1, cap: 3 }), { act: 'wait', waits: 2 });
  assert.deepStrictEqual(plan.updateStall({ waits: 2, cap: 3 }), { act: 'person', reason: 'update-stuck', waits: 3 });
  assert.strictEqual(plan.updateStall({ waits: plan.UPDATE_WAITS - 2 }).act, 'wait');
  assert.strictEqual(plan.updateStall({ waits: plan.UPDATE_WAITS - 1 }).act, 'person');
  assert.strictEqual(plan.updateSettled({ from: OLD, head: OLD, status: 'CLEAN' }), true, 'GitHub no longer says BEHIND');
  assert.strictEqual(plan.updateSettled({ from: OLD, head: OLD, status: 'UNKNOWN' }), true);
  assert.strictEqual(plan.updateSettled({ from: OLD, head: OLD, status: 'BEHIND' }), false, 'still BEHIND, keep waiting');
  assert.strictEqual(plan.updateSettled({ from: OLD, head: NEW, status: 'CLEAN' }), false, 'the head moved: settleUpdate owns it');
  assert.strictEqual(plan.updateSettled({ from: null, head: OLD, status: 'CLEAN' }), false);
});
