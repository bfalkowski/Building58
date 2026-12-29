// The Jira key in the branch name and at the start of the PR title (relay/jira-key.ts, ticket 2258 part 2), in both modes, and no change without a key.
import test from 'node:test';
import assert from 'node:assert';
import { keyOf, branchOf, titleOf } from '../jira-key.ts';
import { planOf } from '../pr-open-plan.ts';
import * as tasks from '../tasks.ts';

test('a ticket with a Jira key gets a branch and a PR title that start with the key, and one without is unchanged', () => {
  assert.strictEqual(branchOf('B58-123', 'fix-it-abc123'), 'task/B58-123-fix-it-abc123');
  assert.strictEqual(branchOf(null, 'fix-it-abc123'), 'task/fix-it-abc123');
  assert.strictEqual(titleOf({ ticket: 'B58-123', jiraKey: 'B58-123', title: 'Fix it' }), 'B58-123: Fix it');
  assert.strictEqual(titleOf({ ticket: '2262', jiraKey: 'B58-123', title: 'Fix it' }), 'B58-123 2262: Fix it');
  assert.strictEqual(titleOf({ ticket: '2262', jiraKey: null, title: 'Fix it' }), '2262: Fix it');
  assert.strictEqual(titleOf({ ticket: null, jiraKey: null, title: 'Fix it' }), 'Fix it');
});

test('the key is the id with Jira as the store, the mirror id with Jira as the mirror, and nothing else', () => {
  assert.strictEqual(keyOf({ id: 'B58-9', jiraStore: true }), 'B58-9');
  assert.strictEqual(keyOf({ id: '2262', jiraStore: false, mirrorId: 'B58-9' }), 'B58-9');
  assert.strictEqual(keyOf({ id: '2262', jiraStore: false, mirrorId: null }), null);
  assert.strictEqual(keyOf({ id: '2262', jiraStore: true }), null);
  for (const bad of ['b58-9', 'B58-0', 'B58-1 x', 'B58-1/../x', '../B58-1', '10002']) assert.strictEqual(keyOf({ jiraStore: false, mirrorId: bad }), null, bad);
});

test('the title goes through the key scrub and one line', () => {
  const t = titleOf({ ticket: '1', jiraKey: null, title: 'a\nb ghp_' + 'a'.repeat(36) });
  assert.ok(!t.includes('\n') && !t.includes('ghp_' + 'a'.repeat(36)), t);
});

test('the PR the relay opens has the key at the start, or the old title with no key', () => {
  const s = { pr: null, stopped: false, dev: 'gone', idleMs: 0, pushed: true, ahead: 1, bodyFile: 'x', commits: '', ticket: '2262', title: 'T', tried: false };
  assert.strictEqual(planOf({ ...s, jiraKey: 'B58-7' }).title, 'B58-7 2262: T');
  assert.strictEqual(planOf(s).title, '2262: T');
});

test('the Dev brief names the key in the PR title only when there is one', () => {
  const task = { title: 'T', worktree: import.meta.dirname, branch: 'task/B58-7-t', base: 'main', ticket: '2262', env: { file: '.env', ports: [1, 2] } };
  assert.ok(tasks.briefing({ ...task, jiraKey: 'B58-7' }).rules.includes('"B58-7 2262: T"'));
  assert.ok(tasks.briefing(task).rules.includes('"2262: T"'));
});
