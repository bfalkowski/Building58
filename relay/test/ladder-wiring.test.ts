// Every wait runs on relay/wait-ladder.ts (ticket 2007, Ladder 4 part 2): the round-3 gate, the Lead's turn before Needs you, and the manager sign take their steps from the table, and a room setting moves them.
import test from 'node:test';
import assert from 'node:assert';
import { chaseStep, gateOf, GATE_MINUTES } from '../round-gate.ts';
import { stepOf } from '../wait-ladder.ts';

const MIN = 60000, G = GATE_MINUTES * MIN;

test('the gate chase takes its ask and test steps from the round-gate row, and the finding time from its limit', () => {
  const lead = [{ id: 'f1', to: 'lead' }], now = 100 * G;
  assert.strictEqual(chaseStep({ askedAt: now - G + 1 }, lead, now), null, 'control: inside the limit nothing runs');
  assert.strictEqual(chaseStep({ askedAt: now - G }, lead, now), 'repeat');
  assert.strictEqual(chaseStep({ askedAt: now - 9 * G, repeatedAt: now - G + 1 }, lead, now), null, 'control: the fresh session still has its time');
  assert.strictEqual(chaseStep({ askedAt: now - 9 * G, repeatedAt: now - G }, lead, now), 'test');
  assert.strictEqual(chaseStep({ askedAt: now - 9 * G, repeatedAt: now - G, freshAt: now }, lead, now), null, 'the test is made once');
  const f = [{ id: 'f1', tag: 'technical', blocking: false }];
  assert.strictEqual(gateOf({ round: 3, findings: f, answers: {}, askedAt: 0, now: G - 1 }).followUp.length, 0);
  assert.strictEqual(gateOf({ round: 3, findings: f, answers: {}, askedAt: 0, now: G }).followUp.length, 1);
});

test('the Lead row: its turn lasts the limit it is handed, then the Lead is asked', () => {
  const since = 5 * MIN;
  assert.strictEqual(stepOf('lead-stuck', { since, now: since + 30 * MIN - 1 }, { leadMs: 30 * MIN }).step, 'wait');
  assert.strictEqual(stepOf('lead-stuck', { since, now: since + 30 * MIN }, { leadMs: 30 * MIN }).step, 'ask-session');
  assert.strictEqual(stepOf('lead-stuck', { since, now: since + 5 * MIN }, { leadMs: 5 * MIN }).step, 'ask-session', 'a shorter setting moves it');
});

test('the PM check and the manager sign: no session is asked for the check, and an explained sign stops every step', () => {
  assert.strictEqual(stepOf('pm-check', { since: 0, now: 10 * MIN - 1 }, { pmCheckMs: 10 * MIN }).step, 'wait');
  assert.deepStrictEqual(stepOf('pm-check', { since: 0, now: 10 * MIN }, { pmCheckMs: 10 * MIN }), { step: 'relay-default', action: 'start-without-check' });
  assert.strictEqual(stepOf('manager-sign', { since: 0, now: 60 * MIN - 1 }).step, 'wait');
  assert.strictEqual(stepOf('manager-sign', { since: 0, now: 60 * MIN }).step, 'ask-session');
  assert.strictEqual(stepOf('manager-sign', { since: 0, now: 600 * MIN, answered: true }).step, 'done');
});

test('a row with no default and a short askMs reaches the person at askMs, not at the long default', () => {
  const askedAt = 60 * MIN;
  assert.strictEqual(stepOf('manager-sign', { since: 0, now: askedAt + MIN - 1, askedAt }, { askMs: MIN }).step, 'wait');
  assert.strictEqual(stepOf('manager-sign', { since: 0, now: askedAt + MIN, askedAt }, { askMs: MIN }).push, true);
});

test('an open sign nobody explains wakes the manager once, then flags its Needs you item; an explained sign does neither', async () => {
  const { chaseSigns, chOf, needsItems } = await import('../manager-watch.ts');
  const c = chOf('sign-wiring'), T = Date.parse('2026-01-01T00:00:00Z'), H = 60 * MIN;
  c.open = { a: { at: T, reason: 'T-1 is stuck.', tickets: [], tasks: [], prs: [] }, b: { at: T, reason: 'T-2 is stuck.', tickets: [], tasks: [], prs: [] } };
  c.explains = [{ key: 'b', at: T, text: 'seen' }];
  chaseSigns(c, T + H - 1);
  assert.strictEqual(c.notes.length, 0, 'control: inside the limit nothing is pushed');
  chaseSigns(c, T + H);
  assert.deepStrictEqual(c.notes.map((n) => [n.key, n.kind]), [['a', 'sign-unanswered']], 'one note, and none for the explained sign');
  chaseSigns(c, T + H + 1);
  assert.strictEqual(c.notes.length, 1, 'asked once');
  assert.ok(!c.open.a.lateAt);
  chaseSigns(c, T + H + 10 * MIN);
  assert.strictEqual(c.open.a.lateAt, T + H + 10 * MIN);
  const a = needsItems('sign-wiring').find((x) => x.key === 'a'), b = needsItems('sign-wiring').find((x) => x.key === 'b');
  assert.match(a.text, /has not explained it in time/);
  assert.doesNotMatch(b.text, /in time/);
});
