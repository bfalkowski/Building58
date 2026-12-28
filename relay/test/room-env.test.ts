// A session in a room runs the tests with the room's settings in its shell, and CI does not. Once, 3
// reviewer tests in relay/test/restart.test.ts failed in an office shell and passed in CI (T-222): the real
// hook took the shell's OFFICE_HOOK_URL and OFFICE_TICKET_TOKEN and sent its events to the real room, not
// the test relay. So the test helpers start each relay, the runner each file, and a test the real hook,
// without RELAY_*, OFFICE_*, CLAUDE_CODE_* and CLAUDE_CONFIG_DIR, ROOM_SESSION_* and ROOM_SHARED_DIR, and NODE_OPTIONS and BUN_OPTIONS, from the shell (a session user's shared folder sent a test relay's slot gate stub outside its own home, T-355).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import { relay, until } from './helpers.ts';

const ROOM = { RELAY_ROLLBACK: '1', RELAY_WORLD: 'office', ROOM_SESSION_USER: 'nobody', ROOM_SHARED_DIR: '/nonexistent/shared', NODE_OPTIONS: '--max-old-space-size=1234', OFFICE_ROOM_TEST: 'from the room', CLAUDE_CODE_ROOM_TEST: 'from the room' };
const named = (text) => Object.entries(ROOM).filter(([k, v]) => new RegExp('^' + k + '=' + v + '$', 'm').test(text)).map(([k]) => k);

function inRoom(t) {
  const was: Record<string, string> = {};
  for (const [k, v] of Object.entries(ROOM)) { was[k] = process.env[k]; process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

test('a test relay ignores RELAY_ROLLBACK, RELAY_WORLD and the other room variables of the shell that runs it, but not those the test sets', async (t) => {
  inRoom(t);
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-room-env-')));
  const seen = path.join(tmp, 'env.txt'), cmd = path.join(tmp, 'claude');
  fs.writeFileSync(cmd, '#!/bin/sh\nif [ "$1" != "--version" ]; then env > "' + seen + '.tmp" && mv "' + seen + '.tmp" "' + seen + '"; fi\nexec "' + path.join(import.meta.dirname, 'fake-claude.sh') + '" "$@"\n', { mode: 0o755 });
  const R = await relay({ CLAUDE_CMD: cmd, OFFICE_ROOM_SET: 'by the test' });
  t.after(async () => { await R.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });
  await R.start({ cwd: tmp });
  const env = await until(() => fs.existsSync(seen) && fs.readFileSync(seen, 'utf8'), 'the session to write down its environment');
  assert.deepStrictEqual(named(env), [], 'the relay passed the shell\'s room variables on to its session');
  assert.match(env, /^RELAY_ROLLBACK=0$/m, 'the helper\'s own RELAY_ROLLBACK=0 still holds');
  assert.match(env, /^OFFICE_ROOM_SET=by the test$/m, 'a room variable the test sets itself still reaches the relay');
});

test('the test runner gives each file none of the room variables of the shell that runs it', (t) => {
  inRoom(t);
  const env: Record<string, any> = { ...process.env, TEST_SLOTS: '0' };
  delete env.NODE_TEST_CONTEXT;  // or node --test inside this test skips the file
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'run.js'), path.join(import.meta.dirname, 'room-env.fixture.ts')], { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /room variables: \[\]/);
});

test('a test relay reads no plugins from the CLAUDE_CONFIG_DIR of the shell, but reads the one the test sets', async (t) => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-config-env-')));
  const seen = path.join(tmp, 'env.txt'), cmd = path.join(tmp, 'claude'), plugins = path.join(tmp, 'plugins');
  fs.mkdirSync(plugins);
  fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'mattpocock-skills@x': [{ scope: 'user', installPath: plugins, version: '1' }] } }));
  fs.writeFileSync(cmd, '#!/bin/sh\nif [ "$1" != "--version" ]; then env > "' + seen + '.tmp" && mv "' + seen + '.tmp" "' + seen + '"; fi\nexec "' + path.join(import.meta.dirname, 'fake-claude.sh') + '" "$@"\n', { mode: 0o755 });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = tmp;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(tmp, { recursive: true, force: true }); });
  const read = async (extra) => {
    fs.rmSync(seen, { force: true });
    const R = await relay({ CLAUDE_CMD: cmd, ...extra });
    try { await R.start({ cwd: tmp }); return await until(() => fs.existsSync(seen) && fs.readFileSync(seen, 'utf8'), 'the session to write down its environment'); } finally { await R.stop(); }
  };
  assert.doesNotMatch(await read({}), /^CLAUDE_CONFIG_DIR=/m, 'the relay passed the shell\'s CLAUDE_CONFIG_DIR on');
  assert.match(await read({ CLAUDE_CONFIG_DIR: plugins }), new RegExp('^CLAUDE_CONFIG_DIR=' + plugins + '$', 'm'));
});
