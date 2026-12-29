// The quiet-room rule (relay/quiet-room-plan.ts): each case has one input it must act on and one it must refuse.
import test from 'node:test';
import assert from 'node:assert';
import { heldOf, planOf, sent, retry, PUSH_EVERY_MS } from '../quiet-room-plan.ts';

const MIN = 60000;
const NOW = Date.UTC(2026, 11, 26, 8, 0);
const PR = { ticket: '1895', pr: 'https://github.com/o/r/pull/9' };
const base = (o?) => Object.assign({ now: NOW, on: true, paused: false, limitReached: false, ready: [], prs: [PR], activeAt: NOW - 31 * MIN, mergedAt: 0, quietMs: 30 * MIN, idle: 'Main is red, so 1900 waits', track: null, canPush: true }, o);
const second = (o?) => { const first = planOf(base(o)); return planOf(base(Object.assign({ track: first.track }, o))); };

test('quiet for 31 minutes with a waiting PR is quiet, and 29 minutes is busy', () => {
  assert.strictEqual(planOf(base()).kind, 'quiet');
  const busy = planOf(base({ activeAt: NOW - 29 * MIN }));
  assert.strictEqual(busy.kind, 'busy');
  assert.strictEqual(busy.push, null);
  assert.strictEqual(busy.item, null);
  assert.strictEqual(busy.tryFix, false);
});

test('a merge counts as moving: quiet sessions with a PR merged 5 minutes ago are busy', () => {
  assert.strictEqual(planOf(base({ mergedAt: NOW - 5 * MIN })).kind, 'busy');
});

test('the first pass only tries the known fixes, and the second pass shows the item, the push and the jam', () => {
  const one = planOf(base());
  assert.strictEqual(one.tryFix, true);
  assert.strictEqual(one.item, null);
  assert.strictEqual(one.push, null);
  assert.strictEqual(one.jam, null);
  const two = second();
  assert.strictEqual(two.tryFix, false);
  assert.match(two.item.line, /The room is quiet since 2026-12-26 07:29 UTC.*Main is red, so 1900 waits.*1895 \(PR https:\/\/github\.com\/o\/r\/pull\/9\)/);
  assert.strictEqual(two.item.kind, 'quiet-room');
  assert.strictEqual(two.item.id, 'quiet-room|' + (NOW - 31 * MIN));
  assert.strictEqual(two.push.n, 1);
  assert.match(two.jam.fix, /^quiet-room: Main is red/);
});

test('a second pass of the same period sends no second message and logs no second jam before 2 hours', () => {
  const two = second();
  const kept = sent(two.track, NOW);
  const three = planOf(base({ track: kept, now: NOW + 30000, activeAt: NOW - 31 * MIN }));
  assert.strictEqual(three.push, null);
  assert.strictEqual(three.jam, null);
  assert.ok(three.item, 'the item stays');
  const later = planOf(base({ track: kept, now: NOW + PUSH_EVERY_MS - 1 }));
  assert.strictEqual(later.push, null);
  const due = planOf(base({ track: kept, now: NOW + PUSH_EVERY_MS }));
  assert.strictEqual(due.push.n, 2);
});

test('a push the webhook did not take is tried again after 5 minutes, not at once', () => {
  const kept = retry(second().track, NOW);
  assert.strictEqual(planOf(base({ track: kept, now: NOW + 4 * MIN })).push, null);
  assert.strictEqual(planOf(base({ track: kept, now: NOW + 5 * MIN })).push.n, 1);
});

test('with no push address nothing is pushed, and the item and the jam still come', () => {
  const two = second({ canPush: false });
  assert.strictEqual(two.push, null);
  assert.ok(two.item);
  assert.ok(two.jam);
});

test('a paused room, Autopilot off, or the merge limit reached is not quiet', () => {
  for (const o of [{ paused: true }, { on: false }, { limitReached: true }, { quietMs: 0 }]) {
    const p = second(o);
    assert.strictEqual(p.kind, 'off');
    assert.strictEqual(p.item, null);
    assert.strictEqual(p.push, null);
    assert.strictEqual(p.track, null);
  }
});

test('work that moves again ends the period: the track is forgotten and a new quiet period sends again', () => {
  const kept = sent(second().track, NOW);
  assert.strictEqual(planOf(base({ track: kept, activeAt: NOW - MIN })).track, null);
  const next = planOf(base({ track: kept, now: NOW + 3 * 60 * MIN, activeAt: NOW + 60 * MIN }));
  assert.strictEqual(next.tryFix, true, 'a new last-moved time is a new period');
  assert.strictEqual(next.track.pushes, 0);
});

test('an approved Ready ticket alone is work; nothing approved and no PR says Autopilot has nothing to start, with no push', () => {
  assert.strictEqual(planOf(base({ prs: [], ready: ['1900'] })).kind, 'quiet');
  const none = planOf(base({ prs: [], ready: [] }));
  assert.strictEqual(none.kind, 'nothing');
  assert.match(none.item.line, /Autopilot has nothing it may start/);
  assert.strictEqual(none.push, null);
  assert.strictEqual(none.jam, null);
  assert.strictEqual(planOf(base({ prs: [], ready: [], activeAt: NOW - MIN })).item, null, 'not before the room has been quiet');
});

test('exactly the wait is quiet, and one millisecond less is busy', () => {
  assert.strictEqual(planOf(base({ activeAt: NOW - 30 * MIN })).kind, 'quiet');
  assert.strictEqual(planOf(base({ activeAt: NOW - 30 * MIN + 1 })).kind, 'busy');
});

test('the line names approved Ready tickets and PRs, five at most, and counts the rest', () => {
  const prs = [1, 2, 3, 4, 5].map((n) => ({ ticket: 'T' + n, pr: 'https://github.com/o/r/pull/' + n }));
  const five = second({ prs }).item.line;
  assert.match(five, /T5 \(PR/);
  assert.doesNotMatch(five, /more/);
  const seven = second({ prs, ready: ['R1', 'R2'] }).item.line;
  assert.match(seven, /and 2 more\./);
  assert.doesNotMatch(seven, /R1/);
  assert.match(second({ prs: [], ready: ['R1'] }).item.line, /Waiting: R1 \(Ready\)\./);
  assert.match(second({ prs: [{ ticket: null, pr: 'https://github.com/o/r/pull/3' }] }).item.line, /a task \(PR https:\/\/github\.com\/o\/r\/pull\/3\)/);
});

test('the push counts up: the first is 1, the next after 2 hours is 2, the one after is 3', () => {
  let track = sent(second().track, NOW);
  track = sent(planOf(base({ track, now: NOW + PUSH_EVERY_MS })).track, NOW + PUSH_EVERY_MS);
  assert.strictEqual(planOf(base({ track, now: NOW + 2 * PUSH_EVERY_MS })).push.n, 3);
});

const HELD = [{ id: '2186', why: 'In Triage' }, { id: '2190', why: 'Waiting for 2186' }];
const heldBase = (o?) => base(Object.assign({ prs: [], ready: [], held: HELD, building: false, activeAt: NOW - 15 * MIN, idle: 'nothing' }, o));

test('held tickets, none startable and nothing building: the item at 15 minutes with each cause, the push at 30, neither before', () => {
  const early = planOf(heldBase({ activeAt: NOW - 15 * MIN + 1 }));
  assert.strictEqual(early.kind, 'busy');
  assert.strictEqual(early.item, null);
  const at15 = planOf(heldBase());
  assert.strictEqual(at15.item.kind, 'quiet-room');
  assert.match(at15.item.line, /2186 \(In Triage\), 2190 \(Waiting for 2186\)/);
  assert.strictEqual(at15.push, null);
  assert.strictEqual(at15.jam, null);
  const justBefore = planOf(heldBase({ activeAt: NOW - 30 * MIN + 1, now: NOW }));
  assert.strictEqual(justBefore.push, null);
  const at30 = planOf(heldBase({ activeAt: NOW - 30 * MIN }));
  assert.strictEqual(at30.push.n, 1);
  assert.strictEqual(at30.push.ticket, '2186');
  assert.match(at30.jam.fix, /2 held tickets/);
  assert.ok(at30.item);
});

test('a task being built gives neither the item nor the push, and a startable Ready ticket uses the old rule', () => {
  for (const age of [15, 30, 120]) {
    const p = planOf(heldBase({ building: true, activeAt: NOW - age * MIN }));
    assert.strictEqual(p.item, null);
    assert.strictEqual(p.push, null);
  }
  assert.strictEqual(planOf(heldBase({ ready: ['1900'] })).kind, 'busy', 'startable work waits the full 30 minutes');
});

test('the held push repeats only after 6 hours, and with no held ticket the room says nothing to start', () => {
  const track = sent(planOf(heldBase({ activeAt: NOW - 30 * MIN })).track, NOW);
  assert.strictEqual(planOf(heldBase({ activeAt: NOW - 30 * MIN, track, now: NOW + 60000 })).push, null);
  assert.strictEqual(planOf(heldBase({ activeAt: NOW - 30 * MIN, track, now: NOW + PUSH_EVERY_MS })).push.n, 2);
  assert.strictEqual(planOf(heldBase({ held: [] })).kind, 'busy');
  assert.strictEqual(planOf(heldBase({ held: [], activeAt: NOW - 31 * MIN })).kind, 'nothing');
});

test('the held line names five tickets and counts the rest', () => {
  const held = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: 'H' + n, why: 'In Triage' }));
  const line = planOf(heldBase({ held })).item.line;
  assert.match(line, /H5 \(In Triage\) and 2 more\./);
  assert.doesNotMatch(line, /H6/);
});

test('heldOf gives the hasTask check the whole ticket, skips a ticket with a task and one outside the allowed list, and keeps the cause', () => {
  const all = [{ id: '5', status: 'triage' }, { id: '6', status: 'ready' }, { id: '7', status: 'started' }, { id: '8', status: 'triage' }];
  const why = (t) => (t.id === '6' ? null : 'In Triage');
  const hasTask = (t) => t.id === '5';
  const allowed = (t, only) => !only || only.includes(t.id);
  assert.deepStrictEqual(heldOf(all, hasTask, null, why, allowed), [{ id: '8', why: 'In Triage' }]);
  assert.deepStrictEqual(heldOf(all, () => false, ['5'], why, allowed), [{ id: '5', why: 'In Triage' }]);
});
