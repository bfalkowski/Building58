// The rollback signals (relay/rollback-signals-plan.ts): a revert is matched to a PR by number, never by title, and each of
// the four signals is found only for a PR the room merged.
import test from 'node:test';
import assert from 'node:assert';
import { RUNGS, SIGNALS, revertedPr, namesPr, signalsOf } from '../rollback-signals-plan.ts';

const merge = (o?) => Object.assign({ pr: 'https://github.com/acme/widgets/pull/7', number: 7, repo: 'acme/widgets', ticket: 'T-1', at: '2026-12-16T10:00:00Z', by: 'Autopilot', doneSeen: null }, o);

test('every rung from 3 to 6 names the four signals, and no other rung names any', () => {
  assert.deepStrictEqual(Object.keys(RUNGS), ['3', '4', '5', '6']);
  for (const n of Object.keys(RUNGS)) assert.deepStrictEqual(RUNGS[n], SIGNALS);
  assert.deepStrictEqual(SIGNALS, ['revert', 'red', 'reopened', 'bug']);
});

test('a revert names its PR by the branch or the body, never by the title', () => {
  assert.strictEqual(revertedPr({ headRefName: 'revert-7-42', title: 'x' }), 7);
  assert.strictEqual(revertedPr({ headRefName: 'revert-7-task-x', body: '' }), 7);
  assert.strictEqual(revertedPr({ headRefName: 'task/y', body: 'Reverts acme/widgets#7\n' }), 7);
  assert.strictEqual(revertedPr({ headRefName: 'task/y', body: 'Reverts #12' }), 12);
  assert.strictEqual(revertedPr({ headRefName: 'task/revert-7', title: 'Revert "Add the lobby cards"', body: 'Add it again' }), null);
  assert.strictEqual(revertedPr({ headRefName: 'task/y', title: 'Revert PR #7: Add cards' }), null);
});

test('a ticket names a PR by its link, PR #n or #n, and not by a longer number', () => {
  assert.strictEqual(namesPr('Broken since https://github.com/acme/widgets/pull/7', 'acme/widgets', 7), true);
  assert.strictEqual(namesPr('Broken since PR #7', 'acme/widgets', 7), true);
  assert.strictEqual(namesPr('Broken since PR 7.', 'acme/widgets', 7), true);
  assert.strictEqual(namesPr('see #7', 'acme/widgets', 7), true);
  assert.strictEqual(namesPr('Broken since PR #70 and pull/71', 'acme/widgets', 7), false);
  assert.strictEqual(namesPr('Broken since https://github.com/other/repo/pull/7', 'acme/widgets', 7), false);
});

test('a revert of a PR the room merged is a signal, a revert of another PR is not, and a PR is not its own revert', () => {
  const got = signalsOf({ merges: [merge()], reverts: [{ number: 9, reverts: 7, url: 'u9', at: 'a' }, { number: 10, reverts: 8, url: 'u10', at: 'a' }, { number: 7, reverts: 7, url: 'u7', at: 'a' }] });
  assert.deepStrictEqual(got.map((s) => [s.kind, s.key, s.number]), [['revert', 'revert|7|9', 7]]);
});

test('main red on the commit of a PR the room merged is a signal, once for each red run', () => {
  const got = signalsOf({ merges: [merge()], reds: [{ url: 'r1', sha: 'a', at: 'a', prs: [7, 3] }, { url: 'r2', sha: 'b', at: 'a', prs: [3] }] });
  assert.deepStrictEqual(got.map((s) => [s.kind, s.key]), [['red', 'red|r1']]);
});

test('a ticket seen done after the merge and open now is reopened, and one never seen done is not', () => {
  const open = (status) => ({ id: 'T-1', status, kind: null, title: 'A', body: '', createdAt: '2026-12-16T09:00:00Z' });
  const seen = signalsOf({ merges: [merge({ doneSeen: '2026-12-16T11:00:00Z' })], tickets: [open('ready')] });
  assert.deepStrictEqual(seen.map((s) => [s.kind, s.ticket]), [['reopened', 'T-1']]);
  assert.deepStrictEqual(signalsOf({ merges: [merge()], tickets: [open('started')] }), []);
  assert.deepStrictEqual(signalsOf({ merges: [merge({ doneSeen: 'x' })], tickets: [open('done')] }), []);
  assert.deepStrictEqual(signalsOf({ merges: [merge({ doneSeen: 'x' })], tickets: [open('rejected')] }), []);
});

test('a bug ticket filed after the merge that names the PR is a signal, any other ticket is not', () => {
  const t = (o) => Object.assign({ id: 'T-2', status: 'triage', kind: 'bug', title: 'Cards missing', body: 'Since PR #7.', createdAt: '2026-12-16T12:00:00Z' }, o);
  const kinds = (tickets) => signalsOf({ merges: [merge()], tickets }).map((s) => s.kind);
  assert.deepStrictEqual(kinds([t({})]), ['bug']);
  assert.deepStrictEqual(kinds([t({ kind: 'docs' })]), []);
  assert.deepStrictEqual(kinds([t({ createdAt: '2026-12-16T09:00:00Z' })]), [], 'filed before the merge');
  assert.deepStrictEqual(kinds([t({ body: 'Since PR #8.' })]), []);
  assert.deepStrictEqual(kinds([t({ id: 'T-1' })]), [], 'the ticket of the PR itself');
});
