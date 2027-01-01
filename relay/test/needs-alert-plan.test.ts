// The rules of the push for a high item left alone (relay/needs-alert-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import { planOf, sent, retry, titleOf } from '../needs-alert-plan.ts';

const WAIT = 15 * 60000, T0 = 1000000;
const item = (extra?) => ({ id: 'main|run1', kind: 'main', severity: 'high', line: 'Look at the failed CI run', ...extra });
const run = (steps) => {
  let track = {}; const out = [];
  for (const [at, items, leased] of steps) {
    const p = planOf({ items, track, now: T0 + at, waitMs: WAIT, leased: !!leased });
    track = p.track;
    for (const s of p.send) track = sent(track, s.key, T0 + at, WAIT);
    out.push(p.send.map((s) => s.n));
  }
  return { out, track };
};

test('a high item pushes at the threshold, once more after a second wait, and then never', () => {
  const { out } = run([[0, [item()]], [WAIT - 1, [item()]], [WAIT, [item()]], [WAIT + 5, [item()]], [2 * WAIT - 1, [item()]], [2 * WAIT, [item()]], [10 * WAIT, [item()]]]);
  assert.deepStrictEqual(out, [[], [], [1], [], [], [2], []]);
});

test('dismissing the item stops the pushes, and a dismissed item that comes back starts again', () => {
  const { out } = run([[0, [item()]], [WAIT, [item()]], [WAIT + 1, []], [2 * WAIT, []], [2 * WAIT + 1, [item()]], [3 * WAIT + 1, [item()]]]);
  assert.deepStrictEqual(out, [[], [1], [], [], [], [1]]);
});

test('words that change while the item stays do not start it again, and the same id from two channels is one item', () => {
  const { out } = run([[0, [item({ line: 'Memory 1' })]], [WAIT, [item({ line: 'Memory 2' }), item({ line: 'Memory 2' })]], [2 * WAIT, [item({ line: 'Memory 3' })]], [3 * WAIT, [item({ line: 'Memory 4' })]]]);
  assert.deepStrictEqual(out, [[], [1], [2], []]);
});

test('a held lease holds the push, and the wait starts again when it lapses', () => {
  const { out } = run([[0, [item()]], [WAIT, [item()], true], [WAIT + 30000, [item()], true], [2 * WAIT, [item()]], [2 * WAIT + 30000 + WAIT, [item()]]]);
  assert.deepStrictEqual(out, [[], [], [], [], [1]], 'nothing at the end of the first wait, since the page was open; the next wait counts from the last lease');
});

test('only a high item is pushed, and a wait of 0 pushes nothing', () => {
  const rest = [item({ severity: 'normal' }), item({ id: 'x', severity: 'low' })];
  assert.deepStrictEqual(planOf({ items: rest, track: {}, now: T0 + 5 * WAIT, waitMs: WAIT, leased: false }), { track: {}, send: [] });
  const due = planOf({ items: [item()], track: { 'main|run1': { due: T0, sent: 0 } }, now: T0 + 1, waitMs: 0, leased: false });
  assert.deepStrictEqual(due.send, []);
});

test('a push the webhook did not take is not counted, and is tried again after a wait', () => {
  let track = planOf({ items: [item()], track: {}, now: T0, waitMs: WAIT, leased: false }).track;
  let p = planOf({ items: [item()], track, now: T0 + WAIT, waitMs: WAIT, leased: false });
  assert.deepStrictEqual(p.send.map((s) => s.n), [1]);
  track = retry(p.track, p.send[0].key, T0 + WAIT, WAIT);
  assert.strictEqual(track['main|run1'].sent, 0);
  p = planOf({ items: [item()], track, now: T0 + WAIT + 1, waitMs: WAIT, leased: false });
  assert.deepStrictEqual(p.send, []);
  p = planOf({ items: [item()], track, now: T0 + 2 * WAIT, waitMs: WAIT, leased: false });
  assert.deepStrictEqual(p.send.map((s) => s.n), [1]);
});

test('a Dev that waits on you and a proposal the PM never decides are pushed after the wait; other normal items are not', () => {
  const dev = { id: 'question|t1', kind: 'question', severity: 'normal', task: 't1', line: 'Answer Dev: it waits on you.' };
  const late = { id: 'proposal-late|p1|1', kind: 'proposal-late', severity: 'normal', task: null, line: 'The PM has not decided p1' };
  const trust = { id: 'question|lead', kind: 'question', severity: 'normal', task: null, line: 'Does it trust this folder?' };
  const merged = { id: 'merged|1', kind: 'merge', severity: 'normal', task: 't1', line: 'x' };
  const items = [dev, late, trust, merged];
  assert.deepStrictEqual(planOf({ items, track: {}, now: T0, waitMs: WAIT, leased: false }).send, [], 'nothing before the wait');
  const track = planOf({ items, track: {}, now: T0, waitMs: WAIT, leased: false }).track;
  const p = planOf({ items, track, now: T0 + WAIT, waitMs: WAIT, leased: false });
  assert.deepStrictEqual(p.send.map((s) => s.key), ['question|t1', 'proposal-late|p1|1']);
});

test('a pushed question goes out twice at most, and stops when it is answered', () => {
  const dev = { id: 'question|t1', kind: 'question', severity: 'normal', task: 't1', line: 'Answer Dev' };
  const { out } = run([[0, [dev]], [WAIT, [dev]], [2 * WAIT, [dev]], [5 * WAIT, [dev]], [5 * WAIT + 1, []], [9 * WAIT, []]]);
  assert.deepStrictEqual(out, [[], [1], [2], [], [], []]);
});

test('a red main whose fix PR waits on the person pushes once, naming the PR, and not a second time', () => {
  const PR = 'https://github.com/o/r/pull/2477';
  const waiting = () => item({ id: 'main-fix|' + PR, kind: 'main-fix', pr: PR, line: 'PR #2477 waits only for your merge' });
  const { out } = run([[0, [waiting()]], [WAIT, [waiting()]], [2 * WAIT, [waiting()]], [30 * WAIT, [waiting()]]]);
  assert.deepStrictEqual(out, [[], [1], [], []]);
  const plain = run([[0, [item({ kind: 'main-fix' })]], [WAIT, [item({ kind: 'main-fix' })]], [2 * WAIT, [item({ kind: 'main-fix' })]]]);
  assert.deepStrictEqual(plain.out, [[], [1], [2]]);
  const p = planOf({ items: [waiting()], track: { [waiting().id]: { due: T0, sent: 0 } }, now: T0, waitMs: WAIT, leased: false });
  assert.strictEqual(titleOf(p.send[0]), 'PR 2477 main is red');
});
