// The side by side of a head-to-head (relay/head-to-head-compare.ts): built from two finished runs, and it says which run is
// not finished when one is not, with no numbers to compare.
import test from 'node:test';
import assert from 'node:assert';
import * as compare from '../head-to-head-compare.ts';
import * as metrics from '../metrics-plan.ts';

const at = (m) => new Date(Date.parse('2026-12-01T10:00:00.000Z') + m * 60000).toISOString();
const task = (set, extra = {}) => Object.assign({ id: set, skillSet: set, state: 'done', createdAt: at(0), history: [{ type: 'ci', head: 'h1', result: 'red' }, { type: 'ci', head: 'h2', result: 'green' }] }, extra);
const finding = (commit, weight, label = 'test-timing') => ({ commit, weight, label, state: 'open', text: 'a finding' });
const finished = (set, rounds) => ({
  side: set === 'ours' ? 'a' : 'b', task: task(set),
  verdicts: [...Array(rounds - 1).fill(0).map((_, i) => ({ kind: 'fix', commit: 'c' + i, at: at(10 * (i + 1)) })), { kind: 'merge', commit: 'cm', at: at(10 * rounds) }],
  findings: [finding('c0', 'fix-now'), finding('c0', 'follow-up'), finding('cm', 'follow-up', 'wording')]
});

test('a comparison is built from two finished runs, one column of numbers each', () => {
  const [one] = compare.build({ pairs: [{ id: 'x1', ticket: '984', sides: [finished('ours', 2), finished('theirs', 1)] }] });
  assert.strictEqual(one.finished, true);
  assert.strictEqual(one.why, null);
  const [a, b] = one.sides;
  assert.deepStrictEqual([a.side, a.skillSet, a.rounds, a.fixNow, a.minutes, a.ci, a.verdict], ['a', 'ours', 2, [1, 0], 20, 'green', 'merge']);
  assert.deepStrictEqual([b.side, b.skillSet, b.rounds, b.fixNow, b.minutes], ['b', 'theirs', 1, [0], 10]);
  assert.deepStrictEqual(a.findings.map((f) => f.label), ['wording']);
  assert.strictEqual('winner' in one || 'score' in a, false, 'the person picks the winner');
});

test('it says which run is not finished and shows no numbers to compare', () => {
  const running = { side: 'b', task: task('theirs', { state: 'building' }), verdicts: [{ kind: 'fix', commit: 'c0', at: at(5) }], findings: [] };
  const [one] = compare.build({ pairs: [{ id: 'x2', ticket: '984', sides: [finished('ours', 1), running] }] });
  assert.strictEqual(one.finished, false);
  assert.match(one.why, /side b has not ended/);
  assert.deepStrictEqual(one.sides.map((s) => s.finished), [true, false]);
  assert.strictEqual(one.sides[0].rounds, undefined);
  const [none] = compare.build({ pairs: [{ id: 'x3', ticket: '984', sides: [finished('ours', 1)] }] });
  assert.strictEqual(none.finished, false);
  assert.match(none.why, /side b/);
});

test('a finished run with no merge verdict has no rounds and no minutes, and the metrics answer carries the comparison', () => {
  const closed = { side: 'b', task: task('theirs'), verdicts: [{ kind: 'fix', commit: 'c0', at: at(5) }], findings: [] };
  const [one] = compare.build({ pairs: [{ id: 'x4', ticket: '984', sides: [finished('ours', 1), closed] }] });
  assert.strictEqual(one.finished, true);
  assert.deepStrictEqual([one.sides[1].rounds, one.sides[1].minutes, one.sides[1].verdict], [null, null, 'fix']);
  const answer: any = metrics.build({ now: Date.parse('2026-12-01T12:00:00.000Z'), range: '7d', headToHead: [{ id: 'x5', ticket: '984', sides: [finished('ours', 1), finished('theirs', 1)] }] });
  assert.strictEqual(answer.headToHead.length, 1);
  assert.strictEqual(metrics.build({ now: Date.parse('2026-12-01T12:00:00.000Z'), range: '7d' }).headToHead.length, 0);
});
