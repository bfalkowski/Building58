// Mechanic row no-pr-gone (relay/mechanic-plan.ts) through a real relay: a task with no PR that Autopilot handed over because
// nothing moved quotes its Dev's last message in the hand-over note, goes
// back to building once the Dev's session has ended. Its Dev's last message was a block (2026-12-15: no git identity), which
// the person never read. The plan's refusals, a running Dev among them, are in relay/test/mechanic-plan.test.ts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileOf } from '../seat-steps.ts';
import { lastSaid } from '../last-said.ts';
import { relay, makeRepo, until } from './helpers.ts';

test('no-pr-gone: the hand-over of a no-PR task quotes its Dev, and the task goes back once its Dev has ended', async (t) => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  const R = await relay({ CLAUDE_CONFIG_DIR: config, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '1500', RELAY_PR_WATCH_SECONDS: '1', RELAY_RESUME: '1' }, undefined, { autoReview: false, mechanic: false });
  t.after(async () => { try { await R.stop(); } finally { fs.rmSync(config, { recursive: true, force: true }); } });
  const repo = makeRepo(R.home);
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  const taskOf = async () => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.ticket === ticket.id);
  await R.call('POST', '/autopilot', { on: true, only: [ticket.id] });
  const task = await until(taskOf, 'the ticket to start');
  await until(async () => (await R.screen(task.owner.terminal)).includes('GOT['), 'the brief');
  const say = (event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: task.owner.sessionId.slice(0, 12) }, extra));
  await say('UserPromptSubmit');
  const file = fileOf(task.worktree, task.owner.sessionId, config);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [{ type: 'assistant', message: { content: [{ type: 'text', text: 'Working on it.' }] } }, { type: 'assistant', message: { content: [{ type: 'text', text: 'I am blocked:\nthis checkout has no user.name or user.email.' }, { type: 'tool_use', name: 'Bash' }] } }].map((e) => JSON.stringify(e)).join('\n') + '\n');
  await say('Stop');
  const parked = await until(async () => { const x = await taskOf(); return x.state === 'waiting_on_you' && x; }, 'the task to be handed over');
  const note = parked.history.filter((h) => h.type === 'moved').pop().note;
  assert.match(note, /last message: "I am blocked: this checkout has no user\.name or user\.email\."/);
  await R.call('POST', '/autopilot', { on: false });
  assert.strictEqual((await R.call('POST', '/settings', { values: { mechanic: true } })).status, 200);
  await R.call('POST', '/terminals/' + task.owner.terminal + '/stop', {});
  const back = await until(async () => { const x = await taskOf(); return x.state !== 'waiting_on_you' && x; }, 'positive: the task to go back');
  assert.strictEqual(back.state, 'building');
  const jams = (await R.call('GET', '/jams')).body.jams.filter((j) => j.kind === 'dev-idle' && j.by === 'the relay');
  assert.strictEqual(jams.length, 1);
});

test('lastSaid: the last assistant text on one line, cut, and nothing for a missing file or a transcript with none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-said-'));
  const file = path.join(dir, 's.jsonl');
  fs.writeFileSync(file, [{ type: 'assistant', message: { content: [{ type: 'text', text: 'first' }] } }, { type: 'user', message: { content: 'second' } }, { type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'side' }] } }, { type: 'assistant', message: { content: [{ type: 'text', text: 'a\nb c d e f' }] } }].map((e) => JSON.stringify(e)).join('\n'));
  assert.strictEqual(lastSaid(file, 100), 'a b c d e f');
  assert.strictEqual(lastSaid(file, 3), 'a b');
  assert.strictEqual(lastSaid(path.join(dir, 'none.jsonl'), 100), '');
  fs.writeFileSync(file, JSON.stringify({ type: 'user', message: { content: 'hi' } }));
  assert.strictEqual(lastSaid(file, 100), '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the ladder loop does the no-pr-gone way back from the work table row, once, while the PR watch tick is idle, and leaves the row alone while the mechanic is off', async (t) => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  const R = await relay({ CLAUDE_CONFIG_DIR: config, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '1500', RELAY_PR_WATCH_SECONDS: '3600', RELAY_WAITS_LOOK_MS: '200', RELAY_LADDER_TICK_MS: '100', RELAY_RESUME: '1' }, undefined, { autoReview: false, mechanic: true });
  t.after(async () => { try { await R.stop(); } finally { fs.rmSync(config, { recursive: true, force: true }); } });
  const repo = makeRepo(R.home);
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  const taskOf = async () => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.ticket === ticket.id);
  const waitsOf = async (id) => { const b = (await R.call('GET', '/waits')).body; return { at: Date.parse(b.at), row: b.waits.find((w) => w.item.kind === 'task' && w.item.id === id) }; };
  const rowOf = async (id) => (await waitsOf(id)).row;
  await R.settled('tick:mechanic');
  assert.strictEqual((await R.call('POST', '/settings', { values: { mechanic: false } })).status, 200);
  await R.call('POST', '/autopilot', { on: true, only: [ticket.id] });
  const task = await until(taskOf, 'the ticket to start');
  await until(async () => (await R.screen(task.owner.terminal)).includes('GOT['), 'the brief');
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: task.owner.sessionId.slice(0, 12) });
  await R.hook({ hook_event_name: 'Stop', session_id: task.owner.sessionId.slice(0, 12) });
  await until(async () => { const x = await taskOf(); return x.state === 'waiting_on_you'; }, 'the task to be handed over');
  await R.call('POST', '/autopilot', { on: false });
  await R.call('POST', '/terminals/' + task.owner.terminal + '/stop', {});
  const row = await until(() => rowOf(task.id), 'its row');
  assert.deepStrictEqual([row.code, row.owner, row.step], ['stalled', 'relay', 2]);
  await until(async () => { const w = await waitsOf(task.id); return Date.parse(w.row.lookAt) < w.at; }, 'the row to be due');
  await until(async () => (await rowOf(task.id)).tries === 0 && (await taskOf()).state === 'waiting_on_you', 'negative: the mechanic is off, so the row is not counted and the task stays');
  assert.strictEqual((await R.call('POST', '/settings', { values: { mechanic: true } })).status, 200);
  const back = await until(async () => { const x = await taskOf(); return x.state !== 'waiting_on_you' && x; }, 'positive: the loop sends the task back');
  assert.strictEqual(back.state, 'building');
  assert.strictEqual((await R.call('GET', '/jams')).body.jams.filter((j) => j.kind === 'dev-idle' && j.by === 'the relay').length, 1, 'once');
});
