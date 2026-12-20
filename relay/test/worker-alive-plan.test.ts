// Jams the relay fixed, by kind and worker, and the "this worker may be broken" line (relay/worker-alive-plan.ts),
// run through the Metrics answer (relay/metrics-plan.ts) and the Needs you list (relay/needs-you-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../worker-alive-plan.ts';
import * as metrics from '../metrics-plan.ts';
import * as needs from '../needs-you-plan.ts';

const NOW = Date.parse('2026-11-24T12:00:00.000Z');
const DAY = 24 * 3600000;
const jam = (daysAgo, kind, by, worker?) => ({ at: new Date(NOW - daysAgo * DAY).toISOString(), kind, by, fix: 'Fixed.', ...(worker ? { worker } : {}) });
const split = (jams) => [jams.filter(metrics.byHand), jams.filter(metrics.byRelay)];
const broken = (jams) => plan.brokenOf(...(split(jams) as [any[], any[]]), NOW, metrics.JAM_KINDS);
const BY_HAND_7_DAYS = [0, 1, 2, 3, 4, 5, 6].map((d) => jam(d + 0.1, 'no-first-review', 'you'));

test('a kind fixed by hand for 7 days with no relay fix raises the item, and one relay fix in those days clears it', () => {
  const none = broken(BY_HAND_7_DAYS);
  assert.deepStrictEqual(none.map((x) => x.kind), ['no-first-review']);
  assert.match(none[0].line, /^The Relay mechanic may be broken: 7 jams of the kind "No first review" were fixed by hand in the last 7 days and the relay fixed none\./);
  assert.deepStrictEqual(broken(BY_HAND_7_DAYS.concat(jam(3, 'no-first-review', 'the relay', 'mechanic'))), []);
});

test('only a fix inside the 7 days, of the same kind, and by the relay, counts as the worker alive', () => {
  assert.strictEqual(broken(BY_HAND_7_DAYS.concat(jam(8, 'no-first-review', 'the relay', 'mechanic'))).length, 1);
  assert.strictEqual(broken(BY_HAND_7_DAYS.concat(jam(1, 'merged-not-done', 'the relay', 'mechanic'))).length, 1);
  assert.strictEqual(broken(BY_HAND_7_DAYS.concat(jam(1, 'no-first-review', 'autopilot'))).length, 1);
});

test('a kind no worker covers, a hand fix older than 7 days, and a note of a pause raise nothing', () => {
  assert.deepStrictEqual(broken([jam(1, 'tunnel-down', 'you')]), []);
  assert.deepStrictEqual(broken([jam(8, 'no-first-review', 'you')]), []);
  assert.deepStrictEqual(broken([{ ...jam(1, 'no-first-review', 'you'), fix: 'pause: waiting' }]), []);
  assert.strictEqual(broken([jam(1, 'no-first-review', 'you')]).length, 1);
});

test('a kind two workers cover names both, and the id changes with the day of the last hand fix', () => {
  const [a] = broken([jam(2, 'dev-idle', 'you')]);
  assert.match(a.line, /^The Relay mechanic or Autopilot may be broken: 1 jam of the kind/);
  const [b] = broken([jam(2, 'dev-idle', 'you'), jam(1, 'dev-idle', 'you')]);
  assert.notStrictEqual(a.id, b.id);
});

test('the Metrics answer counts relay fixes by worker and kind for each of the last 7 days, and not hand fixes', () => {
  const jams = [jam(0.1, 'no-first-review', 'the relay', 'mechanic'), jam(0.2, 'no-first-review', 'the relay', 'mechanic'), jam(2, 'dev-idle', 'the relay', 'autopilot'), jam(1, 'no-first-review', 'you'), jam(1, 'flake-blocks', 'the relay'), jam(9, 'dev-idle', 'the relay', 'autopilot')];
  const { days, rows } = metrics.build({ now: NOW, range: '1d', jams }).relayFixed;
  assert.strictEqual(days.length, 7);
  assert.strictEqual(days[6], '2026-11-24');
  assert.deepStrictEqual(rows.map((r) => [r.worker, r.kind, r.total]), [['mechanic', 'no-first-review', 2], ['autopilot', 'dev-idle', 1], ['other', 'flake-blocks', 1]]);
  assert.deepStrictEqual(rows[0].days, [0, 0, 0, 0, 0, 0, 2]);
  assert.deepStrictEqual(rows[1].days, [0, 0, 0, 0, 1, 0, 0]);
  assert.strictEqual(rows[0].label, 'No first review');
});

test('the item reaches Needs you as worker-broken with the id it keeps when dismissed', () => {
  const items = needs.listOf({ brokenWorkers: broken(BY_HAND_7_DAYS).concat([{ id: '', line: 'no id' }]) });
  assert.deepStrictEqual(items.map((i) => i.kind), ['worker-broken']);
  assert.match(items[0].id, /^worker-broken\|no-first-review\|/);
  assert.match(items[0].line, /may be broken/);
});
