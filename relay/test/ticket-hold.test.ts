// Part 1 of ticket 2117: a hold has a reason and a date to look again, and a container (an epic) is never work.
import test from 'node:test';
import assert from 'node:assert';
import { holdFrom, lookAgainOf, pmMayClear, containerWhy } from '../ticket-hold.ts';
import { heldBack, canStart, nextTicket } from '../autopilot-plan.ts';
import { listOf } from '../needs-you-plan.ts';

const NOW = Date.parse('2026-12-28T12:00:00Z');

test('a hold takes a one-line reason and a date, and fills a date when none is given', () => {
  const ok = holdFrom({ holdReason: '  waits\non\tthe release ', holdUntil: '2027-01-05' }, NOW);
  assert.deepStrictEqual(ok, { reason: 'waits on the release', until: '2027-01-05' });
  assert.strictEqual(holdFrom({}, NOW).until, '2027-01-04', 'seven days on');
  assert.match(holdFrom({}, NOW).reason, /no reason/i);
  for (const bad of ['tomorrow', '2027-02-30', '2026-12-27', '2026-12-28']) assert.strictEqual(holdFrom({ holdUntil: bad }, NOW).error?.code, 'bad_hold_until', bad);
  assert.strictEqual(holdFrom({ holdReason: 'x'.repeat(300) }, NOW).error?.code, 'bad_hold_reason');
});

test('the look again date puts one item on Needs you, once its day has come and only while the hold stands', () => {
  const held = (extra) => ({ id: '7', title: 'Later', status: 'ready', mark: 'hold', holdReason: 'waits on the release', holdUntil: '2026-12-28', ...extra });
  const items = lookAgainOf([held({}), held({ id: '8', holdUntil: '2026-12-29' }), held({ id: '9', mark: null }), held({ id: '10', holdUntil: undefined }), held({ id: '11', status: 'done' })], NOW);
  assert.deepStrictEqual(items.map((i) => i.ticket), ['7']);
  assert.match(items[0].line, /waits on the release/);
  assert.deepStrictEqual(lookAgainOf([held({})], NOW).map((i) => i.id), items.map((i) => i.id), 'the same item each time, so it shows once');
  assert.strictEqual(listOf({ seats: [], tasks: [], holdLook: items })[0].kind, 'hold-look');
  assert.deepStrictEqual(listOf({ seats: [], tasks: [], holdLook: [{ id: 'x' }] }), []);
});

test('the PM clears a hold only after its look again date, and never one without a date', () => {
  const held = { status: 'ready', mark: 'hold', holdUntil: '2026-12-28' };
  assert.strictEqual(pmMayClear(held, NOW), null);
  assert.match(pmMayClear({ ...held, holdUntil: '2026-12-29' }, NOW), /look again date/);
  assert.match(pmMayClear({ ...held, holdUntil: undefined }, NOW), /no look again date/);
  assert.match(pmMayClear({ ...held, mark: null }, NOW), /not on hold/);
});

test('a container is never work: nothing starts it and it names why', () => {
  const base = { id: '1', status: 'ready', repo: '/r', approvedBy: 'you', priority: 'normal', title: 'T', createdAt: '2026-12-01T00:00:00Z' };
  const epic = { ...base, id: '2', container: true };
  assert.strictEqual(heldBack(base, [base, epic]), null);
  assert.strictEqual(heldBack(epic, [base, epic]), containerWhy);
  assert.strictEqual(canStart(base, [base, epic]), true);
  assert.strictEqual(canStart(epic, [base, epic]), false);
  assert.strictEqual(nextTicket([epic], () => false, null), null);
  assert.strictEqual(nextTicket([epic, base], () => false, null).id, '1');
});

test('a parts-held item is one Needs you item for its ticket, and one without a ticket is dropped', () => {
  const [item] = listOf({ seats: [], tasks: [], partsHeld: [{ id: 'parts-held|c/2099|1', ticket: '2099', line: 'x' }] });
  assert.strictEqual(item.kind, 'parts-held');
  assert.strictEqual(item.ticket, '2099');
  assert.deepStrictEqual(listOf({ seats: [], tasks: [], partsHeld: [{ id: 'x', line: 'x' }] }), []);
});
