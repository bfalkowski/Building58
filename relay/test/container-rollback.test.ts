// Rollback in a container room (compose.yaml, relay/rollback.ts). The room service sets RELAY_ROLLBACK and
// RELAY_ROLLBACK_SECONDS from .env with defaults of 1 and 60, so a container room goes back to the last good
// commit by default and RELAY_ROLLBACK=0 in .env turns it off. Its state volume is the state folder, so
// good-commit.json lands there. The relay here is a copy of this one, started with the room service's own
// environment from compose.yaml, as the Mac test does (relay/test/rollback.test.ts). A real container is not run.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, sleep, until, removeDir, ROOT } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitAll = (cwd, message) => { sh(cwd, 'add', '-A'); sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message); return sh(cwd, 'rev-parse', 'HEAD'); };
const waitFor = (fn, what) => until(async () => { try { return await fn(); } catch (e) { return null; } }, what, 300);  // a relay is between two starts
const talk = (R, sid) => R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sid.slice(0, 12) });
const idle = (R, sid) => R.hook({ hook_event_name: 'Stop', session_id: sid.slice(0, 12) });

const compose = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
const room = compose.split(/^ {2}room:\n/m)[1].split(/^ {2}\S/m)[0];

// The room service's RELAY_* settings, with ${NAME:-default} read as .env would fill it in.
function roomEnv(dotenv: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  const block = room.split(/^ {4}environment:\n/m)[1].split(/^ {4}\S/m)[0];
  for (const m of block.matchAll(/^ {6}(RELAY_[A-Z_]+): "?([^"\n#]*)"?\s*$/gm)) {
    out[m[1]] = m[2].replace(/\$\{(\w+):-([^}]*)\}/g, (_, name, def) => (dotenv[name] !== undefined && dotenv[name] !== '' ? dotenv[name] : def));
  }
  return out;
}

test('compose.yaml turns rollback on by default, keeps the state in the volume, and .env can turn it off', () => {
  assert.strictEqual(roomEnv().RELAY_ROLLBACK, '1');
  assert.strictEqual(roomEnv().RELAY_ROLLBACK_SECONDS, '60');
  assert.strictEqual(roomEnv().RELAY_IN_CONTAINER, '1');
  assert.strictEqual(roomEnv({ RELAY_ROLLBACK: '0' }).RELAY_ROLLBACK, '0');
  assert.strictEqual(roomEnv({ RELAY_ROLLBACK_SECONDS: '90' }).RELAY_ROLLBACK_SECONDS, '90');
  assert.match(room, /^ {6}- state:\/home\/node\/\.office-world$/m, 'the state folder is the state volume');
  assert.match(room, /^ {6}- building58:\/home\/node\/building58$/m, 'the relay\'s folder is the Building58 volume');
  assert.doesNotMatch(room, /RELAY_STATE_DIR|RELAY_GOOD_FILE/, 'good-commit.json is in the default state folder');
});

test('.env.example names both settings and how to turn rollback off', () => {
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(example, /^# RELAY_ROLLBACK=1$/m);
  assert.match(example, /^# RELAY_ROLLBACK_SECONDS=60$/m);
  assert.match(example, /RELAY_ROLLBACK=0 turns it off/);
});

const copyRelay = (dir) => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'relay', 'office', 'shared', 'package.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  }
};

test('a container room goes back to its last good commit, keeps its sessions, records the incident, and refuses the next Update', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const src = path.join(home, 'src'), origin = path.join(home, 'origin.git'), dir = path.join(home, 'relay-folder');
  sh(home, 'init', '-q', '-b', 'main', src);
  copyRelay(src);
  const good = commitAll(src, 'the relay');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  const stateFile = (name) => path.join(home, '.office-world', name);
  const recorded = () => { try { return JSON.parse(fs.readFileSync(stateFile('good-commit.json'), 'utf8')); } catch (e) { return {}; } };

  const R = await relay({ ...roomEnv(), RELAY_ROLLBACK_SECONDS: '15', RELAY_RESUME: '1' }, home, { root: dir });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  await waitFor(() => recorded().commit === good, 'the first commit to pass its check, recorded in the state folder');
  assert.strictEqual(recorded().dir, dir);
  const s = (await R.call('POST', '/terminals', { cwd: dir })).body;
  await talk(R, s.sessionId); await idle(R, s.sessionId); await sleep(200);

  fs.appendFileSync(path.join(src, 'relay/floor.ts'), 'throw new Error(\'a broken relay\');\n');
  const broken = commitAll(src, 'a broken relay'); sh(src, 'push', '-q', 'origin', 'main');
  const r = await R.call('POST', '/update', {});
  assert.strictEqual(r.status, 202, r.body.message);
  const u = await waitFor(async () => { const g = (await R.call('GET', '/update')).body; return g.rollback && g; }, 'the relay to come back on the good commit');
  assert.strictEqual(u.rollback.failed, broken);
  assert.strictEqual(u.rollback.running, good);
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), good);
  const back = await waitFor(async () => { const l = (await R.call('GET', '/terminals')).body.terminals; return l.length === 1 && l[0]; }, 'the session');
  assert.strictEqual(back.sessionId, s.sessionId, 'the session came back');
  await waitFor(() => {
    const all = JSON.parse(fs.readFileSync(stateFile('incidents.json'), 'utf8'));
    return Object.values(all).flat().some((i: any) => i.kind === 'rollback' && i.commit === broken);
  }, 'an incident of kind rollback');
  const again = await R.call('POST', '/update', {});
  assert.strictEqual(again.status, 202, 'a commit that failed once is tried again');
  await waitFor(() => (JSON.parse(fs.readFileSync(stateFile('good-commit.json'), 'utf8')).rollbacks || []).filter((r) => r.failed === broken).length >= 2, 'the second rollback');
  await waitFor(async () => (await R.call('GET', '/update')).body.update === null, 'the update to end');
  const third = await R.call('POST', '/update', {});
  assert.strictEqual(third.status, 409);
  assert.strictEqual(third.body.error, 'pull_failed');
  assert.match(third.body.message, /failed its check 2 times/);
});

for (const { value, ran } of [{ value: '1', ran: true }, { value: '0', ran: false }]) {
  test('with RELAY_ROLLBACK=' + value + ' in .env, the supervisor ' + (ran ? 'runs' : 'runs no') + ' rollback check', async (t) => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-rollback-env-')));
    const bin = path.join(tmp, 'bin'), log = path.join(tmp, 'git.log');
    fs.mkdirSync(bin);
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\n[ -n "$RELAY_WORKER" ] || echo "$@" >> "$GIT_LOG"\nexec "' + realGit + '" "$@"\n', { mode: 0o755 });
    const R = await relay({ ...roomEnv({ RELAY_ROLLBACK: value }), PATH: bin + ':' + process.env.PATH, GIT_LOG: log });
    t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(tmp); } });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    assert.strictEqual(calls !== '', ran, 'git calls: ' + calls);
  });
}
