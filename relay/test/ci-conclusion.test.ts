// A CI conclusion is read in one place (relay/ci-conclusion.ts). The classifier answers for each conclusion,
// the modules that read a PR's checks agree on a cancelled one, and none of them reads a conclusion itself.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const test = require('node:test');
const assert = require('node:assert');
const { classify, classifyWord, isBad, lookOf } = require('../ci-conclusion.ts');
const pipeline = require('../pipeline.ts');
const huddles = require('../huddles.ts');
const plan = require('../autopilot-plan.ts');
const managerPlan = require('../manager-rules.ts');
const mainCi = require('../main-ci.ts');

test('the classifier answers for each conclusion', () => {
  const table = {
    SUCCESS: 'pass', NEUTRAL: 'pass', SKIPPED: 'skipped',
    FAILURE: 'fail', ERROR: 'fail', TIMED_OUT: 'fail', ACTION_REQUIRED: 'fail', STARTUP_FAILURE: 'fail',
    CANCELLED: 'cancelled',
    PENDING: 'pending', EXPECTED: 'pending', QUEUED: 'pending', IN_PROGRESS: 'pending', WAITING: 'pending', REQUESTED: 'pending', COMPLETED: 'pending', STALE: 'pending', '': 'pending',
  };
  for (const [word, want] of Object.entries(table)) assert.strictEqual(classifyWord(word), want, word);
  assert.strictEqual(classifyWord('failure'), 'fail', 'case does not matter');
  assert.strictEqual(classifyWord(undefined), 'pending');
});

test('a check is read by conclusion, then state, then status', () => {
  assert.strictEqual(classify({ conclusion: 'FAILURE', state: 'SUCCESS', status: 'COMPLETED' }), 'fail');
  assert.strictEqual(classify({ state: 'SUCCESS', status: 'COMPLETED' }), 'pass');
  assert.strictEqual(classify({ status: 'IN_PROGRESS' }), 'pending');
  assert.strictEqual(classify({ conclusion: '', status: 'COMPLETED' }), 'pending');
  assert.strictEqual(classify(null), 'pending');
  assert.strictEqual(isBad({ conclusion: 'CANCELLED' }), true);
  assert.strictEqual(isBad({ conclusion: 'FAILURE' }), true);
  assert.strictEqual(isBad({ conclusion: 'SUCCESS' }), false);
  assert.strictEqual(isBad({ status: 'QUEUED' }), false);
});

test('the modules agree on a cancelled check', () => {
  const cancelled = [{ name: 'browser', status: 'COMPLETED', conclusion: 'CANCELLED', startedAt: '2026-12-01T10:00:00Z' }];
  assert.strictEqual(pipeline.stateOf(cancelled), 'red', 'pipeline: red');
  assert.strictEqual(plan.ciOf(cancelled), 'pending', 'autopilot: waits for the rerun, not red and not green');
  assert.strictEqual(plan.ciOf([...cancelled, { status: 'COMPLETED', conclusion: 'FAILURE' }]), 'red', 'autopilot: a real failure is red');
  assert.strictEqual(lookOf(cancelled), 'cancelled', 'chat announces failing only, so it says nothing');
  assert.strictEqual(lookOf([...cancelled, { conclusion: 'FAILURE' }]), 'failing');
  assert.strictEqual(managerPlan.green(cancelled, 0, 'abc'), false, 'manager: not green');
  assert.strictEqual(huddles.pipelineOf(cancelled), 'failing', 'huddles: failing');
  assert.deepStrictEqual(pipeline.failedOf(cancelled), [], 'a cancelled check is not a failed one to tell the Dev');
  assert.strictEqual(pipeline.failingOf(cancelled), false);
});

test('main CI skips a cancelled run and a failed one is red', () => {
  const run = (conclusion) => ({ workflowName: 'CI', status: 'completed', conclusion, event: 'push', createdAt: '2026-12-01T10:00:00Z', headSha: 'a', url: 'u' });
  assert.strictEqual(mainCi.stateOf([run('cancelled')]).state, 'none');
  assert.strictEqual(mainCi.stateOf([run('failure')]).state, 'red');
  assert.strictEqual(mainCi.stateOf([run('success')]).state, 'green');
  for (const word of ['error', 'action_required', 'timed_out', 'startup_failure']) assert.strictEqual(mainCi.stateOf([run(word)]).state, 'red', word);
  assert.strictEqual(mainCi.stateOf([run('neutral')]).state, 'green');
});

test('no module reads a conclusion by itself', () => {
  const files = ['pipeline', 'huddle-plan', 'manager-watch', 'manager-rules', 'chat', 'main-ci', 'main-revert-plan', 'autopilot-plan'];
  const word = /['"](SUCCESS|FAILURE|ERROR|TIMED_OUT|CANCELLED|SKIPPED|NEUTRAL|ACTION_REQUIRED|STARTUP_FAILURE|PENDING|EXPECTED|QUEUED|IN_PROGRESS|WAITING|REQUESTED|STALE)['"]/;
  const own = /\.conclusion\b|\bc(heck)?\.state\b/;
  const shown = /\boneLine\(/;
  for (const f of files) {
    const text = fs.readFileSync(new URL('../' + f + '.ts', import.meta.url), 'utf8');
    assert.ok(text.includes('ci-conclusion.ts') || f === 'autopilot-plan', f + ' imports the classifier');
    text.split('\n').forEach((line, i) => {
      if (/^\s*\/\//.test(line) || /classify(Word)?\(/.test(line)) return;
      assert.ok(!word.test(line), f + '.ts:' + (i + 1) + ' names a conclusion: ' + line.trim());
      assert.ok(!own.test(line) || shown.test(line), f + '.ts:' + (i + 1) + ' reads a conclusion: ' + line.trim());
    });
  }
});
