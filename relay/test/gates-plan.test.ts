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

const slotItem: any = (n) => ({ id: 'merge ' + n, kind: 'merge', line: 'Merge PR #' + n, pr: 'https://github.com/o/r/pull/' + n, link: {} });
const slotStep = (state, ready, now) => plan.planOf({ gates: plan.gatesOf([slotItem(1910)], 'c', ready ? new Set([slotItem(1910).pr]) : undefined), state, now, collectMs: COLLECT, remindMs: 4 * 60 * MIN });

test('slot: the digest goes at once when the slot\'s PR is ready, says so, and does not go again for the same readiness', () => {
    let r = slotStep(null, false, T0);
  assert.strictEqual(r.send, null, 'a gate that is not ready waits for the collect time');
  r = slotStep(r.state, true, T0 + MIN);
  assert.strictEqual(r.send.gates.length, 1, 'ready: no wait for the collect time');
  assert.strictEqual(plan.digestOf(r.send.gates, 'x').body, 'PR #1910 is green and up to date now, approve and merge.');
  const state = plan.sent(r.state, r.send.gates, T0 + MIN);
  assert.strictEqual(slotStep(state, true, T0 + 2 * MIN).send, null);
  assert.strictEqual(plan.planOf({ gates: [], state, now: T0, collectMs: 0, remindMs: 0 }).send, null);
});

test('slot: a gate that is not a merge is never ready, one that left and came back is new, and a failed digest waits', () => {
  const triage: any = { id: 'triage', kind: 'triage', line: 'x', pr: 'https://github.com/o/r/pull/9', link: {} };
  assert.strictEqual(plan.gatesOf([triage], 'c', new Set([triage.pr, 'https://github.com/o/r/pull/5']))[0].ready, false);
  assert.strictEqual(plan.gatesOf([{ ...slotItem(5), pr: null }], 'c', new Set([triage.pr, 'https://github.com/o/r/pull/5']))[0].ready, false);
  assert.strictEqual(plan.gatesOf([slotItem(5)], 'c')[0].short, 'Merge PR #5');
  let r = slotStep(null, true, T0);
  const state = plan.sent(r.state, r.send.gates, T0);
  assert.deepStrictEqual(state.readyIds, ['c merge 1910']);
  r = slotStep(state, false, T0 + MIN);
  assert.deepStrictEqual(r.state.readyIds, [], 'not ready now');
  assert.strictEqual(slotStep(r.state, true, T0 + 2 * MIN).send.gates.length, 1, 'ready again is new');
  const blocked = plan.failed(slotStep(null, true, T0).state, T0, 5 * MIN);
  assert.strictEqual(slotStep(blocked, true, T0 + MIN).send, null, 'a failed digest is not sent again before its wait');
  assert.ok(slotStep(blocked, true, T0 + 5 * MIN).send);
});

test('slot: a gate without a link or a PR gets an empty link and no PR', () => {
  const g = plan.gatesOf([{ id: 'merge 1', kind: 'merge', line: 'x' } as any], 'c')[0];
  assert.deepStrictEqual(g.link, {});
  assert.strictEqual(g.pr, null);
});
