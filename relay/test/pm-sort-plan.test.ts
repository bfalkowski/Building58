// When Triage grows, the relay asks the PM to sort it (relay/pm-sort-plan.ts): at 20, or +10 since the last sort,
// at most once an hour, never in a turn.
import test from 'node:test';
import assert from 'node:assert';
import { growthOf, lowered, GAP_MS } from '../pm-sort-plan.ts';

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

test('Triage cleared after a sort at 20 and back at 20 an hour later asks again', () => {
  const sent = { at: NOW - GAP_MS, count: 20 };
  assert.strictEqual(act(20, sent), 'none', 'without lowering, it would wait for 30');
  const cleared = lowered(sent, 3);
  assert.deepStrictEqual(cleared, { at: sent.at, count: 3 });
  assert.strictEqual(act(20, cleared), 'ask');
  assert.strictEqual(lowered(sent, 25), sent, 'above 20 it does not lower');
  assert.strictEqual(lowered(null, 3), null);
});

test('askGrown sends once at 20, records the sort, and does not send again within the hour', async () => {
  const sort = await import('../pm-sort.ts');
  const sent = [];
  const send = async (channel) => { sent.push(channel); sort.noteSent(channel, 20, NOW); return { done: true, sent: true }; };
  const first = await sort.askGrown('c-test', NOW, { count: 20, inTurn: false, send });
  assert.deepStrictEqual(first, { done: true, sent: true });
  const again = await sort.askGrown('c-test', NOW + 60000, { count: 30, inTurn: false, send });
  assert.strictEqual(again.done, true);
  assert.ok(again.retryIn > 0, 'it says when the hour ends');
  assert.strictEqual(sent.length, 1);
  const turn = await sort.askGrown('c-test', NOW + GAP_MS, { count: 3, inTurn: true, send });
  assert.strictEqual(turn.done, true, 'cleared to 3: nothing to ask');
  const busy = await sort.askGrown('c-test', NOW + 2 * GAP_MS, { count: 20, inTurn: true, send });
  assert.deepStrictEqual([busy.done, sent.length], [false, 1], 'in a turn it waits');
  await sort.askGrown('c-test', NOW + 2 * GAP_MS, { count: 20, inTurn: false, send });
  assert.strictEqual(sent.length, 2, 'regrown to 20 after the clear: asked again');
});

test('lowered changes nothing at 20 or at the same size', () => {
  const sent = { at: NOW, count: 25 };
  assert.strictEqual(lowered(sent, 20), sent, 'at 20 it is not below 20');
  const low = { at: NOW, count: 3 };
  assert.strictEqual(lowered(low, 3), low, 'the same size gives the same object');
  assert.strictEqual(lowered(low, 5), low, 'a larger size does not raise it');
});
