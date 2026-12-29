// 1779: the relay answers two questions of the PM check itself, before the PM is asked: done on main, and a duplicate.
// Each case pairs an input the plan must hold with one it must pass on to the PM.
import test from 'node:test';
import assert from 'node:assert';
import { plan, namesTicket } from '../pm-check-plan.ts';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const T = { id: '1779', repo: '/r', title: 'PM check before a start: code checks first, then the PM (part 5 of 1774)', body: 'Do it.', createdAt: '2026-12-10T00:00:00Z', status: 'ready', blockedBy: [] };
const run = (over: Record<string, any> = {}) => plan({ ticket: T, rung: 2, merged: [], log: [], tickets: [T], now: NOW, ...over });
const pr = (over = {}) => ({ number: 1790, title: 'Some work', body: 'Ticket: #1779\n', mergedAt: '2026-12-17T00:00:00Z', ...over });

test('a merged PR with a Ticket line holds the ticket as not needed, with the evidence, and the PM is not asked', () => {
  const held = run({ merged: [pr()] });
  assert.deepStrictEqual([held.do, (held as any).answer, (held as any).action, (held as any).ids], ['hold', 'not-needed', 'close', []]);
  assert.match((held as any).why, /PR #1790 merged 2026-12-17 names 1779/);
});
test('a PR that names another ticket, or is not merged, or was merged before the ticket was filed, passes to the PM', () => {
  for (const merged of [[pr({ body: 'Ticket: #1780\n' })], [pr({ mergedAt: null })], [pr({ mergedAt: '2026-12-01T00:00:00Z' })], [pr({ body: 'Ticket: #17790\n' })]]) assert.strictEqual(run({ merged }).do, 'ask-pm');
});
test('namesTicket reads the Ticket line, a leading id in the title and a closing keyword, and nothing looser', () => {
  assert.strictEqual(namesTicket({ title: '1779: PM check', body: '' }, '1779'), true);
  assert.strictEqual(namesTicket({ title: 'x', body: 'Fixes #1779' }, '1779'), true);
  assert.strictEqual(namesTicket({ title: 'x', body: 'Ticket: #1779' }, '1779'), true);
  assert.strictEqual(namesTicket({ title: 'x', body: 'Related to #1779, see Ticket: #1780' }, '1779'), false);
  assert.strictEqual(namesTicket({ title: 'Follow-up of 1779: more', body: '' }, '1779'), false);
});
test('a commit on main whose subject starts with the id holds it; the same subject before the ticket existed does not', () => {
  assert.strictEqual(run({ log: [{ sha: 'abcdef1234567', at: '2026-12-17T00:00:00Z', subject: '1779: the work' }] }).do, 'hold');
  assert.strictEqual(run({ log: [{ sha: 'abcdef1234567', at: '2026-12-01T00:00:00Z', subject: '1779: the work' }] }).do, 'ask-pm');
  assert.strictEqual(run({ log: [{ sha: 'abcdef1234567', at: '2026-12-17T00:00:00Z', subject: 'x 1779: the work' }] }).do, 'ask-pm');
});
test('below the Hold rung the PM only advises, so nothing is held and the facts say what was found', () => {
  const asked = run({ rung: 1, merged: [pr()] }) as any;
  assert.strictEqual(asked.do, 'ask-pm');
  assert.match(asked.facts, /may be done: PR #1790/);
});
test('a close title on an older open ticket holds the newer one as a duplicate of it', () => {
  const older = { ...T, id: '1700', title: 'PM check before a start: code checks first, then the PM', createdAt: '2026-12-01T00:00:00Z' };
  const held = run({ tickets: [T, older] }) as any;
  assert.deepStrictEqual([held.do, held.answer, held.action, held.ids], ['hold', 'duplicate', 'merge', ['1700']]);
});
test('a recently done twin holds; an old done twin, a newer ready twin, a twin of another repo and a ticket in its chain do not', () => {
  const twin = { ...T, id: '1700', title: 'PM check before a start: code checks first, then the PM', createdAt: '2026-12-01T00:00:00Z' };
  assert.strictEqual(run({ tickets: [T, { ...twin, status: 'done' }] }).do, 'hold');
  assert.strictEqual(run({ tickets: [T, { ...twin, status: 'done', createdAt: '2026-01-01T00:00:00Z' }] }).do, 'ask-pm');
  assert.strictEqual(run({ tickets: [T, { ...twin, createdAt: '2026-12-15T00:00:00Z' }] }).do, 'ask-pm');
  assert.strictEqual(run({ tickets: [T, { ...twin, repo: '/other' }] }).do, 'ask-pm');
  assert.strictEqual(run({ tickets: [T, { ...twin, blockedBy: ['1779'] }] }).do, 'ask-pm');
  assert.strictEqual(run({ tickets: [T, { ...twin, status: 'rejected' }] }).do, 'ask-pm');
});
test('the parts of one epic do not match each other by their shared part words', () => {
  const sibling = { ...T, id: '1777', title: 'A task whose Dev is gone starts again by itself (part 3 of 1774)', createdAt: '2026-12-01T00:00:00Z' };
  assert.strictEqual(run({ tickets: [T, sibling] }).do, 'ask-pm');
});
test('a failed read is said in the facts and is never an answer', () => {
  const asked = run({ merged: null, log: null }) as any;
  assert.strictEqual(asked.do, 'ask-pm');
  assert.match(asked.facts, /could not search/);
  assert.match((run({ merged: null }) as any).facts, /no pull requests \(the read failed\)/);
});
test('a ticket nothing matches goes to the PM with the searches in the facts', () => {
  const asked = run() as any;
  assert.match(asked.facts, /nothing names it/);
  assert.match(asked.facts, /No open or recently done ticket has a close title/);
});
test('1840: a ticket that follows a ticket, or names one by number, is never merged into it; the same title with no mention still is', () => {
  const older = { ...T, id: '1700', title: 'PM check before a start: code checks first, then the PM', createdAt: '2026-12-01T00:00:00Z' };
  assert.strictEqual(run({ tickets: [T, older] }).do, 'hold');
  for (const body of ['Follow-up of 1700 (PR 1811), which fixed this only for one job.', 'follow-up to #1700', 'after 1700', 'Redo of 1700.', 'See 1700.']) {
    const asked = run({ ticket: { ...T, body }, tickets: [{ ...T, body }, older] }) as any;
    assert.strictEqual(asked.do, 'ask-pm', body);
  }
  assert.strictEqual(run({ ticket: { ...T, body: 'Costs 17000 ms and 1700x more' }, tickets: [T, older] }).do, 'hold', 'a longer number is not a mention');
});
test('1840: a done twin is held as a proposal only; an open twin is not', () => {
  const twin = { ...T, id: '1700', title: 'PM check before a start: code checks first, then the PM', createdAt: '2026-12-01T00:00:00Z' };
  assert.strictEqual((run({ tickets: [T, { ...twin, status: 'done' }] }) as any).proposeOnly, true);
  assert.strictEqual((run({ tickets: [T, { ...twin, status: 'started' }] }) as any).proposeOnly, false);
  assert.strictEqual((run({ tickets: [T, twin] }) as any).proposeOnly, false);
});

test('2117: a twin the PM answered for this ticket is not proposed again, and another twin still is', () => {
  const twin = { ...T, id: '1700', title: 'PM check before a start: code checks first, then the PM', createdAt: '2026-12-01T00:00:00Z' };
  const other = { ...twin, id: '1701' };
  assert.strictEqual(run({ tickets: [T, twin] }).do, 'hold');
  assert.strictEqual(run({ tickets: [T, twin], settled: ['1700'] }).do, 'ask-pm');
  const next = run({ tickets: [T, twin, other], settled: ['1700'] }) as any;
  assert.deepStrictEqual([next.do, next.ids], ['hold', ['1701']]);
});
