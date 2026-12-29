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

const patch = [
  'diff --git a/relay/a.ts b/relay/a.ts', '--- a/relay/a.ts', '+++ b/relay/a.ts', '@@ -1,2 +1,3 @@', '-old', '+new', '+test(\'not a test file\')',
  'diff --git a/relay/test/a.test.ts b/relay/test/a.test.ts', '--- a/relay/test/a.test.ts', '+++ b/relay/test/a.test.ts', '@@ -0,0 +1,3 @@', "+test('one', () => {", "+  it.skip('two', () => {});", '+  const x = 1;'
].join('\n');

test('a diff is counted in files, lines and added tests, and only a test file adds tests', () => {
  assert.deepStrictEqual(compare.diffOf(patch), { files: 2, added: 5, removed: 1, testFiles: 1, tests: 2 });
  assert.strictEqual(compare.diffOf(null), null);
  assert.deepStrictEqual(compare.diffOf(''), { files: 0, added: 0, removed: 0, testFiles: 0, tests: 0 });
});

test('each side lists its tokens by session, its diff and its skill calls, and says not recorded when there is no row', () => {
  const full = Object.assign(finished('ours', 1), {
    spend: { id: 's1', role: 'dev', turns: 7, tokens: { input: 10, cacheWrite: 20, cacheRead: 30, output: 40 } },
    skills: { id: 's1', calls: 3, names: { 'mattpocock-skills:tdd': 2, 'mattpocock-skills:code-review': 1 } },
    diff: compare.diffOf(patch)
  });
  const [one] = compare.build({ pairs: [{ id: 'y1', ticket: '984', sides: [full, finished('theirs', 1)] }] });
  const [a, b] = one.sides;
  assert.deepStrictEqual(a.tokens, { tokens: 100, turns: 7 });
  assert.deepStrictEqual(a.diff, { files: 2, added: 5, removed: 1, testFiles: 1, tests: 2 });
  assert.deepStrictEqual(a.skillCalls, { calls: 3, names: [{ name: 'mattpocock-skills:code-review', count: 1 }, { name: 'mattpocock-skills:tdd', count: 2 }] });
  assert.deepStrictEqual([b.tokens, b.diff, b.skillCalls], [null, null, null]);
  assert.strictEqual('score' in a || 'winner' in one, false);
});
