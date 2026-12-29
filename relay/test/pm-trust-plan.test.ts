// What a saved PM trust setting reads as (relay/pm-trust-plan.ts), decided from data.
import test from 'node:test';
import assert from 'node:assert';
import { sortHoursDefault, migratePmOrder } from '../pm-trust-plan.ts';

test('the old Let the PM set the order switch on reads as rung 3, and off, or with a saved rung, does not', () => {
  assert.deepStrictEqual(migratePmOrder({ pmOrder: true }), { pmTrust: 3 });
  assert.deepStrictEqual(migratePmOrder({ pmOrder: false }), {});
  assert.deepStrictEqual(migratePmOrder({ pmOrder: true, pmTrust: 2 }), { pmTrust: 2 });
  assert.deepStrictEqual(migratePmOrder({ pmOrder: true, pmTrust: 0 }), { pmTrust: 0 });
  assert.deepStrictEqual(migratePmOrder({ pmTrust: 4, mechanic: true }), { pmTrust: 4, mechanic: true });
  assert.deepStrictEqual(migratePmOrder({}), {});
});
test('migrating does not change the saved object it was given', () => {
  const saved = { pmOrder: true };
  migratePmOrder(saved);
  assert.deepStrictEqual(saved, { pmOrder: true });
});
test('the sort interval defaults to 6 hours at rung 3 or 4, and 0 below', () => {
  for (const [rung, want] of [[4, 6], [3, 6], [2, 0], [1, 0], [0, 0], [undefined, 0]]) assert.strictEqual(sortHoursDefault(rung), want, String(rung));
});
