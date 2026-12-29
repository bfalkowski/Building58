// The quiet-room rows (relay/quiet-room-rules.ts): each row acts on its case and refuses the near miss, and names a counted jam kind.
import test from 'node:test';
import assert from 'node:assert';
import { rowOf, jamOf, ROWS } from '../quiet-room-rules.ts';
import { planOf } from '../quiet-room-plan.ts';
import { JAM_KINDS } from '../metrics-plan.ts';

const MIN = 60000;
const NOW = Date.UTC(2026, 11, 29, 8, 0);
const PR = { ticket: '1895', pr: 'https://github.com/o/r/pull/9' };
const facts = (o?) => Object.assign({ now: NOW, on: true, paused: false, limitReached: false, ready: [], prs: [], held: [], building: false, activeAt: NOW - 31 * MIN, mergedAt: 0, quietMs: 30 * MIN, idle: 'x', track: null, canPush: true }, o);
const row = (o?) => { const f = facts(o); const r = rowOf(f, Math.max(f.activeAt, f.mergedAt)); return r ? r.id : null; };
const HELD = [{ id: '2187', why: 'waits for 2186' }];

test('every row names a counted jam kind, needs no PR, and is the relay or the person', () => {
  for (const r of ROWS) {
    assert.ok(r.jam === null || Object.hasOwn(JAM_KINDS, r.jam), r.id);
    assert.strictEqual(r.pr, 'none', r.id);
    assert.ok(['relay', 'person'].includes(r.owner), r.id);
  }
  assert.strictEqual(jamOf('quiet-work'), 'other');
  assert.strictEqual(jamOf('held-tickets'), 'other');
  assert.strictEqual(jamOf('nothing-to-start'), null);
  assert.strictEqual(jamOf('no-such-row'), 'other');
});

test('quiet-work: an open PR or an approved Ready ticket is a row after 30 minutes, not after 29', () => {
  assert.strictEqual(row({ prs: [PR] }), 'quiet-work');
  assert.strictEqual(row({ ready: ['2200'] }), 'quiet-work');
  assert.strictEqual(row({ prs: [PR], activeAt: NOW - 29 * MIN }), null);
  assert.strictEqual(planOf(facts({ prs: [PR] })).row, 'quiet-work');
});

test('held-tickets: held tickets with nothing startable is a row after 15 minutes, not after 14, and not while a task builds', () => {
  assert.strictEqual(row({ held: HELD, activeAt: NOW - 16 * MIN }), 'held-tickets');
  assert.strictEqual(row({ held: HELD, activeAt: NOW - 14 * MIN }), null);
  assert.strictEqual(row({ held: HELD, building: true }), null);
  assert.strictEqual(row({ held: HELD, prs: [PR] }), 'quiet-work');
  assert.strictEqual(row({ held: HELD, quietMs: 10 * MIN, activeAt: NOW - 11 * MIN }), 'held-tickets');
});

test('nothing-to-start: no work and no held ticket is a row after 30 minutes, not after 29', () => {
  assert.strictEqual(row(), 'nothing-to-start');
  assert.strictEqual(row({ activeAt: NOW - 29 * MIN }), null);
  const p = planOf(facts());
  assert.strictEqual(p.kind, 'nothing');
  assert.strictEqual(p.push, null);
  assert.strictEqual(p.jam, null);
});

test('the watch is on by default and off only for Settings 0, Autopilot off, a pause or the merge limit', () => {
  assert.strictEqual(planOf(facts({ prs: [PR] })).kind, 'quiet');
  for (const o of [{ quietMs: 0 }, { on: false }, { paused: true }, { limitReached: true }]) assert.strictEqual(planOf(facts({ prs: [PR], ...o })).kind, 'off');
});
