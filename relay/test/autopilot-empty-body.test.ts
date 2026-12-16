// Autopilot with a PR that has a merge verdict, green checks and an empty description (relay/autopilot.ts, tellEmptyBody).
import fs from 'fs';
import test from 'node:test';
import assert from 'node:assert';

test('the Dev is told once, in words that name gh pr edit and the checkout', () => {
  const source = fs.readFileSync(new URL('../autopilot.ts', import.meta.url), 'utf8');
  assert.match(source, /Your PR\\'s description is empty\. Write it again with the evidence, and run gh pr edit from your checkout\./);
  assert.match(source, /if \(rec\.emptyBodyTold\) return;/);
  assert.match(source, /d\.cond === 'body-empty'\) tellEmptyBody/);
});
test('a wait on an empty description is what the stall hand-over quotes', async () => {
  const plan = await import('../autopilot-plan.ts');
  const r = plan.forPr({ state: 'OPEN', headRefOid: 'a'.repeat(40), mergeStateStatus: 'CLEAN', body: '', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] }, ['relay/x.js'], { kind: 'merge', commit: 'a'.repeat(40), posted: true }, 1, 2);
  assert.strictEqual(plan.stalls({ devBusy: false }), true);
  assert.match(r.why, /description is empty/);
});
