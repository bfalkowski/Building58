// When an update that waits for a quiet moment restarts the relay (relay/update-plan.ts), decided from data.
import test from 'node:test';
import assert from 'node:assert';
import { forceAt, tick } from '../update-plan.ts';

const MIN = 60000;
const base = { waitSince: 1000, now: 1000, busy: 1, waitLimitMs: 10 * MIN, lastForcedAt: 0, forcedEveryMs: 30 * MIN, forcing: 0, toolOpen: false, toolWaitMs: 60000 };
const at = (extra) => tick({ ...base, ...extra });

test('a quiet room restarts at once, and a busy one waits for its limit', () => {
  assert.deepStrictEqual(at({ busy: 0 }), { act: 'restart', forced: false });
  assert.deepStrictEqual(at({ now: 1000 + 10 * MIN - 1 }), { act: 'wait' });
  assert.deepStrictEqual(at({ now: 1000 + 10 * MIN }), { act: 'restart', forced: true, forcing: 1000 + 10 * MIN });
});
test('the limit counts from when the wait began', () => {
  assert.strictEqual(forceAt(5000, 10 * MIN, 0, 30 * MIN), 5000 + 10 * MIN);
});
test('a forced restart keeps the batch gap since the last one, though the limit has passed', () => {
  const last = 1000 + 2 * MIN;
  assert.strictEqual(forceAt(1000, 10 * MIN, last, 30 * MIN), last + 30 * MIN, 'the gap is later than the limit');
  assert.deepStrictEqual(at({ lastForcedAt: last, now: 1000 + 20 * MIN }), { act: 'wait' }, 'inside the gap');
  assert.deepStrictEqual(at({ lastForcedAt: last, now: last + 30 * MIN }).act, 'restart', 'at the gap');
  assert.strictEqual(forceAt(1000, 10 * MIN, 1000 - 60 * MIN, 30 * MIN), 1000 + 10 * MIN, 'a gap long past leaves the limit');
});
test('a quiet room restarts at once even inside the batch gap', () => {
  assert.deepStrictEqual(at({ busy: 0, lastForcedAt: 1000, now: 2000 }), { act: 'restart', forced: false });
});
test('an open tool call holds a forced restart up to the tool wait, then it goes ahead', () => {
  const due = 1000 + 10 * MIN;
  const open = { toolOpen: true, now: due };
  assert.deepStrictEqual(at(open), { act: 'wait', forcing: due }, 'the wait for the tool starts');
  assert.deepStrictEqual(at({ ...open, forcing: due, now: due + 59999 }), { act: 'wait', forcing: due });
  assert.deepStrictEqual(at({ ...open, forcing: due, now: due + 60000 }), { act: 'restart', forced: true, forcing: due }, 'the tool wait is over');
  assert.deepStrictEqual(at({ forcing: due, now: due + 5 }), { act: 'restart', forced: true, forcing: due }, 'no tool open, no wait');
});
test('before the limit an open tool call changes nothing', () => {
  assert.deepStrictEqual(at({ toolOpen: true, now: 2000 }), { act: 'wait' });
});
