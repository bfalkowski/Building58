// The fix ticket of a red main: a ticket of kind tests that only names the failing file is not the fix, the run's address is,
// a rerun that shows nothing for 15 minutes counts as red again, and a fix starts even when Tickets at once is full.
// Plain functions with a made-up clock: no relay, no sleep.
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../main-red-plan.ts';
import * as autopilot from '../autopilot-plan.ts';

const RUN = 'https://github.com/acme/widgets/actions/runs/42';
const TEST = 'the first coffee reaches the next step';
const red = { url: RUN, workflow: 'CI', at: '2026-12-27T08:00:00Z', repo: '/r', branch: 'main', tests: { names: [TEST], files: ['stuck-message.test.ts'] } };
const t = (o) => Object.assign({ id: '1', status: 'ready', kind: 'bug', title: 'x', body: '', repo: '/r', approvedBy: 'you', createdBy: 'you' }, o);
const tests1748 = t({ id: '1748', kind: 'tests', title: 'Stabilise stuck-message.test.ts', body: 'It fails now and then.' });

test('a ticket of kind tests that names the failing file is not the fix; a bug, a flaky ticket or the run address is', () => {
  assert.strictEqual(plan.fixes(tests1748, red), false);
  assert.strictEqual(plan.fixes(t({ kind: 'tests', body: 'Failing: ' + TEST }), red), false);
  assert.strictEqual(plan.fixes(Object.assign({}, tests1748, { kind: 'bug' }), red), true);
  assert.strictEqual(plan.fixes(Object.assign({}, tests1748, { kind: 'flaky' }), red), true);
  assert.strictEqual(plan.fixes(Object.assign({}, tests1748, { kind: 'tests', labels: ['flaky'] }), red), true);
  assert.strictEqual(plan.fixes(Object.assign({}, tests1748, { kind: 'tests', body: RUN }), red), true);
  assert.strictEqual(plan.fixes(Object.assign({}, tests1748, { status: 'done', kind: 'bug' }), red), false);
  assert.strictEqual(plan.fixOf([tests1748], red), null, 'so the relay files its own ticket');
});

test('a rerun with no result counts as red again after 15 minutes, not before', () => {
  const at = Date.parse('2026-12-27T08:10:00Z');
  assert.strictEqual(plan.rerunStale({ rerunAt: at }, at + 15 * 60000 - 1), false);
  assert.strictEqual(plan.rerunStale({ rerunAt: at }, at + 15 * 60000), true);
});

test('a fix starts first while Tickets at once is full, another ticket does not', () => {
  const own = t({ id: '2041', title: 'Main is red on ' + TEST, body: 'Run: ' + RUN });
  const other = t({ id: '5' });
  const all = [other, tests1748, own];
  const fix = autopilot.fixTicket(all, () => false, null, (x) => plan.fixes(x, red));
  assert.strictEqual(fix.id, '2041');
  assert.strictEqual(plan.startsFirst(3, 3, fix), true);
  assert.strictEqual(plan.startsFirst(3, 3, null), false);
  assert.strictEqual(plan.startsFirst(2, 3, null), true);
  assert.strictEqual(autopilot.fixTicket(all, (x) => x.id === '2041', null, (x) => plan.fixes(x, red)), null, 'one fix at a time');
});
