// The protected slot for a merge by the person (relay/person-slot-plan.ts, ticket 1937): with a slot open the room merges nothing else, and it merges
// again after the limit, on a fake clock. The PR that holds the slot is updated when behind, is ready when green and up to date, and gets one slot.
// The gates digest tells the person at once when the PR is ready (relay/gates-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import { fakeClock } from './fake-clock.ts';
import * as slotPlan from '../person-slot-plan.ts';

const MIN = 60000, LIMIT = 20 * MIN;
const FAR = 8.64e15;
const A = 'https://github.com/o/r/pull/1910', B = 'https://github.com/o/r/pull/1911';

test('with the slot open the room merges nothing else, and it merges again after the limit', () => {
  const clock = fakeClock();
  const slot = { pr: A, since: clock.now(), ready: false };
  const asks = () => slotPlan.holdOf({ slot, me: B, now: clock.now(), limitMs: LIMIT });
  assert.strictEqual(asks().why, 'PR #1910 holds the slot for a merge by the person, so nothing else merges for up to 20 more minutes.');
  clock.advance(LIMIT - 1);
  assert.match(asks().why, /up to 1 more minutes/, 'refused until the last millisecond');
  clock.advance(1);
  assert.strictEqual(asks(), null, 'allowed once the limit has passed');
});

test('the slot\'s own PR is never refused, and no slot refuses nothing', () => {
  const clock = fakeClock(), slot = { pr: A, since: clock.now(), ready: true };
  assert.strictEqual(slotPlan.holdOf({ slot, me: A, now: clock.now(), limitMs: LIMIT }), null);
  assert.strictEqual(slotPlan.holdOf({ slot: null, me: B, now: clock.now(), limitMs: LIMIT }), null);
  assert.ok(slotPlan.holdOf({ slot, me: B, now: clock.now(), limitMs: LIMIT }));
  assert.strictEqual(slotPlan.holdOf({ slot, me: B, now: clock.now(), limitMs: 0 }), null, 'a limit of 0 gives no slot');
});

test('a reviewed, green PR opens the slot, updates when behind, and is ready when up to date', () => {
  const clock = fakeClock(), at = (act, extra?) => slotPlan.stepOf({ slot: null, me: A, now: clock.now(), limitMs: LIMIT, used: false, act, ...extra });
  assert.deepStrictEqual([at('update').act, at('update').update, at('update').ready], ['open', true, false]);
  assert.deepStrictEqual([at('merge').act, at('merge').update, at('merge').ready], ['open', false, true]);
  assert.strictEqual(at('wait').act, 'none', 'not reviewed and green yet');
  assert.strictEqual(at('merge', { used: true }).act, 'none', 'one slot for a PR');
  assert.strictEqual(at('merge', { limitMs: 0 }).act, 'none');
});

test('another PR holds the slot, so this one waits, and takes it once the slot has run out', () => {
  const clock = fakeClock(), slot = { pr: B, since: clock.now(), ready: false };
  const at = () => slotPlan.stepOf({ slot, me: A, now: clock.now(), limitMs: LIMIT, used: false, act: 'update' }).act;
  assert.strictEqual(at(), 'none');
  clock.advance(LIMIT);
  assert.strictEqual(at(), 'open');
});

test('the slot of this PR keeps going while CI runs on the update, goes behind again, and ends at the limit', () => {
  const clock = fakeClock(), slot = { pr: A, since: clock.now(), ready: false };
  const at = (act) => slotPlan.stepOf({ slot, me: A, now: clock.now(), limitMs: LIMIT, used: true, act });
  assert.deepStrictEqual([at('wait').act, at('wait').ready, at('wait').update], ['keep', false, false]);
  assert.strictEqual(at('update').update, true);
  assert.strictEqual(at('merge').ready, true);
  clock.advance(LIMIT);
  assert.strictEqual(at('merge').act, 'end');
});


test('the words of each step name the PR and the slot', () => {
  const clock = fakeClock(), at = (act, slot = null) => slotPlan.stepOf({ slot, me: A, now: clock.now(), limitMs: LIMIT, used: false, act });
  assert.strictEqual(at('merge').why, 'PR #1910 is reviewed and green, so it takes the slot.');
  assert.strictEqual(at('merge', { pr: A, since: clock.now(), ready: false }).why, 'The slot of PR #1910 is open.');
  clock.advance(LIMIT);
  assert.strictEqual(at('merge', { pr: A, since: clock.now() - LIMIT, ready: false }).why, 'The slot of PR #1910 ran out, so the room merges again.');
  assert.strictEqual(slotPlan.readyLine(A), 'PR #1910 is green and up to date now, approve and merge.');
  assert.strictEqual(slotPlan.openOf({ slot: { pr: A, since: clock.now(), ready: false }, now: clock.now(), limitMs: LIMIT }), true);
  assert.strictEqual(slotPlan.openOf({ slot: null, now: clock.now(), limitMs: LIMIT }), false);
});

test('the room\'s own wiring: lastChecks asks slotHoldFor, which refuses another PR, not the slot\'s PR, not the person, and lets go after the limit', async () => {
  const autopilot = await import('../autopilot.ts');
  const clock = fakeClock(), now = clock.now(), ch = 'slot-wiring';
  autopilot.takeSlot(ch, A, now);
  assert.match(autopilot.slotHoldFor(ch, B, false, now).why, /PR #1910 holds the slot/);
  assert.strictEqual(autopilot.slotHoldFor(ch, A, false, now), null);
  assert.strictEqual(autopilot.slotHoldFor(ch, B, true, now), null, 'the person\'s own merge is never asked');
  assert.strictEqual(autopilot.slotReady(ch, A, now), false, 'not ready until the PR is green and up to date');
  clock.advance(LIMIT);
  assert.strictEqual(autopilot.slotHoldFor(ch, B, false, clock.now()), null, 'merges again after the limit');
  assert.strictEqual(autopilot.slotHoldFor('no-slot-here', B, false, now), null);
});

test('lastChecks refuses another PR with person-slot while a slot is open, and not the slot\'s PR, the person or a PR after the limit', async () => {
  const autopilot = await import('../autopilot.ts');
  const ch = 'slot-lastchecks';
  const task = (pr) => ({ id: 't-' + pr, pr, repo: '/nowhere', base: 'main' });
  const pr = { headRefOid: 'a'.repeat(40), statusCheckRollup: [] };
  const ask = (t, byPerson) => autopilot.lastChecks(ch, t, { verdicts: [] }, pr, [], byPerson);
  autopilot.takeSlot(ch, A, FAR);
  const refused = await ask(task(B), false);
  assert.strictEqual(refused.condition, 'person-slot');
  assert.strictEqual(refused.act, 'wait');
  assert.notStrictEqual((await ask(task(A), false) || {}).condition, 'person-slot');
  assert.notStrictEqual((await ask(task(B), true) || {}).condition, 'person-slot');
  autopilot.takeSlot(ch, A, 0);
  assert.notStrictEqual((await ask(task(B), false) || {}).condition, 'person-slot', 'allowed after the limit');
});
