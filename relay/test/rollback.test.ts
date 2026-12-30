// The way back from a relay that fails on new code (relay/rollback.ts, relay/supervisor.ts). The
// relay here is a copy of this one in a git folder of its own, so an Update really changes the code
// it runs, and a broken commit really breaks it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, sleep, removeDir, ROOT } = require('./helpers.ts');
const rollback = require('../rollback.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitAll = (cwd, message) => { sh(cwd, 'add', '-A'); sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message); return sh(cwd, 'rev-parse', 'HEAD'); };
const waitFor = async (fn, what, ms?) => {
  const end = Date.now() + (ms || 30000);
  while (Date.now() < end) { let v = null; try { v = await fn(); } catch (e) { /* between two relays */ } if (v) return v; await sleep(200); }
  throw new Error('Timed out waiting for ' + what);
};
const talk = (R, sid) => R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sid.slice(0, 12) });
const idle = (R, sid) => R.hook({ hook_event_name: 'Stop', session_id: sid.slice(0, 12) });

test('plan: when a failed check rolls back', () => {
  const ok = { newCode: true, again: false, good: 'aaa', head: 'bbb', dirty: [] };
  assert.strictEqual(rollback.plan(ok).rollback, true);
  assert.match(rollback.plan(Object.assign({}, ok, { newCode: false })).why, /did not follow an Update/);
  assert.match(rollback.plan(Object.assign({}, ok, { again: true })).why, /only once in a row/);
  assert.match(rollback.plan(Object.assign({}, ok, { good: null })).why, /No commit has passed/);
  assert.match(rollback.plan(Object.assign({}, ok, { good: 'bbb' })).why, /nothing older/);
  assert.match(rollback.plan(Object.assign({}, ok, { dirty: ['relay/x.js'] })).why, /changes to tracked files \(relay\/x\.js\)/);
});

test('Update goes back to the last good commit when the new relay fails its check', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  // A copy of this relay, with the pages it serves, as the first commit of a repo on a remote.
  const src = path.join(home, 'src'), origin = path.join(home, 'origin.git'), dir = path.join(home, 'relay-folder');
  sh(home, 'init', '-q', '-b', 'main', src);
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'relay', 'office', 'shared', 'package.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(src, f));
  }
  const first = commitAll(src, 'the relay');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  const push = (file, text, message) => { fs.appendFileSync(path.join(src, file), text); const c = commitAll(src, message); sh(src, 'push', '-q', 'origin', 'main'); return c; };
  const goodFile = path.join(home, '.office-world', 'good-commit.json');
  const good = () => { try { return JSON.parse(fs.readFileSync(goodFile, 'utf8')); } catch (e) { return {}; } };

  const R = await relay({ RELAY_ROLLBACK: '1', RELAY_RESUME: '1', RELAY_ROLLBACK_SECONDS: '15' }, home, { root: dir });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  // After a restart the new relay keeps its update until the supervisor's check passes, a moment after the
  // supervisor records the commit, so a step waits for the update to end before it starts the next one.
  const settled = () => waitFor(async () => (await R.call('GET', '/update')).body.update === null, 'the update to end');

  await t.test('the first start passes, and its commit is recorded outside the repo', async () => {
    await waitFor(() => good().commit === first, 'the first commit to be recorded');
    await waitFor(() => /passed its check/.test(R.output()), 'the supervisor to say so');  // it saves the commit first, then prints
  });

  const s = (await R.call('POST', '/terminals', { cwd: dir })).body;
  await talk(R, s.sessionId); await idle(R, s.sessionId); await sleep(200);

  let second;
  await t.test('a pass: the new relay answers, serves the page and brings back the session, so its commit is recorded', async () => {
    second = push('relay/floor.ts', '// a harmless change\n', 'a relay change');
    const r = await R.call('POST', '/update', {});
    assert.strictEqual(r.status, 202, r.body.message);
    await waitFor(() => good().commit === second, 'the new commit to be recorded');
    const back = await waitFor(async () => { const l = await terminals(); return l.length === 1 && l[0]; }, 'the session');
    assert.strictEqual(back.sessionId, s.sessionId);
    assert.strictEqual(sh(dir, 'symbolic-ref', '--short', 'HEAD'), 'main');
    assert.strictEqual((await R.call('GET', '/update')).body.rollback, null);
    assert.strictEqual(R.child.exitCode, null, 'the supervisor kept running');
  });

  await t.test('a fail: the new relay does not start, so Update checks out the last good commit and restarts on it', async () => {
    await idle(R, s.sessionId);  // the session brought back is heard from, so the restart need not wait for it
    await settled();
    const broken = push('relay/floor.ts', 'throw new Error(\'a broken relay\');\n', 'a broken relay');
    const r = await R.call('POST', '/update', {});
    assert.strictEqual(r.status, 202, r.body.message);
    const u = await waitFor(async () => { const g = (await R.call('GET', '/update')).body; return g.rollback && g; }, 'the relay to come back on the old commit');
    assert.strictEqual(u.rollback.failed, broken);
    assert.strictEqual(u.rollback.running, second);
    assert.match(u.rollback.why, /stopped with exit code 1/);
    assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), second, 'the folder is on the last good commit');
    assert.match(R.output(), /a broken relay/);
    assert.match(R.output(), new RegExp('Rolled back to ' + second.slice(0, 7)));
    const back = await waitFor(async () => { const l = await terminals(); return l.length === 1 && l[0]; }, 'the session');
    assert.strictEqual(back.sessionId, s.sessionId, 'the session came back on the old commit');
    await waitFor(() => /passed its check[\s\S]*passed its check[\s\S]*passed its check/.test(R.output()), 'the old commit to pass again');
    assert.strictEqual(good().commit, second);
    assert.strictEqual(good().rollback.failed, broken);
  });

  await t.test('the folder stays on main after a rollback, and the next update starts with no person once main has moved past the failed commit', async () => {
    await settled();
    assert.strictEqual(sh(dir, 'symbolic-ref', '--short', 'HEAD'), 'main');
    const failed = good().rollback.failed;
    const retry = await R.call('POST', '/update', {});
    assert.strictEqual(retry.status, 202, 'a commit that failed once is tried again');
    await waitFor(() => (good().rollbacks || []).filter((r) => r.failed === failed).length >= 2, 'the second rollback', 90000);
    await settled();
    const stale = await R.call('POST', '/update', {});
    assert.strictEqual(stale.status, 409); assert.notStrictEqual(stale.body.error, 'not_main');
    assert.match(stale.body.message, /failed its check 2 times, so Update does not try it again/);
    fs.writeFileSync(path.join(src, 'relay/floor.ts'), fs.readFileSync(path.join(src, 'relay/floor.ts'), 'utf8').replace('throw new Error(\'a broken relay\');\n', ''));
    second = push('relay/floor.ts', '// fixed\n', 'main fixed');
    const r = await R.call('POST', '/update', {});
    assert.strictEqual(r.status, 202, r.body.message);
    await waitFor(() => good().commit === second, 'the fix to be recorded');
    assert.strictEqual(sh(dir, 'symbolic-ref', '--short', 'HEAD'), 'main');
    await settled();
  });

  await t.test('a fail while the relay still runs: it is stopped, saves its sessions, and Update goes back', async () => {
    await idle(R, s.sessionId);
    // Main is fixed, but the new relay never finishes bringing back its sessions.
    fs.writeFileSync(path.join(src, 'relay/floor.ts'), fs.readFileSync(path.join(src, 'relay/floor.ts'), 'utf8').replace('throw new Error(\'a broken relay\');\n', ''));
    const sessionsFile = path.join(src, 'relay/sessions.ts');
    fs.writeFileSync(sessionsFile, fs.readFileSync(sessionsFile, 'utf8').replace('function restoreAll(ctx) {', 'function restoreAllBefore(ctx) {'));
    const stuck = push('relay/sessions.ts', 'function restoreAll() {}\n', 'a relay that never brings its sessions back');
    await settled();
    const r = await R.call('POST', '/update', {});
    assert.strictEqual(r.status, 202, r.body.message);
    const u = await waitFor(async () => { const g = (await R.call('GET', '/update')).body; return g.rollback && g.rollback.failed === stuck && g; }, 'the relay to come back on the old commit', 60000);
    assert.strictEqual(u.rollback.running, second);
    assert.match(u.rollback.why, /had not finished bringing back its sessions/);
    assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), second);
    const back = await waitFor(async () => { const l = await terminals(); return l.length === 1 && l[0]; }, 'the session');
    assert.strictEqual(back.sessionId, s.sessionId, 'the session came back on the old commit');
  });
});

test('the record of the last good commit belongs to one folder', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const was = { dir: process.env.RELAY_UPDATE_DIR, file: process.env.RELAY_GOOD_FILE };
  t.after(() => { for (const [k, v] of [['RELAY_UPDATE_DIR', was.dir], ['RELAY_GOOD_FILE', was.file]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  process.env.RELAY_GOOD_FILE = path.join(home, 'good-commit.json');
  process.env.RELAY_UPDATE_DIR = path.join(home, 'one');
  rollback.passed('aaa');
  assert.strictEqual(rollback.read().commit, 'aaa');
  process.env.RELAY_UPDATE_DIR = path.join(home, 'two');
  assert.strictEqual(rollback.read().commit, undefined, 'another folder\'s record is not this one\'s');
});

test('a rollback never touches changes to tracked files', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  sh(home, 'init', '-q', '-b', 'main', 'r');
  const r = path.join(home, 'r');
  fs.writeFileSync(path.join(r, 'a.txt'), '1\n'); const a = commitAll(r, 'a');
  fs.writeFileSync(path.join(r, 'a.txt'), '2\n'); commitAll(r, 'b');
  fs.writeFileSync(path.join(r, 'a.txt'), 'by hand\n');
  const was = process.env.RELAY_UPDATE_DIR;
  process.env.RELAY_UPDATE_DIR = r;
  t.after(() => { if (was === undefined) delete process.env.RELAY_UPDATE_DIR; else process.env.RELAY_UPDATE_DIR = was; });
  assert.deepStrictEqual(rollback.changed(), ['a.txt']);
  assert.strictEqual(rollback.plan({ newCode: true, again: false, good: a, head: rollback.head(), dirty: rollback.changed() }).rollback, false);
  assert.throws(() => rollback.checkout(a), 'git refuses to check out over it');
  assert.strictEqual(fs.readFileSync(path.join(r, 'a.txt'), 'utf8'), 'by hand\n');
});

// A session in the room runs the tests with RELAY_ROLLBACK=1 in its environment, and CI does not. The
// supervisor runs git before it starts the relay while the check is on, so a git that writes down each
// call outside the relay shows whether the check was on, with no wait.
test('a test relay runs no rollback check unless the test asks, even from a shell with RELAY_ROLLBACK=1', async (t) => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-rollback-off-')));
  const bin = path.join(tmp, 'bin'), log = path.join(tmp, 'git.log');
  fs.mkdirSync(bin);
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\n[ -n "$RELAY_WORKER" ] || echo "$@" >> "$GIT_LOG"\nexec "' + realGit + '" "$@"\n', { mode: 0o755 });
  const was = process.env.RELAY_ROLLBACK;
  process.env.RELAY_ROLLBACK = '1';
  let R;
  try { R = await relay({ PATH: bin + ':' + process.env.PATH, GIT_LOG: log }); } finally { if (was === undefined) delete process.env.RELAY_ROLLBACK; else process.env.RELAY_ROLLBACK = was; }
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(tmp); } });
  assert.strictEqual(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', '', 'the supervisor ran git, so its rollback check was on');
});

// A commit from before the session host stands in here as a relay with no relay/session-host.ts. Like
// the real one, it serves the page, says it brought its sessions back, and ignores RELAY_HOST_SOCKET. It
// writes down what it was given, so the test sees it.
const OLD_RELAY = [
  '\'use strict\';',
  'const fs = require(\'fs\'); const http = require(\'http\'); const path = require(\'path\');',
  'fs.writeFileSync(path.join(process.env.HOME, \'old-relay.json\'), JSON.stringify({ socket: process.env.RELAY_HOST_SOCKET || null }));',
  'http.createServer((req, res) => {',
  '  if (req.url === \'/health\') { res.end(JSON.stringify({ ok: true, restore: { done: true, saved: 0, failed: [] } })); return; }',
  '  res.setHeader(\'Content-Type\', \'text/html\'); res.end(\'<html>a relay from before the session host</html>\');',
  '}).listen(Number(process.env.PORT), \'127.0.0.1\');',
  ''].join('\n');

test('a rollback to a commit with no session host stops the host, so the old relay brings each session back once', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const dir = path.join(home, 'relay-folder'), origin = path.join(home, 'origin.git');
  sh(home, 'init', '-q', '-b', 'main', dir);
  fs.mkdirSync(path.join(dir, 'relay'));
  fs.writeFileSync(path.join(dir, 'relay', 'server.ts'), OLD_RELAY);
  const old = commitAll(dir, 'a relay from before the session host');
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'relay', 'office', 'shared', 'package.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  }
  const now = commitAll(dir, 'the relay with its session host');
  sh(home, 'clone', '-q', '--bare', dir, origin); sh(dir, 'remote', 'add', 'origin', origin); sh(dir, 'fetch', '-q', 'origin'); sh(dir, 'branch', '-q', '-u', 'origin/main');
  const goodFile = path.join(home, '.office-world', 'good-commit.json');
  const good = () => { try { return JSON.parse(fs.readFileSync(goodFile, 'utf8')); } catch (e) { return {}; } };

  const R = await relay({ RELAY_ROLLBACK: '1', RELAY_RESUME: '1', RELAY_ROLLBACK_SECONDS: '15' }, home, { root: dir });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  await waitFor(() => good().commit === now, 'the commit to pass');
  const s = (await R.call('POST', '/terminals', { cwd: dir })).body;
  await talk(R, s.sessionId); await idle(R, s.sessionId); await sleep(200);
  const pid = Number(await waitFor(() => { try { return fs.readFileSync(path.join(home, '.fake-claude-tokens'), 'utf8').split(' ')[1]; } catch (e) { return null; } }, 'the session to start'));
  const running = () => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
  assert.ok(running(), 'the session runs in the host');

  // The last commit that passed is the old one, as after an Update that went back to it before.
  fs.writeFileSync(goodFile, JSON.stringify({ dir, commit: old, at: new Date().toISOString() }));
  const work = path.join(home, 'work');
  sh(home, 'clone', '-q', origin, work);
  fs.appendFileSync(path.join(work, 'relay', 'floor.ts'), 'throw new Error(\'a broken relay\');\n');
  const broken = commitAll(work, 'a broken relay'); sh(work, 'push', '-q', 'origin', 'main');
  const r = await R.call('POST', '/update', {});
  assert.strictEqual(r.status, 202, r.body.message);

  const saw = await waitFor(() => { try { return JSON.parse(fs.readFileSync(path.join(home, 'old-relay.json'), 'utf8')); } catch (e) { return null; } }, 'the old relay to start');
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), old, 'the folder is on the old commit');
  assert.strictEqual(saw.socket, null, 'the old relay is named no session host');
  await waitFor(() => !running(), 'the session in the host to end');
  assert.match(R.output(), new RegExp('Rolled back to ' + old.slice(0, 7)));
  assert.match(R.output(), /has no session host/);
  const saved = JSON.parse(fs.readFileSync(path.join(home, '.office-world', 'sessions.json'), 'utf8'));
  assert.ok(JSON.stringify(saved).includes(s.sessionId), 'the session is still on the saved list, for the old relay to bring back');
  await waitFor(() => good().commit === old && good().rollback && good().rollback.failed === broken, 'the old commit to pass its check');
  assert.strictEqual(R.child.exitCode, null, 'the supervisor kept running');
});

// The lockfile differs between the failed commit and the last good one, so a rollback has to put the
// packages back before the relay starts again. A Bun that writes down each call stands in for the real one.
for (const installFails of [false, true]) {
  test('a rollback runs bun install when the lockfile differs' + (installFails ? ', and starts the relay anyway when bun install fails' : ''), async (t) => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
    const dir = path.join(home, 'relay-folder'), origin = path.join(home, 'origin.git'), bin = path.join(home, 'bin'), log = path.join(home, 'bun.log');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'bun'), '#!/bin/sh\necho "$PWD $@" >> "$BUN_LOG"\n' + (installFails ? '[ "$(wc -l < "$BUN_LOG")" -gt 1 ] && { echo "no network" >&2; exit 1; }\n' : '') + 'exit 0\n', { mode: 0o755 });
    sh(home, 'init', '-q', '-b', 'main', dir);
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'relay', 'office', 'shared', 'package.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const f of files) {
      if (!fs.existsSync(path.join(ROOT, f))) continue;
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
    }
    fs.writeFileSync(path.join(dir, 'bun.lock'), '{"good":1}\n');
    const old = commitAll(dir, 'the relay');
    sh(home, 'clone', '-q', '--bare', dir, origin); sh(dir, 'remote', 'add', 'origin', origin); sh(dir, 'fetch', '-q', 'origin'); sh(dir, 'branch', '-q', '-u', 'origin/main');
    const goodFile = path.join(home, '.office-world', 'good-commit.json');
    const good = () => { try { return JSON.parse(fs.readFileSync(goodFile, 'utf8')); } catch (e) { return {}; } };

    const R = await relay({ RELAY_ROLLBACK: '1', RELAY_RESUME: '1', RELAY_ROLLBACK_SECONDS: '15', RELAY_BUN_CMD: path.join(bin, 'bun'), BUN_LOG: log }, home, { root: dir });
    t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
    await waitFor(() => good().commit === old, 'the old commit to pass');

    const work = path.join(home, 'work');
    sh(home, 'clone', '-q', origin, work);
    fs.appendFileSync(path.join(work, 'relay', 'floor.ts'), 'throw new Error(\'a broken relay\');\n');
    fs.writeFileSync(path.join(work, 'bun.lock'), '{"bad":1}\n');
    const broken = commitAll(work, 'a broken relay and a new lockfile'); sh(work, 'push', '-q', 'origin', 'main');
    const r = await R.call('POST', '/update', {});
    assert.strictEqual(r.status, 202, r.body.message);

    await waitFor(() => /Rolled back to /.test(R.output()), 'the rollback');
    await waitFor(() => good().rollback && good().rollback.failed === broken && good().commit === old, 'the old commit to pass its check again');
    assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), old, 'the folder is on the old commit');
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.strictEqual(calls.length, 2, 'bun install ran for the Update to the broken commit, and for the rollback');
    assert.match(calls[1], new RegExp('^' + dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' install --frozen-lockfile'));
    if (installFails) assert.match(R.output(), /packages do not match: bun install failed.*no network/);
    else assert.doesNotMatch(R.output(), /do not match/);
  });
}

test('the tail keeps the last lines a relay printed, and a rollback keeps them without keys', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const was = { dir: process.env.RELAY_UPDATE_DIR, file: process.env.RELAY_GOOD_FILE };
  t.after(() => { for (const [k, v] of [['RELAY_UPDATE_DIR', was.dir], ['RELAY_GOOD_FILE', was.file]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  process.env.RELAY_GOOD_FILE = path.join(home, 'good-commit.json');
  process.env.RELAY_UPDATE_DIR = path.join(home, 'one');
  const log = rollback.tail();
  log.push('first\nsecond\nthi'); log.push('rd\r\n');
  for (let i = 0; i < 60; i++) log.push('line ' + i + '\n');
  log.push('last, no break');
  assert.strictEqual(log.lines().length, 40);
  assert.strictEqual(log.lines()[39], 'last, no break');
  assert.strictEqual(log.lines()[38], 'line 59');
  const value = ['0123456789', 'abcdef01234567'].join('');
  rollback.noteRollback('bad', 'good', 'it said ' + 'token=' + value, ['room link ?' + 'key=' + value, 'plain']);
  const saved = rollback.read().rollback;
  assert.deepStrictEqual(saved.log, ['room link ?key=[removed]', 'plain']);
  assert.strictEqual(saved.why, 'it said ' + 'token=[removed]');
  rollback.passed('good');
  rollback.noteRollback('bad2', 'good', 'again', []);
  assert.deepStrictEqual(rollback.history().map((r) => r.failed), ['bad', 'bad2'], 'a pass between two rollbacks keeps the count');
});
