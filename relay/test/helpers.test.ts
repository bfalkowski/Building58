// The test helpers themselves, where a busy machine once broke them (T-154, T-220), or a slow session host (T-228).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, until } = require('./helpers.ts');
const { VERSION } = require('../session-host.ts');

// The relay closes a kept-alive connection after 5 idle seconds. A test that blocks for longer, as a few
// execFileSync calls do on a busy machine, cannot see that close, and its next request used to fail
// with "fetch failed" (ECONNRESET). In tickets.test.ts the child was ticket.ts, and the reset request
// was the test's own next call, not the child's: the child opens a new connection (T-220).
test('a request after the test was blocked longer than the relay keeps a connection still gets its answer', async (t) => {
  const R = await relay(); t.after(R.stop);
  assert.strictEqual((await R.call('GET', '/terminals')).status, 200);
  execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 6000)']);
  assert.strictEqual((await R.call('GET', '/terminals')).status, 200);
});

// The relay prints "Relay on" and answers /health before it has connected to the session host, and until
// then it refuses a new session with 503 no_host. A test that started a session at once after a restart
// got that refusal (T-228). So relay() waits until the relay has taken its sessions back, which it does
// only once the host has answered. This host holds its answer for 1.5 seconds.
function slowHost(ms) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-slow-host-'));
  fs.chmodSync(dir, 0o700);
  const socket = path.join(dir, 'host.sock');
  const timers = new Set<any>();
  const server = net.createServer((c) => {
    let pending = '';
    c.on('error', () => {});
    c.on('data', (d) => {
      pending += d;
      const lines = pending.split('\n'); pending = lines.pop();
      for (const line of lines) {
        let m; try { m = JSON.parse(line); } catch (e) { continue; }
        if (m.op !== 'list') continue;
        const t = setTimeout(() => { timers.delete(t); if (!c.destroyed) c.write(JSON.stringify({ op: 'list', version: VERSION, sessions: [] }) + '\n'); }, ms);
        timers.add(t);
      }
    });
  });
  const listening = new Promise<void>((r) => server.listen(socket, r));
  const stop = () => new Promise<void>((r) => { for (const t of timers) clearTimeout(t); server.close(() => { fs.rmSync(dir, { recursive: true, force: true }); r(); }); });
  return { socket, listening, stop };
}
test('a relay is ready only once its session host has answered, so a session can start at once', async (t) => {
  const host = slowHost(1500);
  await host.listening;
  const R = await relay({ RELAY_WORKER: '1', RELAY_HOST_SOCKET: host.socket });
  t.after(async () => { await R.stop(); await host.stop(); });
  const r = await R.call('POST', '/terminals', { cwd: R.home });
  assert.strictEqual(r.status, 201, 'not ' + r.body.error + ': ' + r.body.message);
});

// A test file that is killed, or whose runner dies, never reaches its cleanup. The relay it started must
// end anyway: the supervisor, the relay process and the session host (T-263).
function family(root) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=']).toString().trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const all = new Set([root]);
  for (let grew = true; grew;) { grew = false; for (const [pid, ppid] of rows) if (all.has(ppid) && !all.has(pid)) { all.add(pid); grew = true; } }
  return [...all];
}
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

test('a relay ends when the test file that started it is killed with SIGKILL', async (t) => {
  const { spawn } = require('child_process');
  const file = spawn(process.execPath, ['-e', 'require(' + JSON.stringify(path.join(import.meta.dirname, 'helpers.ts')) + ').relay().then((R) => { console.log(JSON.stringify({ pid: R.child.pid, home: R.home })); setInterval(() => {}, 1000); })'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let text = '';
  file.stdout.on('data', (d) => { text += d; });
  const { pid, home } = JSON.parse(await until(() => text.includes('\n') && text.split('\n')[0], 'the relay of the killed file', 300));
  t.after(() => { for (const p of family(pid)) { try { process.kill(p, 'SIGKILL'); } catch (e) { /* gone */ } } try { file.kill('SIGKILL'); } catch (e) { /* gone */ } fs.rmSync(home, { recursive: true, force: true }); });
  const started = family(pid);
  assert.ok(started.length >= 3, 'supervisor, relay and session host were running: ' + started);
  file.kill('SIGKILL');
  await until(() => started.every((p) => !running(p)), 'the supervisor, relay and session host to end', 150);
});

// Five files timed out on a CI run of 8 files at once on 2 cores (T-2303): until's 30 second limit was
// fixed, while the work behind each wait grew with the jobs per core. The run tells each file that ratio as TEST_LOAD.
test('the limit of until grows with the files running per core, and never shrinks below the default', () => {
  const { waitTries, loadOf } = require('./helpers.ts');
  assert.strictEqual(loadOf(8, 2), 4, '8 files on 2 cores is 4 times the load');
  assert.strictEqual(loadOf(6, 8), 1, 'fewer files than cores is no extra load');
  assert.strictEqual(loadOf(3, 2), 2, 'a part of a core rounds up');
  assert.strictEqual(waitTries(300, '4'), 1200);
  assert.strictEqual(waitTries(undefined, '4'), 1200, 'the default is 300 tries');
  assert.strictEqual(waitTries(300, undefined), 300);
  for (const bad of ['0', '-3', 'x', '']) assert.strictEqual(waitTries(300, bad), 300, 'TEST_LOAD ' + JSON.stringify(bad) + ' counts as 1');
});
