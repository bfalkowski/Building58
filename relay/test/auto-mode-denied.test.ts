// Auto mode refused a room session's tool call (1261). On 2026-12-06 a reviewer's node relay/ticket.ts verdict merge
// was denied twice, it stopped as told, and the review never posted. Sessions now carry an allow rule for the room's
// own tool, the PermissionDenied hook event puts a refusal on Needs you with the session and the command, and
// Autopilot stops waiting on a reviewer that is idle with no review.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import path from 'path';
const { relay, makeRepo, until } = require('./helpers.ts');
const { summarize, hookSettings } = require('../office-hook.ts');
const { listOf, KINDS } = require('../needs-you-plan.ts');
const { reviewerIdle } = require('../autopilot-plan.ts');

const denial = (command) => ({ hook_event_name: 'PermissionDenied', session_id: 'abcdef123456789', cwd: '/x/y', tool_name: 'Bash', tool_input: { command }, tool_use_id: 'tu1', reason: 'Auto mode denied the call: it looked destructive.' });

test('the hook sends the tool, the first line of the command and the reason of a refusal', () => {
  const out = summarize(denial('node relay/ticket.ts verdict merge\nsecond line'));
  assert.deepStrictEqual(out.denied, { tool: 'Bash', command: 'node relay/ticket.ts verdict merge', reason: 'Auto mode denied the call: it looked destructive.' });
  assert.strictEqual(summarize({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {} }).denied, undefined);
  assert.strictEqual(summarize({ hook_event_name: 'PermissionDenied', session_id: 's', tool_name: 'Read', tool_input: { file_path: '/a' }, reason: 'no' }).denied.command, '');
  assert.ok(hookSettings().PermissionDenied, 'the settings install the hook for it');
  assert.strictEqual(hookSettings().PermissionDenied[0].hooks[0].async, true);
});

test('a refusal is its own Needs you kind: the session, the command and the reason', () => {
  const seat = { terminal: 'aaaaaaaaaaaa', who: 'Ada', role: 'reviewer', live: 'idle', cause: null, message: null, screen: null, task: null, stuckWhy: null, denied: { tool: 'Bash', command: 'node relay/ticket.ts verdict merge', reason: 'too risky' } };
  const [item] = listOf({ seats: [seat] });
  assert.strictEqual(item.kind, 'denied');
  assert.match(item.line, /^Auto mode refused Ada: node relay\/ticket\.ts verdict merge \(too risky\)\. /);
  assert.deepStrictEqual(item.link, { terminal: 'aaaaaaaaaaaa' });
  assert.ok(KINDS.indexOf('denied') > KINDS.indexOf('question') && KINDS.indexOf('denied') < KINDS.indexOf('desks'));
  assert.deepStrictEqual(listOf({ seats: [{ ...seat, denied: null }] }), []);
  assert.strictEqual(listOf({ seats: [{ ...seat, live: 'gone' }] }).length, 0, 'an ended session gives none');
});

test('reviewerIdle: idle past the stall time with no review posted, and nothing else', () => {
  const at = { state: 'idle', since: 1000, posted: false };
  assert.strictEqual(reviewerIdle(at, 5000, 3000), true);
  assert.strictEqual(reviewerIdle(at, 3999, 3000), false, 'not yet');
  assert.strictEqual(reviewerIdle({ ...at, posted: true }, 9e9, 3000), false, 'it posted');
  for (const state of ['working', 'quiet', 'job', 'waiting', 'stuck']) assert.strictEqual(reviewerIdle({ ...at, state }, 9e9, 3000), false, state);
  assert.strictEqual(reviewerIdle({ ...at, since: 0 }, 9e9, 3000), false, 'a session that never spoke is held by its brief check, not this one');
});

test('through a real relay: a refusal shows on Needs you with the command, a new prompt clears it, and --settings carries the allow rule', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const hook = async (event) => { await R.hook({ session_id: s.sessionId.slice(0, 12), ...event }); };
  const needs = async () => (await R.call('GET', '/needs-you')).body.items;
  const screen = await until(async () => { const o = await R.screen(s.id); return o.includes('--settings') && o; }, 'the session command line');
  const relayDir = path.resolve(import.meta.dirname, '..');
  assert.ok(screen.includes('Bash(node relay/ticket.ts:*)'), 'the relative rule');
  assert.ok(screen.replace(/\s+/g, '').includes(('Bash(node ' + path.join(relayDir, 'ticket.ts') + ':*)').replace(/\s+/g, '')), 'the rule with this relay\'s own path');

  await hook({ hook_event_name: 'UserPromptSubmit', title: '' });
  await hook({ hook_event_name: 'Stop' });
  await hook({ hook_event_name: 'PermissionDenied', denied: { tool: 'Bash', command: 'node relay/ticket.ts verdict merge', reason: 'looked destructive' } });
  const [item] = await until(async () => { const found = await needs(); return found.length === 1 && found; }, 'the refusal on Needs you');
  assert.strictEqual(item.kind, 'denied');
  assert.strictEqual(item.terminal, s.id);
  assert.match(item.line, /node relay\/ticket\.ts verdict merge \(looked destructive\)/);
  await hook({ hook_event_name: 'UserPromptSubmit' });
  await until(async () => (await needs()).length === 0, 'the refusal to clear once the session took a new turn');
});
