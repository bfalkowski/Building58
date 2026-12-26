// Through a real relay: a session that sends no hook for the set time is on Needs you ("a session is stuck before its
// first turn", with its terminal) and Update names it as the one it waits on. Its first hook clears both, so the wait
// ends on that event. A session that hooked at once is on neither.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('a session with no hook since its start is on Needs you and named by Update, until its first hook', async (t) => {
  const R0 = await relay({});
  const home = R0.home;
  await R0.kill();
  const src = makeRepo(home, 'src'), origin = path.join(home, 'origin.git'), dir = path.join(home, 'relay-folder');
  fs.mkdirSync(path.join(src, 'relay'), { recursive: true });
  fs.writeFileSync(path.join(src, 'relay/x.js'), '1\n'); sh(src, 'add', '.'); sh(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'relay file');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  const repo = makeRepo(home);
  const R = await relay({ RELAY_UPDATE_DIR: dir, RELAY_FIRST_HOOK_MS: '1500', RELAY_UPDATE_WAIT_MS: '600000', RELAY_UPDATE_FORCED_MS: '600000' }, home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const say = (s, event) => R.hook({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) });
  const stuckItems = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'stuck');
  const waitingOn = async () => ((await R.call('GET', '/update')).body.update || {}).waitingOn || [];

  const quiet = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const hooked = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await say(hooked, 'UserPromptSubmit'); await say(hooked, 'Stop');

  const item = await until(async () => (await stuckItems()).find((i) => i.terminal === quiet.id), 'the stuck item');
  assert.match(item.line, /a session is stuck before its first turn/);
  assert.ok(!(await stuckItems()).some((i) => i.terminal === hooked.id), 'a session that has hooked is not shown');

  fs.appendFileSync(path.join(src, 'relay/x.js'), '2\n'); sh(src, 'add', '.'); sh(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'two'); sh(src, 'push', '-q', 'origin', 'main');
  assert.strictEqual((await R.call('POST', '/update', {})).status, 202);

  const wait = await until(async () => (await waitingOn()).find((w) => w.terminal === quiet.id), 'Update to name it');
  assert.match(wait.why, /stuck before its first turn/);
  assert.ok(!(await waitingOn()).some((w) => w.terminal === hooked.id));

  await say(quiet, 'UserPromptSubmit');
  await until(async () => (await stuckItems()).every((i) => i.terminal !== quiet.id), 'the item to clear');
});
