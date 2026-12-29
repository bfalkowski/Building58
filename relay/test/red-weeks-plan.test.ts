import { test } from 'node:test';
import assert from 'node:assert';
import * as plan from '../red-weeks-plan.ts';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const DAY = 86400000;
const ago = (d) => new Date(NOW - d * DAY).toISOString();
const TIMEOUT_LOG = 'error: Test "slow" timed out after 5000ms\n(fail) slow [5001ms]\n# 1 test files failed: slow.test.ts\n';

test('a timeout in a test file the merge did not change is a timeout, any other red is not', () => {
  assert.strictEqual(plan.timeoutOf(TIMEOUT_LOG, ['relay/other.ts']), true);
  assert.strictEqual(plan.timeoutOf(TIMEOUT_LOG, ['relay/test/slow.test.ts']), false);
  assert.strictEqual(plan.timeoutOf('(fail) a real failure [12ms]\nexpected 1 to be 2', []), false);
  assert.strictEqual(plan.timeoutOf('', []), false);
});

test('weeks counts the reds and the timeouts of the last 4 weeks, oldest first', () => {
  const reds = [
    { since: ago(1), timeout: true }, { since: ago(2), timeout: false }, { since: ago(8) }, { since: ago(9), timeout: true },
    { since: ago(27) }, { since: ago(28.5), timeout: true }, { since: ago(-1), timeout: true }
  ];
  const w = plan.weeks(reds, NOW);
  assert.strictEqual(w.length, 4);
  assert.deepStrictEqual(w.map((x) => [x.reds, x.timeouts]), [[1, 0], [0, 0], [2, 1], [2, 1]]);
  assert.ok(w[0].from < w[3].from);
});

test('no reds gives four empty weeks', () => {
  assert.deepStrictEqual(plan.weeks([], NOW).map((x) => [x.reds, x.timeouts]), [[0, 0], [0, 0], [0, 0], [0, 0]]);
});
