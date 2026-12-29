// spinning (1821): the plan says when a session repeats one call (relay/spin-plan.ts), the hook sends hashes and no text
// (relay/office-hook.ts), and the watch raises and clears the stuck kind for the Lead (relay/spin-watch.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import os from 'os';
import path from 'path';
import { noteCall, spinOf, keyOf, wordsOf } from '../spin-plan.ts';
import { summarize, hashOf } from '../office-hook.ts';

process.env.RELAY_STUCK_FILE = path.join(os.tmpdir(), 'spin-plan-' + process.pid + '.json');
const { plant } = require('./fake-module.ts');
plant('terminal.js', { onEnd() {}, everyone: () => [], all: () => [] });
plant('tasks.js', { events: new (require('events'))() });
plant('delivery.ts', { onStuck() {} });
const stuck = require('../stuck.ts');
const watch = require('../spin-watch.ts');

const post = (input, result, failed = false, extra = {}) => Object.assign({ hook_event_name: failed ? 'PostToolUseFailure' : 'PostToolUse', tool_name: 'Bash', input_hash: input, result_hash: result }, extra);
const run = (events) => events.reduce((calls, e) => noteCall(calls, e), []);

test('3 failures of the same call spin, 2 do not', () => {
  assert.strictEqual(spinOf(run([post('a', 'x', true), post('a', 'y', true), post('a', 'z', true)])).why, 'failed');
  assert.strictEqual(spinOf(run([post('a', 'x', true), post('a', 'y', true)])), null);
});

test('failures of the same tool with a different input do not spin', () => {
  assert.strictEqual(spinOf(run([post('a', 'x', true), post('b', 'x', true), post('a', 'x', true)])), null);
});

test('a call that worked in between clears the count', () => {
  assert.strictEqual(spinOf(run([post('a', 'x', true), post('a', 'x', true), post('a', 'x'), post('a', 'y', true)])), null);
  assert.strictEqual(spinOf(run([post('a', 'x', true), post('a', 'x', true), post('b', 'x'), post('a', 'x', true)])), null);
});

test('4 same results spin, 3 do not', () => {
  assert.strictEqual(spinOf(run([post('a', 'r'), post('a', 'r'), post('a', 'r'), post('a', 'r')])).why, 'same-result');
  assert.strictEqual(spinOf(run([post('a', 'r'), post('a', 'r'), post('a', 'r')])), null);
});

test('the same call with a changing result, or another input, does not spin', () => {
  assert.strictEqual(spinOf(run([post('a', 'r'), post('a', 'r'), post('a', 'q'), post('a', 'r')])), null);
  assert.strictEqual(spinOf(run([post('a', 'r'), post('a', 'r'), post('b', 'r'), post('a', 'r')])), null);
});

test('an event with no input hash, or a Pre event, is not a call', () => {
  assert.deepStrictEqual(noteCall([], { hook_event_name: 'PostToolUse', tool_name: 'Bash' }), []);
  assert.deepStrictEqual(noteCall([], { hook_event_name: 'PreToolUse', tool_name: 'Bash', input_hash: 'a' }), []);
  assert.strictEqual(keyOf({ agent_id: 'sub' }), 'sub');
  assert.strictEqual(keyOf({}), '');
});

test('the words name the tool and which rule fired', () => {
  assert.strictEqual(wordsOf({ why: 'failed', tool: 'Bash' }), 'it ran the same Bash call 3 times in a row and it failed each time.');
  assert.strictEqual(wordsOf({ why: 'same-result', tool: 'Read' }), 'it ran the same Read call 4 times in a row and got the same result each time.');
});

test('an empty list and an event with no tool name are not a spin or a call', () => {
  assert.strictEqual(spinOf([]), null);
  assert.deepStrictEqual(noteCall([], { hook_event_name: 'PostToolUse', input_hash: 'a' }), []);
  assert.strictEqual(spinOf(run([post('a', ''), post('a', ''), post('a', ''), post('a', '')])), null);
});

test('the hook sends hashes of the input and the result, and no text of them', () => {
  const secret = 'bun test --token hunter2-secret-value && cat /etc/passwd';
  const base = { session_id: 's1', tool_name: 'Bash', tool_input: { command: secret } };
  const pre = summarize({ ...base, hook_event_name: 'PreToolUse' });
  const ok = summarize({ ...base, hook_event_name: 'PostToolUse', tool_response: { stdout: 'RESULT-TEXT-xyz' } });
  const bad = summarize({ ...base, hook_event_name: 'PostToolUseFailure', error: 'ERROR-TEXT-xyz' });
  for (const e of [pre, ok, bad]) assert.match(e.input_hash, /^[0-9a-f]{12}$/);
  assert.match(ok.result_hash, /^[0-9a-f]{12}$/);
  assert.match(bad.result_hash, /^[0-9a-f]{12}$/);
  assert.strictEqual(pre.result_hash, undefined);
  assert.strictEqual(summarize({ ...base, hook_event_name: 'PostToolUse' }).result_hash, undefined);
  assert.strictEqual(pre.input_hash, ok.input_hash);
  assert.notStrictEqual(ok.result_hash, bad.result_hash);
  assert.strictEqual(hashOf('a'), hashOf('a'));
  assert.notStrictEqual(hashOf('a'), hashOf('b'));
  const text = JSON.stringify([pre, ok, bad]);
  for (const word of ['hunter2', 'passwd', 'RESULT-TEXT', 'ERROR-TEXT']) assert.ok(!text.includes(word), word + ' reached the event');
  assert.strictEqual(pre.tool_input.command, 'bun test');
});

test('the watch raises spinning once, and clears it on a different call and at the end of a turn', () => {
  const t = { id: 'dev1', who: 'Ada' };
  const spinning = () => stuck.list('c').filter((i) => i.kind === 'spinning');
  watch.note('c', t, post('a', 'x', true));
  watch.note('c', t, post('a', 'x', true));
  assert.strictEqual(spinning().length, 0);
  watch.note('c', t, post('a', 'x', true));
  assert.strictEqual(spinning().length, 1);
  assert.strictEqual(spinning()[0].owner, 'lead');
  watch.note('c', t, post('a', 'x', true));
  assert.strictEqual(spinning().length, 1);
  watch.note('c', t, post('b', 'x'));
  assert.strictEqual(spinning().length, 0);
  for (let i = 0; i < 3; i++) watch.note('c', t, post('a', 'x', true));
  assert.strictEqual(spinning().length, 1);
  watch.note('c', t, { hook_event_name: 'Stop' });
  assert.strictEqual(spinning().length, 0);
});

test('a subagent counts on its own, not mixed with the session', () => {
  const t = { id: 'dev2', who: 'Bo' };
  const spinning = () => stuck.list('c').filter((i) => i.id.includes('dev2'));
  watch.note('c', t, post('a', 'x', true));
  watch.note('c', t, post('a', 'x', true, { agent_id: 'sub' }));
  watch.note('c', t, post('a', 'x', true));
  assert.strictEqual(spinning().length, 0);
  watch.note('c', t, post('a', 'x', true, { agent_id: 'sub' }));
  watch.note('c', t, post('a', 'x', true, { agent_id: 'sub' }));
  assert.strictEqual(spinning().length, 1);
});
