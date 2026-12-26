// A Stop hook lost in a restart must not leave a session "working" (ticket 1968).
// The relay takes a session back from the session host with the state it saved. If the session ended its turn
// while the relay was away, no Stop reached it, so the take-back checks the transcript's last turn and the screen
// (relay/turn-ended.ts) before it keeps working. An idle_prompt Notification also ends a working state.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';
import { fileOf } from '../seat-steps.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd, file, text, message) => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message);
};
const RESUME = { RELAY_RESUME: '1', RELAY_WIP_LIMIT: '5', RELAY_UPDATE_WAIT_MS: '3000', RELAY_UPDATE_FORCED_MS: '600000' };
const line = (o) => JSON.stringify(o) + '\n';
const PROMPT = line({ type: 'user', message: { role: 'user', content: 'build it' } });
const ENDED = line({ type: 'system', subtype: 'turn_duration', durationMs: 5 });

async function restartedWith(t, transcript) {
  const R0 = await relay(RESUME);
  const home = R0.home;
  await R0.kill();
  const origin = path.join(home, 'origin.git'), src = makeRepo(home, 'src'), dir = path.join(home, 'relay-folder');
  commit(src, 'relay/x.js', '1\n', 'relay file');
  sh(home, 'clone', '-q', '--bare', src, origin);
  sh(home, 'clone', '-q', origin, dir);
  sh(src, 'remote', 'add', 'origin', origin);
  const R = await relay(Object.assign({ RELAY_UPDATE_DIR: dir }, RESUME), home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const s = await R.start({ cwd: dir });
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: s.sessionId.slice(0, 12) });
  await until(async () => (await terminals()).find((y) => y.id === s.id && y.state === 'working'), 'the session working');
  const file = fileOf(dir, s.sessionId, path.join(home, '.claude'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, transcript);
  commit(src, 'relay/x.js', '2\n', 'relay change'); sh(src, 'push', '-q', 'origin', 'main');
  const run = (await R.call('GET', '/update')).body.run;
  assert.strictEqual((await R.call('POST', '/update', {})).body.restart, true);
  const after = await until(async () => {
    try {
      const u = (await R.call('GET', '/update')).body;
      if (u.update || u.run === run) return null;
      return (await terminals()).find((x) => x.id === s.id) || null;
    } catch (e) { return null; }
  }, 'the relay to restart with the session');
  assert.match(R.output(), /Took back .* still running/);
  return { R, s, after };
}

test('a take-back checks the transcript before it keeps a saved working state', async (t) => {
  await t.test('its turn ended while the relay was away: it is idle', async (t2) => {
    const { after } = await restartedWith(t2, PROMPT + ENDED);
    assert.strictEqual(after.state, 'idle');
  });
  await t.test('its turn is still going: it stays working', async (t2) => {
    const { after } = await restartedWith(t2, PROMPT);
    assert.strictEqual(after.state, 'working');
  });
});

test('an idle_prompt Notification makes a working session idle, and nothing else does', async (t) => {
  const R = await relay({});
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const state = async (s) => (await R.call('GET', '/terminals')).body.terminals.find((y) => y.id === s.id).state;
  const s = await R.start({ cwd: R.home });
  const sid = s.sessionId.slice(0, 12);
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sid });
  await until(async () => (await state(s)) === 'working' || null, 'working');
  await R.hook({ hook_event_name: 'Notification', session_id: sid, notification_type: 'auth_success', message: 'Signed in' });
  await R.hook({ hook_event_name: 'Notification', session_id: sid, notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
  await until(async () => (await state(s)) === 'idle' || null, 'the idle_prompt to make it idle');
  await R.hook({ hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Bash' });
  await until(async () => (await state(s)) === 'working' || null, 'working again');
  await R.hook({ hook_event_name: 'Notification', session_id: sid, notification_type: 'permission_prompt', message: 'Claude needs your permission' });
  await until(async () => (await state(s)) === 'waiting' || null, 'a permission prompt still waits');
  await R.hook({ hook_event_name: 'Notification', session_id: sid, notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
  assert.strictEqual(await state(s), 'waiting', 'an idle_prompt does not clear a question');
});
