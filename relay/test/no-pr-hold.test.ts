// The no-PR hold through a real relay (relay/no-pr-hold-plan.ts): after two tasks in a row end with no PR and no commit Autopilot starts
// no third, Needs you shows one item with the last message of each Dev, and answering the item lets the third start. Each hand-over quotes its Dev.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileOf } from '../seat-steps.ts';
import { relay, makeRepo, until } from './helpers.ts';

test('two no-PR tasks in a row hold new starts with one item that quotes both Devs, and answering it lets the next start', async (t) => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  const R = await relay({ CLAUDE_CONFIG_DIR: config, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '1500', RELAY_PR_WATCH_SECONDS: '1', RELAY_RESUME: '1', RELAY_AUTOPILOT_AT_ONCE: '1', RELAY_WIP_LIMIT: '1' }, undefined, { autoReview: false, mechanic: false });
  t.after(async () => { try { await R.stop(); } finally { fs.rmSync(config, { recursive: true, force: true }); } });
  const repo = makeRepo(R.home);
  const make = async (title) => (await R.call('POST', '/tickets', { title, repo })).body.ticket;
  const first = await make('First a.txt');
  const second = await make('Second b.txt');
  const third = await make('Third c.txt');
  const taskOf = async (ticket) => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.ticket === ticket.id);
  const endNoPr = async (ticket, said) => {
    const task = await until(() => taskOf(ticket), 'the ticket to start');
    await until(async () => (await R.screen(task.owner.terminal)).includes('GOT['), 'the brief');
    const say = (event) => R.hook({ hook_event_name: event, session_id: task.owner.sessionId.slice(0, 12) });
    await say('UserPromptSubmit');
    const file = fileOf(task.worktree, task.owner.sessionId, config);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: said }] } }) + '\n');
    await say('Stop');
    const parked = await until(async () => { const x = await taskOf(ticket); return x.state === 'waiting_on_you' && x; }, 'the task to be handed over');
    assert.match(parked.history.filter((h) => h.type === 'moved').pop().note, new RegExp('last message: "' + said + '"'));
  };
  const items = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'no-pr-hold');
  await R.call('POST', '/autopilot', { on: true });
  await endNoPr(first, 'Blocked: no git identity.');
  assert.deepStrictEqual(await items(), [], 'one no-PR task holds nothing');
  await endNoPr(second, 'Blocked: the remote refused.');
  const shown = await until(async () => { const i = await items(); return i.length ? i : null; }, 'the Needs you item');
  assert.strictEqual(shown.length, 1);
  assert.match(shown[0].line, /Blocked: no git identity\..*Blocked: the remote refused\./);
  await until(async () => /^Held: 2 tasks in a row/.test((await R.call('GET', '/autopilot')).body.idle || ''), 'the idle line to name the hold');
  assert.strictEqual(await taskOf(third), undefined, 'nothing started while held');
  const dismiss = await R.call('POST', '/needs-you/dismiss', { id: shown[0].id, cause: shown[0].cause });
  assert.strictEqual(dismiss.status, 200, JSON.stringify(dismiss.body));
  await until(() => taskOf(third), 'the third ticket to start once the item is answered');
  assert.deepStrictEqual(await items(), []);
});
