// The session user (relay/session-user.ts) and the relay's git (docker/git-as-session.sh): with
// ROOM_SESSION_USER, a session starts through setpriv as that user, with no capabilities and no_new_privs,
// and the relay's git in the sessions' places runs the same way. Without it, nothing changes. The git check
// uses a stand-in setpriv and git that print what they were asked, so it runs on any computer.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as sessionUser from '../session-user.ts';
import * as sessionEnv from '../session-env.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');

test('with no session user, a session runs its command as it is, with its own environment', () => {
  const env = { HOME: '/home/node', OFFICE_TICKET_TOKEN: 't' };
  const r = sessionUser.launch(['python3', 'bridge.py', 'claude'], env, {});
  assert.deepStrictEqual(r.cmd, ['python3', 'bridge.py', 'claude']);
  assert.strictEqual(r.env, env);
  assert.strictEqual(sessionUser.own('/nowhere', {}), false);
  assert.strictEqual(sessionUser.shared({ ROOM_SHARED_DIR: '/s' }), null, 'no shared folder without a session user');
});

test('with a session user, a session starts through setpriv as that user, with no capabilities, and its home', () => {
  const base = { ROOM_SESSION_USER: 'session', ROOM_SESSION_HOME: '/home/session' };
  const r = sessionUser.launch(['python3', 'bridge.py', 'claude'], { HOME: '/home/node', OFFICE_TICKET_TOKEN: 't' }, base);
  assert.deepStrictEqual(r.cmd, ['setpriv', '--reuid=session', '--regid=session', '--init-groups', '--inh-caps=-all', '--ambient-caps=-all', '--no-new-privs', '--', 'python3', 'bridge.py', 'claude']);
  assert.deepStrictEqual(r.env, { HOME: '/home/session', OFFICE_TICKET_TOKEN: 't', USER: 'session', LOGNAME: 'session' });
});

test('code from before the session user is behind, and starts bare: no capabilities, no session user\'s variables', () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'session-user-old-'));
  const env = { ROOM_SESSION_USER: 'session', ROOM_SESSION_UID: '1001', ROOM_SESSION_GID: '1001', ROOM_SESSION_HOME: '/home/session', ROOM_SHARED_DIR: '/s', HOME: '/home/node' };
  assert.strictEqual(sessionUser.behind(old, env), true, 'a folder with no session-user.ts');
  assert.strictEqual(sessionUser.behind(path.join(ROOT, 'relay'), env), false, 'this code knows the session user');
  assert.strictEqual(sessionUser.behind(old, {}), false, 'with no session user nothing is behind');
  const r = sessionUser.bare(['bun', 'server.ts'], env);
  assert.deepStrictEqual(r.cmd, ['setpriv', '--inh-caps=-all', '--ambient-caps=-all', '--', 'bun', 'server.ts']);
  assert.deepStrictEqual(r.env, { HOME: '/home/node' });
  assert.strictEqual(env.ROOM_SESSION_USER, 'session', 'the caller\'s environment is left as it is');
});

test('with a session user, the slot gate stub goes in the shared folder, readable by everyone', () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'session-user-shared-'));
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'session-user-state-'));
  const set = sessionEnv.slotGate({ ROOM_SESSION_USER: 'session', ROOM_SHARED_DIR: shared }, state);
  const stub = path.join(shared, 'slot-gate.mjs');
  assert.ok(set.NODE_OPTIONS.includes(JSON.stringify(stub)), set.NODE_OPTIONS);
  assert.strictEqual(fs.statSync(stub).mode & 0o777, 0o644);
  assert.ok(!fs.existsSync(path.join(state, 'slot-gate.mjs')));
  assert.ok(sessionEnv.slotGate({}, state).NODE_OPTIONS.includes(path.join(state, 'slot-gate.mjs')), 'without one it stays in the state folder');
});

function fakes() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-as-session-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'setpriv'), '#!/bin/sh\necho "AS-SESSION $*"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'git'), '#!/bin/sh\necho "PLAIN $*"\n', { mode: 0o755 });
  const area = path.join(dir, 'repos');
  fs.mkdirSync(path.join(area, 'r'), { recursive: true });
  const other = path.join(dir, 'elsewhere');
  fs.mkdirSync(other);
  return { dir, bin, area: fs.realpathSync(area), other: fs.realpathSync(other) };
}
const me = () => execFileSync('id', ['-un'], { encoding: 'utf8' }).trim();
const run = (f, cwd, args, user, owner?) => execFileSync('sh', [path.join(ROOT, 'docker', 'git-as-session.sh'), ...args], {
  cwd, encoding: 'utf8',
  env: { PATH: f.bin + ':/usr/bin:/bin', GIT_REAL: path.join(f.dir, 'git'), ROOM_SESSION_USER: user, ROOM_SESSION_UID: String(owner === undefined ? process.getuid() : owner), ROOM_SESSION_AREAS: f.area + ':/nowhere' }
}).trim();

test('the relay\'s git runs as the session user in the session user\'s places, and as itself anywhere else', () => {
  const f = fakes();
  const user = process.getuid() === 0 ? 'nobody' : 'root';
  const as = 'AS-SESSION --reuid=' + user + ' --regid=' + user + ' --init-groups --inh-caps=-all --ambient-caps=-all --no-new-privs -- ' + path.join(f.dir, 'git');
  const r = path.join(f.area, 'r');
  assert.strictEqual(run(f, r, ['status'], user), as + ' status', 'in a place by its folder');
  assert.strictEqual(run(f, f.other, ['-C', r, 'fetch'], user), as + ' -C ' + r + ' fetch', 'by -C');
  assert.strictEqual(run(f, f.other, ['-c', 'x=y', '-C', r, 'fetch'], user), as + ' -c x=y -C ' + r + ' fetch', 'by -C after -c');
  assert.strictEqual(run(f, f.other, ['--git-dir=' + path.join(r, '.git'), 'log'], user), as + ' --git-dir=' + path.join(r, '.git') + ' log', 'by --git-dir');
  assert.strictEqual(run(f, f.other, ['clone', '--quiet', 'https://x/y.git', path.join(f.area, 'new', 'y')], user), as + ' clone --quiet https://x/y.git ' + path.join(f.area, 'new', 'y'), 'a clone into a place, by its nearest parent');
  assert.strictEqual(run(f, f.other, ['init', '-q', path.join(f.area, 'fresh')], user), as + ' init -q ' + path.join(f.area, 'fresh'), 'an init in a place');
  assert.strictEqual(run(f, f.other, ['worktree', 'add', path.join(f.area, 'wt'), 'HEAD'], user), 'PLAIN worktree add ' + path.join(f.area, 'wt') + ' HEAD', 'a checkout of a repo outside the places is the repo owner\'s');
  assert.strictEqual(run(f, r, ['status'], user, process.getuid() + 1), 'PLAIN status', 'a place that belongs to someone else, such as a checkout of the relay\'s folder, gets plain git');
  assert.strictEqual(run(f, f.other, ['-C', f.other, 'status'], user), 'PLAIN -C ' + f.other + ' status', 'elsewhere it is plain git');
  assert.strictEqual(run(f, f.other, ['-C', f.area + '-not', 'status'], user), 'PLAIN -C ' + f.area + '-not status', 'a folder that only starts with a place\'s name is not in it');
  assert.strictEqual(run(f, r, ['status'], ''), 'PLAIN status', 'with no session user it is plain git');
  assert.strictEqual(run(f, r, ['status'], me()), 'PLAIN status', 'the session user itself runs plain git');
});
