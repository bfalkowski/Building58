// The rules of the gates digest (relay/gates-plan.ts, ticket 1943 part 1): one gate opens and one digest goes; a second gate inside the collect
// time joins it; an answered gate leaves the list; a reminder goes after the limit and not before.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
const assert = require('node:assert');
const plan = require('../gates-plan.ts');

const MIN = 60000, HOUR = 3600000, T0 = 1800000000000, COLLECT = 2 * MIN, REMIND = 4 * HOUR;
const mergeItem = (n) => ({ id: 'merge ' + n, kind: 'merge', line: 'Merge PR #' + n + ' yourself: it changes a protected file.', pr: 'https://github.com/o/r/pull/' + n, link: { url: 'https://github.com/o/r/pull/' + n } });
const triageItem: any = { id: 'triage', kind: 'triage', line: 'Approve 2 tickets in Triage.', ticket: '7', link: { ticket: '7' } };
const step = (state, items, now) => plan.planOf({ gates: plan.gatesOf(items, 'c'), state, now: T0 + now, collectMs: COLLECT, remindMs: REMIND });

test('the plan: one gate opens, the digest waits for the collect time and then goes once', () => {
  let r = step(null, [mergeItem(5)], 0);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5)], COLLECT - 1);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5)], COLLECT);
  assert.strictEqual(r.send.gates.length, 1);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + MIN).send, null);
});

test('the plan: a second gate inside the collect time joins the digest, and a gate that is not a gate is left out', () => {
  let r = step(null, [mergeItem(5), { id: 'x', kind: 'stuck', line: 'x' }], 0);
  r = step(r.state, [mergeItem(5), triageItem, { id: 'x', kind: 'stuck', line: 'x' }], MIN);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5), triageItem], COLLECT);
  assert.deepStrictEqual(r.send.gates.map((g) => g.kind), ['merge', 'triage']);
  assert.strictEqual(plan.digestOf(r.send.gates, 'http://h').title, 'waits on you for 2 things');
  assert.strictEqual(plan.digestOf(r.send.gates, 'http://h').body, 'Merge PR #5; Approve tickets in Triage');
});

test('the plan: a gate that opens after a digest makes a new digest after the collect time, not at once', () => {
  let r = step(null, [mergeItem(5)], 0);
  r = step(r.state, [mergeItem(5)], COLLECT);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  r = step(state, [mergeItem(5), mergeItem(6)], COLLECT + MIN);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5), mergeItem(6)], COLLECT + MIN + COLLECT);
  assert.strictEqual(r.send.gates.length, 2);
});

test('the plan: an answered gate leaves the list, and a gate that comes back is new', () => {
  let r = step(null, [mergeItem(5), mergeItem(6)], 0);
  r = step(r.state, [mergeItem(5), mergeItem(6)], COLLECT);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  r = step(state, [mergeItem(6)], COLLECT + MIN);
  assert.strictEqual(r.send, null, 'a smaller list sends nothing');
  r = step(r.state, [mergeItem(6)], COLLECT + REMIND);
  assert.deepStrictEqual(r.send.gates.map((g) => g.item), ['merge 6']);
  r = step(r.state, [], COLLECT + REMIND + MIN);
  assert.deepStrictEqual(r.state, plan.fresh());
  r = step(r.state, [mergeItem(5)], COLLECT + REMIND + 2 * MIN);
  assert.strictEqual(r.state.newAt, T0 + COLLECT + REMIND + 2 * MIN);
});

test('the plan: a reminder goes after the limit and not before, and 0 sends none', () => {
  let r = step(null, [mergeItem(5)], 0);
  r = step(r.state, [mergeItem(5)], COLLECT);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + REMIND - 1).send, null);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + REMIND).send.gates.length, 1);
  const none = plan.planOf({ gates: plan.gatesOf([mergeItem(5)], 'c'), state, now: T0 + COLLECT + 99 * HOUR, collectMs: COLLECT, remindMs: 0 });
  assert.strictEqual(none.send, null);
});

test('the plan: a digest that failed waits before it is tried again', () => {
  let r = step(null, [mergeItem(5)], 0);
  r = step(r.state, [mergeItem(5)], COLLECT);
  const state = plan.failed(r.state, T0 + COLLECT, MIN);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + MIN - 1).send, null);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + MIN).send.gates.length, 1);
});

test('the plan: a gate with no id, a null item and other kinds are not gates, and the digest names one thing in the singular', () => {
  assert.deepStrictEqual(plan.gatesOf([null, { kind: 'merge', line: 'x' }, { id: 'a', kind: 'stuck', line: 'x' }], 'c'), []);
  const [g] = plan.gatesOf([mergeItem(5)], 'c');
  assert.strictEqual(g.id, 'c merge 5');
  assert.strictEqual(plan.digestOf([g], 'http://h').title, 'waits on you for 1 thing');
});

test('the plan: with no new gate the digest stays quiet between the collect time and the reminder', () => {
  let r = step(null, [mergeItem(5)], 0);
  r = step(r.state, [mergeItem(5)], COLLECT);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  for (const at of [MIN, 10 * MIN, HOUR]) {
    r = step(state, [mergeItem(5)], COLLECT + at);
    assert.strictEqual(r.send, null);
    assert.strictEqual(r.state.newAt, null);
  }
});
