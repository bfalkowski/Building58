// 868: The conflict handover and the note name why the asks failed: expired unsent, or a turn ended without a merge.
import test from 'node:test';
import assert from 'node:assert';
import { conflictWords } from '../autopilot-plan.ts';

test('asks that ended a turn without a merge say each turn ended, and never say expired', () => {
  const w = conflictWords(false, 'main', '#7', 'abc1234');
  assert.match(w.handover, /each turn ended without it/);
  assert.match(w.again, /after its Dev's turn ended/);
  assert.match(w.jam, /^Conflict dropped: the Dev did not merge main after two asks\.$/);
  for (const text of Object.values(w)) assert.doesNotMatch(text, /expired/);
});

test('asks that expired unsent say no turn began, and never blame a turn', () => {
  const w = conflictWords(true, 'main', '#7', 'abc1234');
  assert.match(w.handover, /expired before they were sent, so no turn began/);
  assert.match(w.again, /last ask expired before it was sent/);
  assert.match(w.jam, /^Conflict ask expired: /);
  for (const text of Object.values(w)) assert.doesNotMatch(text, /turn ended/);
});
