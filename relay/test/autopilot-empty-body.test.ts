// The Dev is told once about an empty PR description, told again if it empties again, and the stall hand-over names it (relay/autopilot-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../autopilot-plan.ts';

const empty = { body: '' };
const full = { body: 'x'.repeat(plan.MIN_BODY) };

test('an empty description tells the Dev once, however many passes look at it', () => {
  const rec: any = {};
  assert.strictEqual(plan.emptyBodyTell(rec, empty), true);
  assert.strictEqual(plan.emptyBodyTell(rec, empty), false);
  assert.strictEqual(plan.emptyBodyTell(rec, empty), false);
});
test('a PR with a good description, or read without one, tells nothing', () => {
  assert.strictEqual(plan.emptyBodyTell({}, full), false);
  assert.strictEqual(plan.emptyBodyTell({}, {}), false);
});
test('once the description is back the flag clears, so a second empty one is told again', () => {
  const rec: any = {};
  plan.emptyBodyTell(rec, empty);
  assert.strictEqual(plan.bodyBack(rec, empty), false);
  assert.strictEqual(plan.bodyBack(rec, {}), false, 'a read without a body clears nothing');
  assert.strictEqual(plan.bodyBack(rec, full), true);
  rec.emptyBodyTold = false;
  assert.strictEqual(plan.emptyBodyTell(rec, empty), true);
});
test('the stall hand-over for an empty description says so', () => {
  const step = plan.forPr({ state: 'OPEN', headRefOid: 'a'.repeat(40), mergeStateStatus: 'CLEAN', body: '', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] }, ['relay/x.js'], { kind: 'merge', commit: 'a'.repeat(40), posted: true }, 1, 2);
  assert.match(plan.nothingMoved(20, step.why), /^Nothing moved it for 20 minutes \(The PR's description is empty, so Autopilot does not merge it\.\)\.$/);
  assert.strictEqual(plan.nothingMoved(20, ''), 'Nothing moved it for 20 minutes.');
});
