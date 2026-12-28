// Through a real relay with a fake claude and a fake gh: a task whose merged PR says "part 1 of 2"
// leaves its ticket started until the later part is a ticket, then the ticket closes.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, until, makeRepo, removeDir, writeAnswers, sessionToken } from './helpers.ts';

const PR = 'https://github.com/o/r/pull/7';

async function merged(t, title, env = {}) {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  writeAnswers(gh, JSON.stringify({ prs: { [PR]: { state: 'MERGED', title, body: 'Does the first part.' } } }));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh, ...env });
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

test('part 1 of 3 with part 3 never filed still frees part 2, and closes when part 3 is filed', async (t) => {
  const { R, ticket, repo, one } = await merged(t, '3: Big work, part 1 of 3', { RELAY_PROPOSALS: '1' });
  const two = (await R.call('POST', '/tickets', { title: 'Big work, part 2', repo, blockedBy: [ticket.id] })).body.ticket;
  const held = await until(async () => { const x = await one(); return x.heldBack && x; }, 'the hold');
  assert.match(held.heldBack, /1 of the 2 later parts is not on the Board/);
  assert.strictEqual(held.status, 'started');
  const freed = await until(async () => { const x = (await R.call('GET', '/tickets/' + two.id)).body.ticket; return x.waitingFor.length === 0 && x; }, 'part 2 to be freed');
  assert.strictEqual((await one()).codeOnMain, true);
  const asks = (await R.call('GET', '/proposals')).body.proposals;
  assert.strictEqual(asks.length, 1, JSON.stringify(asks));
  assert.match(asks[0].title, /File the missing later parts of .* \(part 1 of 3\)/);
  assert.deepStrictEqual(freed.blockedBy, [ticket.id]);
  const three = await R.call('POST', '/tickets', { title: 'Big work, part 3', repo, blockedBy: [two.id], status: 'ready' });
  assert.strictEqual(three.status, 201, JSON.stringify(three.body));
  await until(async () => (await one()).status === 'done', 'the ticket to close');
});

test('part 3 set aside by the PM until part 1 is done: part 1 closes with no proposal and part 3 is free', async (t) => {
  const { R, ticket, repo, one } = await merged(t, '4: Big work, part 1 of 3', { RELAY_PROPOSALS: '1' });
  assert.strictEqual((await R.call('POST', '/settings', { values: { pmTrust: 2 } })).status, 200);
  await until(async () => (await one()).heldBack, 'the hold');
  const pm = await R.start({ cwd: repo, role: 'pm', title: 'PM: an idea' });
  const sid = pm.sessionId.slice(0, 12);
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sid });
  await R.hook({ hook_event_name: 'Stop', session_id: sid });
  const token = await until(() => { try { return { 'X-Office-Token': sessionToken(pm.sessionId) }; } catch (e) { return null; } }, 'the PM token');
  const three = (await R.call('POST', '/tickets', { title: 'Big work, part 3', repo })).body.ticket;
  const later = await R.call('POST', '/tickets/' + three.id + '/advice', { answer: 'later', of: ticket.id, why: 'It waits for the merge of part 1.' }, token);
  assert.strictEqual(later.status, 200, JSON.stringify(later.body));
  const two = (await R.call('POST', '/tickets', { title: 'Big work, part 2', repo, blockedBy: [ticket.id] })).body.ticket;
  await until(async () => (await one()).status === 'done', 'part 1 to close');
  assert.deepStrictEqual((await R.call('GET', '/proposals')).body.proposals, []);
  const free = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  assert.deepStrictEqual([(await free(two.id)).waitingFor, (await free(three.id)).waitingFor, (await free(three.id)).status], [[], [], 'ready']);
});

test('the missing part waits on the PM, then goes to Needs you after the limit', async (t) => {
  const { R } = await merged(t, '5: Big work, part 1 of 2', { RELAY_PROPOSALS: '1', RELAY_PROPOSAL_LIMIT_MS: '300' });
  const late = await until(async () => { const i = (await R.call('GET', '/needs-you')).body.items.filter((x) => x.kind === 'proposal-late'); return i.length && i; }, 'the late proposal');
  assert.strictEqual(late.length, 1);
  assert.match(late[0].line, /File the missing later parts of/);
});
