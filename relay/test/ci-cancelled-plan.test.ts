// A head whose only runs GitHub cancelled is rerun once and tells no Dev anything (relay/ci-cancelled-plan.ts, relay/pipeline.ts).
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../ci-cancelled-plan.ts';
import * as pipeline from '../pipeline.ts';

const HEAD = 'f5adc22'.padEnd(40, '0');
const run = (name, conclusion, extra = {}) => ({ name, conclusion, status: 'COMPLETED', startedAt: '2026-12-29T23:50:00Z', completedAt: '2026-12-29T23:50:04Z', detailsUrl: 'https://github.com/acme/widgets/actions/runs/77/job/1', ...extra });

test('a head whose only run is cancelled is rerun once, and a run that failed for real is not', () => {
  const cancelled = pipeline.cancelledOf([run('pipeline', 'CANCELLED'), run('Secret scan', 'SUCCESS')]);
  assert.deepStrictEqual(cancelled.map((c) => c.name), ['pipeline']);
  assert.deepStrictEqual(plan.decide({ cancelled, head: HEAD, rec: null }), { act: 'rerun' });
  const real = [run('Unit', 'FAILURE'), run('Lint', 'CANCELLED')];
  assert.deepStrictEqual(pipeline.cancelledOf(real), []);
  assert.deepStrictEqual(pipeline.failedOf(real).map((f) => f.name), ['Unit']);
  assert.deepStrictEqual(plan.decide({ cancelled: [], head: HEAD, rec: null }), { act: 'none' });
});

test('a cancelled run next to one still running is not rerun, and a newer passed run hides an older cancelled one', () => {
  assert.deepStrictEqual(pipeline.cancelledOf([run('pipeline', 'CANCELLED'), run('Unit', '', { status: 'IN_PROGRESS', completedAt: '' })]), []);
  assert.deepStrictEqual(pipeline.cancelledOf([run('pipeline', 'CANCELLED'), run('pipeline', 'SUCCESS', { startedAt: '2026-12-29T23:51:00Z', completedAt: '2026-12-29T23:55:00Z' })]), []);
});

test('the gate waits on a cancelled head instead of calling it red', () => {
  const base = { open: true, head: HEAD, aggregate: true, since: 0 };
  const args = { heldAt: 0, lastHead: null, now: 1e9, grace: 0 };
  assert.deepStrictEqual(pipeline.gate({ ...base, state: 'red', failed: [], cancelled: [{ name: 'pipeline' }] }, args), { go: false, cancelled: true, why: 'GitHub cancelled its run, so the relay reruns it.' });
  assert.strictEqual(pipeline.gate({ ...base, state: 'red', failed: [{ name: 'Unit', url: '' }], cancelled: [] }, args).red, true);
});

test('a second cancel after the rerun is handed over, once, and an answer that is not in yet is waited for', () => {
  const at = Date.parse('2026-12-29T23:56:00Z');
  const rec = { head: HEAD, at };
  const old = [{ name: 'pipeline', url: 'u', completedAt: Date.parse('2026-12-29T23:50:04Z') }];
  const fresh = [{ name: 'pipeline', url: 'u', completedAt: Date.parse('2026-12-29T23:57:00Z') }];
  assert.deepStrictEqual(plan.decide({ cancelled: old, head: HEAD, rec }), { act: 'none' });
  assert.deepStrictEqual(plan.decide({ cancelled: [{ name: 'pipeline', url: 'u', completedAt: at }], head: HEAD, rec }), { act: 'none' }, 'ended when the rerun was asked is still the old answer');
  assert.deepStrictEqual(plan.decide({ cancelled: fresh, head: HEAD, rec }), { act: 'handover' });
  assert.deepStrictEqual(plan.decide({ cancelled: fresh, head: HEAD, rec: { ...rec, handed: true } }), { act: 'none' });
  assert.deepStrictEqual(plan.decide({ cancelled: fresh, head: HEAD, rec: { ...rec, refused: true } }), { act: 'none' });
  assert.deepStrictEqual(plan.decide({ cancelled: fresh, head: 'b'.repeat(40), rec }), { act: 'rerun' });
});
