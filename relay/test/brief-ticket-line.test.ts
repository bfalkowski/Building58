// Ticket 1137: the Dev's brief asks for a "Ticket: #n" line in the PR body when the ticket has a number, and forbids closing keywords.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-brief-line-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const tasks = await import('../tasks.ts');
const base = { title: 'A title', worktree: path.join(import.meta.dirname, '..', '..'), branch: 'task/a-title-aaaaaa', base: 'main', env: { file: '.env', ports: [41052, 41053] } };

test('a numbered ticket brief asks for the Ticket line and names no closing keyword to use', () => {
  const text = tasks.briefing({ ...base, ticket: '1137' }).rules;
  assert.match(text, /Put "Ticket: #1137" on its own line in the PR body/);
  assert.match(text, /Never write Closes or another closing keyword/);
});
test('a ticket with no number, or no ticket, gets no Ticket line', () => {
  assert.doesNotMatch(tasks.briefing({ ...base, ticket: 'T-1' }).rules, /Ticket: #/);
  assert.doesNotMatch(tasks.briefing({ ...base, ticket: null }).rules, /Ticket: #/);
});

test('the brief tells the Dev to write the PR body to .pr-body.md with the Write tool before gh pr create', () => {
  const text = tasks.briefing({ ...base, ticket: '2017' }).rules;
  assert.match(text, /Before you run gh pr create, write the PR body to \.pr-body\.md in your checkout with the Write tool/);
  assert.match(text, /--body-file \.pr-body\.md/);
  assert.match(text, /opens the PR from that file/);
});
