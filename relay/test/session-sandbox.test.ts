// Claude Code's sandbox on a session's shell commands (relay/session-sandbox.ts). The first tests check the
// settings block made for a session: what it lets in and what it refuses, side by side. The last test runs real
// bubblewrap with exactly those lists (a write outside the checkout and a read of the state folder are
// refused, the same actions inside the checkout work) and is skipped where bubblewrap cannot run, as in a
// container with no bwrap or a seccomp profile that refuses a user namespace. It must pass on the real server
// before the setting is turned on. The last test starts a relay with a stand-in bwrap and checks the block reaches the session's --settings only with the setting on.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as sandbox from '../session-sandbox.ts';

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'ignore' });

function room() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sbx-')));
  const state = path.join(base, 'state'), repos = path.join(base, 'repos'), main = path.join(repos, 'app');
  const mine = path.join(state, 'worktrees', 'app', 'mine'), other = path.join(state, 'worktrees', 'app', 'other');
  fs.mkdirSync(main, { recursive: true });
  git(main, 'init', '-q', '-b', 'main'); git(main, 'commit', '-q', '--allow-empty', '-m', 'one');
  git(main, 'worktree', 'add', '-q', '-b', 'mine', mine); git(main, 'worktree', 'add', '-q', '-b', 'other', other);
  fs.writeFileSync(path.join(state, 'tokens.json'), 'secret'); fs.writeFileSync(path.join(other, 'x.txt'), 'theirs');
  return { base, state, repos, main, mine, other };
}
const block = (r, extra = {}) => sandbox.forSession({ cwd: r.mine, stateDir: r.state, relayDir: '/relay', hosts: ['github.com'], ...extra });

test('a session may write only its checkout and the git folder it shares, and read the state folder and other checkouts not at all', () => {
  const r = room(), s: any = block(r);
  assert.equal(s.enabled, true);
  assert.equal(s.allowUnsandboxedCommands, false);
  assert.deepEqual(s.filesystem.allowWrite, [r.mine, path.join(r.main, '.git')]);
  assert.ok(s.filesystem.denyRead.includes(r.state), 'the state folder is closed');
  assert.ok(s.filesystem.denyRead.includes(r.repos), 'the folder with the main checkout is closed');
  assert.ok(!s.filesystem.denyRead.includes(r.mine), 'the checkout is not closed');
  assert.deepEqual(s.filesystem.allowRead, [r.mine, path.join(r.main, '.git')]);
  assert.ok(!s.filesystem.allowWrite.includes(r.other) && !s.filesystem.allowWrite.includes(r.state));
  fs.rmSync(r.base, { recursive: true, force: true });
});

test('a checkout with no git folder still gets the fence, and the network is the egress list and nothing more', () => {
  const r = room(), s: any = block(r, { gitDir: null });
  assert.deepEqual(s.filesystem.allowWrite, [r.mine]);
  assert.deepEqual(s.network.allowedDomains, ['github.com']);
  const real: any = sandbox.forSession({ cwd: r.mine, stateDir: r.state, relayDir: '/relay' });
  assert.ok(real.network.allowedDomains.includes('api.github.com') && !real.network.allowedDomains.includes('evil.example'));
  fs.rmSync(r.base, { recursive: true, force: true });
});

test('only the room\'s ticket tool, by its full path, runs outside the sandbox', () => {
  const s: any = block(room());
  assert.deepEqual(s.excludedCommands, ['bun /relay/ticket.ts', 'node /relay/ticket.ts']);
  assert.ok(!s.excludedCommands.some((c) => /\brelay\/ticket\.ts/.test(c.replace('/relay/ticket.ts', ''))), 'no relative path: a checkout can rewrite it');
});

test('apply adds the block only with the setting on and bubblewrap working, and says why not', () => {
  const r = room(), o = { cwd: r.mine, stateDir: r.state, relayDir: '/relay', gitDir: null, hosts: [] };
  sandbox.forgetProbe();
  const off: any = {}; assert.deepEqual(sandbox.apply(off, () => false, o, () => { throw new Error('must not probe while off'); }), { on: false, why: null }); assert.equal(off.sandbox, undefined);
  const missing: any = {}; const noBwrap = Object.assign(new Error('x'), { code: 'ENOENT' });
  const a = sandbox.apply(missing, () => true, o, () => { throw noBwrap; });
  assert.equal(a.on, false); assert.match(a.why, /not installed/); assert.equal(missing.sandbox, undefined);
  sandbox.forgetProbe();
  const refused: any = {}; assert.match(sandbox.apply(refused, () => true, o, () => { throw new Error('Operation not permitted'); }).why, /user namespace/);
  sandbox.forgetProbe();
  const ok: any = {}; assert.deepEqual(sandbox.apply(ok, () => true, o, () => Buffer.from('')), { on: true, why: null }); assert.equal(ok.sandbox.enabled, true);
  sandbox.forgetProbe();
  fs.rmSync(r.base, { recursive: true, force: true });
});

function bwrapRuns() { sandbox.forgetProbe(); const p = sandbox.probe(); sandbox.forgetProbe(); return p.ok; }

test('real bubblewrap with the session\'s lists: outside the checkout and the state folder refused, inside works', { skip: !bwrapRuns() && 'bubblewrap cannot run here' }, () => {
  const r = room(), s: any = block(r);
  const args = ['--unshare-user', '--unshare-pid', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp'];
  for (const d of s.filesystem.denyRead) args.push('--tmpfs', d);
  for (const d of s.filesystem.allowRead) args.push('--bind', d, d);
  const run = (cmd) => spawnSync('bwrap', [...args, 'sh', '-c', cmd], { cwd: r.mine, encoding: 'utf8' });
  assert.equal(run('echo hi > ' + r.mine + '/ok.txt').status, 0, 'a write in the checkout works');
  assert.equal(run('git -c user.name=t -c user.email=t@t commit -q --allow-empty -m two').status, 0, 'a commit in the worktree works');
  const open = spawnSync('bwrap', ['--unshare-user', '--unshare-pid', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', ...s.filesystem.allowWrite.flatMap((d) => ['--bind', d, d]), 'sh', '-c', 'echo hi > ' + r.main + '/no.txt'], { cwd: r.mine, encoding: 'utf8' });
  assert.notEqual(open.status, 0, 'a write in the visible main checkout is refused');
  assert.equal(fs.existsSync(path.join(r.main, 'no.txt')), false);
  assert.notEqual(run('cat ' + r.state + '/tokens.json').status, 0, 'a read of the state folder is refused');
  assert.notEqual(run('cat ' + r.other + '/x.txt').status, 0, 'a read of another checkout is refused');
  fs.rmSync(r.base, { recursive: true, force: true });
});

test('a session started with the setting on and a working bwrap has the block in its --settings, and with it off has none', async () => {
  const { relay, until } = await import('./helpers.ts');
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'sbx-bin-'));
  fs.writeFileSync(path.join(bin, 'bwrap'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const started = async (on) => {
    const R = await relay({ RELAY_SECURITY_GRACE_MS: '60000', PATH: bin + path.delimiter + process.env.PATH, ...(on ? { RELAY_SESSION_SANDBOX: '1' } : {}) });
    try {
      const asked = await R.call('POST', '/officers/security/ask', {});
      assert.strictEqual(asked.status, 201, JSON.stringify(asked.body));
      const screen: string = await until(async () => { const s = await R.screen(asked.body.terminal); return /--settings \{.*\}/.test(s.replace(/\r/g, '')) && s; }, 'the start');
      return JSON.parse(/--settings (\{.*\})\s*$/m.exec(screen.replace(/\r/g, ''))![1]);
    } finally { await R.stop(); }
  };
  const on = await started(true), off = await started(false);
  assert.strictEqual(on.sandbox.enabled, true);
  assert.strictEqual(on.sandbox.allowUnsandboxedCommands, false);
  assert.strictEqual(off.sandbox, undefined);
});
