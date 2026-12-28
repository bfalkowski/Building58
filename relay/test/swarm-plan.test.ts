// The rules of the swarm on a red main (relay/swarm-plan.ts): the wait, the count, who loses, and the brief line.
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../swarm-plan.ts';

const MIN = 60000;

test('the plan: the wait, the number, and who loses', () => {
  const t0 = 1000;
  assert.strictEqual(plan.due({ now: t0 + 30 * MIN - 1, startedAt: t0, have: 1 }), 0);
  assert.strictEqual(plan.due({ now: t0 + 30 * MIN, startedAt: t0, have: 1 }), 2);
  assert.strictEqual(plan.due({ now: t0 + 30 * MIN, startedAt: t0, have: 2 }), 1);
  assert.strictEqual(plan.due({ now: t0 + 30 * MIN, startedAt: t0, have: 3 }), 0);
  assert.strictEqual(plan.due({ now: t0 + 99 * MIN, startedAt: NaN, have: 1 }), 0);
  const g = [{ id: 'a', state: 'building', merged: false }, { id: 'b', state: 'done', merged: false }, { id: 'c', state: 'in_review', merged: true }, { id: 'd', state: 'in_review', merged: false }];
  assert.deepStrictEqual(plan.losers(g).map((t) => t.id), ['a', 'd']);
  assert.deepStrictEqual(plan.losers(g.filter((t) => !t.merged)), []);
  assert.match(plan.line(2, 3), /2 other Devs work on this same ticket.*Dev 2 of 3/);
});

test('the brief line counts the others and says Dev or Devs', () => {
  assert.match(plan.line(1, 2), /^ Main is red and 1 other Dev works on this same ticket.*Dev 1 of 2/);
  assert.match(plan.line(3, 3), / 2 other Devs work /);
});
