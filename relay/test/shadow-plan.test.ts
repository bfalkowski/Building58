// Shadow mode's rules with no relay (relay/shadow-plan.ts): how a person's act settles a decision, when a
// decision is overdue, how the cases add up per rung and kind, and that a record holds ids and times only.
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../shadow-plan.ts';

const MIN = 60 * 1000, T0 = Date.parse('2026-12-16T09:00:00Z');
const d = (at, extra = {}) => plan.decision({ channel: 'c', rung: 5, move: 'start', id: 'T-1', kind: 'feature', at, ...extra });

test('a person\'s act after a decision within the window is a match, later is a wrong move, with none a miss', () => {
  assert.strictEqual(plan.settle([d(T0)], { how: 'start', at: T0 + 5 * MIN }, 60 * MIN), 'match');
  assert.strictEqual(plan.settle([d(T0)], { how: 'start', at: T0 + 61 * MIN }, 60 * MIN), 'wrong');
  assert.strictEqual(plan.settle([], { how: 'start', at: T0 }, 60 * MIN), 'miss');
  assert.strictEqual(plan.settle([d(T0 + MIN)], { how: 'start', at: T0 }, 60 * MIN), 'miss', 'the person acted before the rung would have');
});

test('closing a PR the rung would merge is a wrong move, and closing one it would not is no case', () => {
  assert.strictEqual(plan.settle([d(T0, { move: 'merge' })], { how: 'close', at: T0 + MIN }, 60 * MIN), 'wrong');
  assert.strictEqual(plan.settle([], { how: 'close', at: T0 }, 60 * MIN), null);
});

test('a decision is overdue only after the window since its first record', () => {
  assert.strictEqual(plan.overdue([], T0 + 999 * MIN, 60 * MIN), false);
  assert.strictEqual(plan.overdue([d(T0)], T0 + 60 * MIN, 60 * MIN), false);
  assert.strictEqual(plan.overdue([d(T0)], T0 + 61 * MIN, 60 * MIN), true);
});

test('agreement counts each rung for all kinds and for each kind', () => {
  const c = (rung, kind, result) => plan.caseOf({ channel: 'c', rung, move: 'start', id: 'T-' + Math.random(), kind, result, at: T0 });
  const rows = plan.agreement([c(5, 'feature', 'match'), c(5, 'feature', 'miss'), c(5, 'bug', 'wrong'), c(3, null, 'match'), d(T0)]);
  assert.deepStrictEqual(rows.map((r) => [r.rung, r.kind, r.matches, r.misses, r.wrongMoves, r.cases]), [
    [3, 'all', 1, 0, 0, 1], [3, 'unknown', 1, 0, 0, 1],
    [5, 'all', 1, 1, 1, 3], [5, 'bug', 0, 0, 1, 1], [5, 'feature', 1, 1, 0, 2]
  ]);
});

test('a record holds ids, words from lists and times, and a line that is not one is skipped', () => {
  const r = d(T0, { id: 'T-1', kind: 'Not a kind word' });
  assert.deepStrictEqual(Object.keys(r).sort(), ['at', 'channel', 'id', 'k', 'kind', 'move', 'rung']);
  assert.strictEqual(r.kind, null);
  assert.strictEqual(plan.idOf('has a space and words'), null);
  const text = [JSON.stringify(d(T0)), 'not json', JSON.stringify({ k: 'decision', rung: 4, move: 'start', id: 'T-1', channel: 'c', at: d(T0).at }), ''].join('\n');
  assert.strictEqual(plan.parse(text).length, 1, 'rung 4 does not start');
});

test('the first of several decisions counts, and an act exactly at the window is still a match', () => {
  assert.strictEqual(plan.settle([d(T0 + 30 * MIN), d(T0)], { how: 'start', at: T0 + 60 * MIN }, 60 * MIN), 'match');
  assert.strictEqual(plan.settle([d(T0), d(T0 + 30 * MIN)], { how: 'start', at: T0 + 61 * MIN }, 60 * MIN), 'wrong');
  assert.strictEqual(plan.settle([d(T0)], { how: 'start', at: T0 }, 60 * MIN), 'match', 'at the same time is not before');
  assert.strictEqual(plan.overdue([d(T0 + 50 * MIN), d(T0)], T0 + 61 * MIN, 60 * MIN), true, 'counted from the first');
});

test('a record is read only when its rung, move, id, channel, time and result are right', () => {
  const ok = d(T0);
  const bad = [{ ...ok, k: 'other' }, { ...ok, rung: 2 }, { ...ok, rung: 3, move: 'merge' }, { ...ok, id: 'two words' }, { ...ok, id: undefined }, { ...ok, channel: 7 }, { ...ok, at: 'never' },
    { ...ok, k: 'case', result: 'maybe' }, null, 'text', 5];
  assert.strictEqual(plan.parse(bad.map((r) => JSON.stringify(r)).join('\n')).length, 0);
  assert.strictEqual(plan.parse([ok, { ...ok, k: 'case', result: 'match' }].map((r) => JSON.stringify(r)).join('\n\n')).length, 2);
});

test('agreement for one channel leaves the other channels out, and sorts kinds by name', () => {
  const c = (channel, kind) => plan.caseOf({ channel, rung: 5, move: 'start', id: 'T-1', kind, result: 'match', at: T0 });
  const rows = plan.agreement([c('a', 'feature'), c('b', 'bug'), c('a', 'bug')], 'a');
  assert.deepStrictEqual(rows.map((r) => [r.kind, r.cases]), [['all', 2], ['bug', 1], ['feature', 1]]);
  assert.strictEqual(plan.agreement([c('a', 'feature'), c('b', 'bug')]).find((r) => r.kind === 'all').cases, 2);
});
