// 285: When the conflict ask counts as dropped (relay/autopilot-plan.ts droppedAsk and ownTurn).
import test from 'node:test';
import assert from 'node:assert';
import { droppedAsk, ownTurn } from '../autopilot-plan.ts';

test('an ask that expired unsent counts as dropped, so the Dev is asked again', () => {
  assert.strictEqual(droppedAsk({ conflictTypedAt: null, conflictExpired: true }, { state: 'idle', turnAt: 5 }), true);
});

test('an ask that was never typed and has not expired is not dropped', () => {
  assert.strictEqual(droppedAsk({ conflictTypedAt: null }, { state: 'idle', turnAt: 5 }), false);
});

test('a turn that began after another note was typed is not the ask own turn', () => {
  const rec: Record<string, any> = { conflictTypedAt: 1000 };
  const dev = { state: 'idle', turnAt: 5000, toldAt: 3000 };
  assert.strictEqual(ownTurn(rec, dev), false);
  assert.strictEqual(droppedAsk(rec, dev), false, 'a later note turn does not make the ask dropped');
});

test('a turn that began before the ask was typed is not the ask own turn', () => {
  assert.strictEqual(ownTurn({ conflictTypedAt: 1000 }, { turnAt: 900, toldAt: 990 }), false);
});

test('the first turn after the ask is its own, and once it ends the ask is dropped', () => {
  const rec: Record<string, any> = { conflictTypedAt: 1000 };
  assert.strictEqual(ownTurn(rec, { turnAt: 1500, toldAt: 999 }), true);
  rec.conflictTurnAt = 1500;
  assert.strictEqual(ownTurn(rec, { turnAt: 1500, toldAt: 999 }), false, 'it is noted once');
  assert.strictEqual(droppedAsk(rec, { state: 'working', turnAt: 1500 }), false);
  assert.strictEqual(droppedAsk(rec, { state: 'idle', turnAt: 1500 }), true);
});

test('a Dev that ended after the ask was typed counts as dropped', () => {
  assert.strictEqual(droppedAsk({ conflictTypedAt: 100 }, { exited: true }), true);
  assert.strictEqual(droppedAsk({ conflictTypedAt: 100 }, null), true);
});
