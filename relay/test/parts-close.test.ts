// Through a real relay with a fake claude and a fake gh: a task whose merged PR says "part 1 of 2"
// leaves its ticket started until the later part is a ticket, then the ticket closes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, until, makeRepo, removeDir, writeAnswers } = require('./helpers.ts');

const PR = 'https://github.com/o/r/pull/7';

async function merged(t, title) {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  writeAnswers(gh, JSON.stringify({ prs: { [PR]: { state: 'MERGED', title, body: 'Does the first part.' } } }));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(async () => { try { await R.stop(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home);
  const ticket = (await R.call('POST', '/tickets', { title: 'Big work', repo })).body.ticket;
  const task = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  await R.hook({ hook_event_name: 'PostToolUse', session_id: task.owner.sessionId.slice(0, 12), pr_url: PR, cwd: task.worktree });
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.pr === PR, 'the PR');
  await R.call('POST', '/terminals/' + task.worker.terminal + '/stop', {});
  await until(async () => !(await R.call('GET', '/tasks/' + task.id)).body.task.worker, 'the worker to go');
  await R.call('POST', '/tasks/' + task.id + '/move', { to: 'done' });
  return { R, ticket, repo, one: async () => (await R.call('GET', '/tickets/' + ticket.id)).body.ticket };
}

test('part 1 of 2 stays started until the later part is filed, blocked by it', async (t) => {
  const { R, ticket, repo, one } = await merged(t, '1: Big work, part 1 of 2');
  const held = await until(async () => { const x = await one(); return x.heldBack && x; }, 'the hold');
  assert.strictEqual(held.status, 'started');
  assert.match(held.heldBack, /part 1 of 2, and 1 of the 1 later parts is not on the Board/);
  const next = await R.call('POST', '/tickets', { title: 'Big work, part 2', repo, blockedBy: [ticket.id] });
  assert.strictEqual(next.status, 201, JSON.stringify(next.body));
  await until(async () => (await one()).status === 'done', 'the ticket to close');
});

test('a PR that says no part closes its ticket as before', async (t) => {
  const { one } = await merged(t, '2: Whole work');
  await until(async () => (await one()).status === 'done', 'the ticket to close');
});
