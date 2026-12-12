// A busy session sends a hook for every tool it uses. Each save of sessions.json is two fsyncs on the relay's event
// loop, so on a slow disk a burst of hooks held every route for seconds (T-647). Timestamps that move on every
// hook go to disk in a later, single write, and stopping the relay writes it. A new session still goes at once.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until } = require('./helpers.ts');

const writes = (log) => fs.readFileSync(log, 'utf8').split('\n').filter((n) => n === 'sessions.json').length;

test('a burst of hooks from busy sessions costs few writes of sessions.json, and a new session is saved at once', async (t) => {
  const log = path.join(require('os').tmpdir(), 'save-log-' + process.pid + '-' + Date.now());
  fs.writeFileSync(log, '');
  const R = await relay({ SAVE_LOG: log, RELAY_SESSIONS_SAVE_MS: '600000', NODE_OPTIONS: '--require ' + path.join(import.meta.dirname, 'count-saves.js') });
  t.after(() => R.remove());
  const repo = makeRepo(R.home);
  const first = (await R.start({ cwd: repo })), before = writes(log);
  await until(() => writes(log) > 0, 'the first session on disk');
  const saved = () => JSON.parse(fs.readFileSync(path.join(R.home, '.office-world', 'sessions.json'), 'utf8'));
  assert.ok(JSON.stringify(saved()).includes(first.sessionId), 'a new session is on disk at once');
  const hook = (name) => R.hook({ hook_event_name: name, tool_name: 'Bash', session_id: first.sessionId.slice(0, 12) });
  await hook('PreToolUse'); await hook('PostToolUse');
  await until(() => !JSON.stringify(saved()).includes('"hooked": false'), 'the first hook on disk');
  const quiet = writes(log);
  for (let i = 0; i < 30; i++) {
    await R.hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: first.sessionId.slice(0, 12) });
    await R.hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', session_id: first.sessionId.slice(0, 12) });
  }
  assert.ok(writes(log) - quiet === 0, 'sessions.json was written ' + (writes(log) - quiet) + ' times for 60 hooks (before: ' + before + ')');
  await R.hook({ hook_event_name: 'Stop', session_id: first.sessionId.slice(0, 12) });
  assert.strictEqual(writes(log) - quiet, 0, 'the Stop hook waits for the timer too');
  assert.strictEqual(Object.values(saved())[0][0].state, 'working', 'the file still holds the older state');
  await R.kill();
  assert.strictEqual(Object.values(saved())[0][0].state, 'idle', 'stopping the relay writes the last state');
});
