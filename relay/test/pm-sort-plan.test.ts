// When Triage grows, the relay asks the PM to sort it (relay/pm-sort-plan.ts): at 20, or +10 since the last sort,
// at most once an hour, never in a turn.
import test from 'node:test';
import assert from 'node:assert';
import { growthOf, GAP_MS } from '../pm-sort-plan.ts';

const NOW = Date.parse('2026-12-16T10:00:00Z');
const act = (count, last, o?) => growthOf({ count, last, now: NOW, inTurn: false, ...o }).act;

test('below 20 nothing is asked, at 20 the PM is asked', () => {
  assert.strictEqual(act(19, null), 'none');
  assert.strictEqual(act(20, null), 'ask');
  assert.strictEqual(act(35, null), 'ask');
});

test('asked once at 20, and not again within the hour, even at 30', () => {
  const sent = { at: NOW, count: 20 };
  assert.strictEqual(act(20, sent), 'none');
  const later = { at: NOW - 10 * 60 * 1000, count: 20 };
  const r = growthOf({ count: 30, last: later, now: NOW, inTurn: false });
  assert.strictEqual(r.act, 'none');
  assert.strictEqual(r.retryIn, GAP_MS - 10 * 60 * 1000, 'it says when the hour ends');
});

test('after the hour it asks again only at +10 since the last sort', () => {
  const old = { at: NOW - GAP_MS, count: 20 };
  assert.strictEqual(act(29, old), 'none');
  assert.strictEqual(act(30, old), 'ask');
  assert.strictEqual(act(20, { at: NOW - GAP_MS, count: 12 }), 'ask', 'a sort at 12, then back to 20');
  assert.strictEqual(act(20, { at: NOW - 1000, count: 12 }), 'none', 'but not within the hour');
});

test('while the PM is in a turn it waits, and asks when the turn ends', () => {
  assert.strictEqual(act(20, null, { inTurn: true }), 'wait');
  assert.strictEqual(act(19, null, { inTurn: true }), 'none');
  assert.strictEqual(act(20, null, { inTurn: false }), 'ask');
});
