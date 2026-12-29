// A session with no hook since its start, past the set time, is on Needs you and Update names it (relay/first-hook.ts).
import test from 'node:test';
import assert from 'node:assert';
import { noFirstHook, FIRST_HOOK_MS } from '../first-hook.ts';
import { listOf } from '../needs-you-plan.ts';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const startedAgo = (ms) => new Date(NOW - ms).toISOString();
const seat = (o?) => Object.assign({ terminal: 'aaaaaaaaaaaa', who: 'Ada', role: 'Dev', live: 'idle', cause: null, message: null, screen: null, task: null, stuckWhy: null }, o);

test('no hook since the start: not yet before the set time, stuck after it, cleared at the first hook', () => {
  const t: any = { startedAt: startedAgo(FIRST_HOOK_MS - 1), hooked: false };
  assert.strictEqual(noFirstHook(t, NOW), false);
  t.startedAt = startedAgo(FIRST_HOOK_MS);
  assert.strictEqual(noFirstHook(t, NOW), true);
  t.hooked = true;
  assert.strictEqual(noFirstHook(t, NOW), false, 'a session that has sent a hook is not shown');
  assert.strictEqual(noFirstHook({ startedAt: startedAgo(FIRST_HOOK_MS), hooked: false, exited: true }, NOW), false, 'an ended session is not stuck');
});

test('Needs you says a session is stuck before its first turn, with its terminal, and nothing once it has hooked', () => {
  const [item, ...rest] = listOf({ seats: [seat({ noFirstHook: true })] });
  assert.deepStrictEqual(rest, []);
  assert.strictEqual(item.kind, 'stuck');
  assert.strictEqual(item.terminal, 'aaaaaaaaaaaa');
  assert.match(item.line, /a session is stuck before its first turn/);
  assert.deepStrictEqual(listOf({ seats: [seat({ noFirstHook: false })] }), []);
});
