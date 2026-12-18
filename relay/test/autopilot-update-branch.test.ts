// A PR that is behind main is updated with a merge of main when the repo requires up-to-date branches (relay/autopilot-plan.ts, relay/branch-rule.ts).
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../autopilot-plan.ts';
import * as rule from '../branch-rule.ts';
import * as mainMerge from '../main-merge.ts';

const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const green = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (extra?) => Object.assign({ state: 'OPEN', headRefOid: OLD, mergeStateStatus: 'CLEAN', statusCheckRollup: green, body: 'x'.repeat(plan.MIN_BODY) }, extra);
const FILES = ['relay/x.ts'];
const merge = { kind: 'merge', commit: OLD, posted: true };
const step = (p, v, strict) => plan.forPr(p, FILES, v, 1, 2, false, undefined, undefined, 'main', false, strict);

test('behind with strict on updates, and says it is updating with main', () => {
  const d = step(pr({ mergeStateStatus: 'BEHIND' }), merge, true);
  assert.strictEqual(d.act, 'update');
  assert.match(d.why, /updating with main/i);
});
test('behind with strict off still merges, and clean with strict on merges', () => {
  assert.strictEqual(step(pr({ mergeStateStatus: 'BEHIND' }), merge, false).act, 'merge');
  assert.strictEqual(step(pr({ mergeStateStatus: 'BEHIND' }), merge, undefined).act, 'merge');
  assert.strictEqual(step(pr(), merge, true).act, 'merge');
});
test('behind with strict on does not update before the review or while CI is not green', () => {
  assert.strictEqual(step(pr({ mergeStateStatus: 'BEHIND' }), null, true).act, 'wait');
  assert.strictEqual(step(pr({ mergeStateStatus: 'BEHIND', statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] }), merge, true).act, 'wait');
});
test('a verdict on the old head counts after an update that adds only main\'s commits', () => {
  const covered = mainMerge.coveredVerdict(merge, mainMerge.coveredHead({ covers: { [OLD]: NEW } }, OLD));
  assert.strictEqual(step(pr({ headRefOid: NEW }), covered, true).act, 'merge');
  assert.strictEqual(step(pr({ headRefOid: NEW, statusCheckRollup: [] }), covered, true).act, 'wait', 'it waits for the pipeline check on the new head');
});
test('a Dev commit after the review does not count', () => {
  const covered = mainMerge.coveredVerdict(merge, mainMerge.coveredHead({ covers: {} }, OLD));
  const d = step(pr({ headRefOid: NEW }), covered, true);
  assert.strictEqual(d.act, 'wait');
  assert.strictEqual(d.cond, 'review-not-on-head');
});

const refusal = (text) => rule.refusal(text);
test('a refused update is told apart: workflows hand over, a conflict goes to the Dev, a moved head waits', () => {
  assert.strictEqual(refusal('gh: refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission (HTTP 422)').kind, 'workflow');
  assert.strictEqual(refusal('merge conflict between base and head (HTTP 422)').kind, 'conflict');
  assert.strictEqual(refusal('expected head sha didn\'t match current head ref. (HTTP 422)').kind, 'moved');
  assert.strictEqual(refusal('gh did not answer in time').kind, 'failed');
});
test('the strict setting is read from the branch protection, and a refused read counts as off', () => {
  assert.deepStrictEqual(rule.strictOf('{"strict":true,"contexts":["pipeline"]}'), { strict: true });
  assert.deepStrictEqual(rule.strictOf('{"strict":false}'), { strict: false });
  assert.strictEqual(rule.strictOf('not json').strict, false);
  assert.match(rule.strictOf('not json').why, /off/);
});

test('another PR updating with main holds the turn, and a PR that is gone or is the same one does not', () => {
  assert.strictEqual(plan.updateTurnOf({ updating: 'pr-1', me: 'pr-2', open: ['pr-1', 'pr-2'] }), 'pr-1');
  assert.strictEqual(plan.updateTurnOf({ updating: 'pr-1', me: 'pr-1', open: ['pr-1'] }), null);
  assert.strictEqual(plan.updateTurnOf({ updating: 'pr-1', me: 'pr-2', open: ['pr-2'] }), null);
  assert.strictEqual(plan.updateTurnOf({ updating: null, me: 'pr-2', open: ['pr-2'] }), null);
});
