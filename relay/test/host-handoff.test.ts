// The session host hands its sessions to a new host without ending one (relay/session-host.ts, relay/pty-holder.py):
// both still answer input, their output so far is kept, and an exit after the handoff reports its code. A new host
// that refuses, never answers, stops or takes a holder and goes quiet leaves every session on the old host. With a
// session user, each bridge still starts through setpriv with no capabilities, and no session holds a socket.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { launch } from '../session-host.ts';
const { until } = require('./helpers.ts');

const NO_USER = ['ROOM_SESSION_USER', 'ROOM_SESSION_UID', 'ROOM_SESSION_GID', 'ROOM_SESSION_HOME', 'ROOM_SHARED_DIR'];
const STUB = path.join(import.meta.dirname, 'handoff-stub.ts');
const A = 'aaaaaaaaaaaa', B = 'bbbbbbbbbbbb';

function connect(socket) {
  return new Promise<any>((resolve, reject) => {
    const c = net.createConnection(socket);
    const got = [];
    let pending = '';
    c.on('data', (d) => { pending += d; const lines = pending.split('\n'); pending = lines.pop(); for (const l of lines) got.push(JSON.parse(l)); });
    c.on('error', reject);
    c.on('connect', () => resolve({
      got,
      send: (m) => c.write(JSON.stringify(m) + '\n'),
      output: (id) => got.filter((m) => m.op === 'out' && m.id === id).map((m) => Buffer.from(m.data, 'base64').toString()).join(''),
      write: (id, text) => c.write(JSON.stringify({ op: 'write', id, data: Buffer.from(text).toString('base64') }) + '\n'),
      list: async () => { const n = got.filter((m) => m.op === 'list').length; c.write(JSON.stringify({ op: 'list' }) + '\n'); return (await until(() => got.filter((m) => m.op === 'list')[n], 'the list')).sessions; },
      close: () => new Promise<any>((r) => { c.once('close', r); c.end(); }),
    }));
  });
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const text = (b64) => Buffer.from(b64, 'base64').toString();
const spawnMsg = (id, script, extra?) => Object.assign({ op: 'spawn', id, cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', script], cols: 80, rows: 24, meta: { id } }, extra);

async function started(env, t) {
  const saved = {};
  for (const [k, v] of Object.entries<any>(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const host = launch();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v as string; }
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const c = await connect(host.socket);
  c.send(spawnMsg(A, 'echo "pid $$"; exec cat'));
  c.send(spawnMsg(B, 'echo "pid $$"; read x; echo "got $x"; exit 7'));
  const pids = {};
  for (const id of [A, B]) pids[id] = Number((await until(() => c.output(id).match(/pid (\d+)/), 'the pid of ' + id))[1]);
  c.write(A, 'before\r');
  await until(() => /before/.test(c.output(A).replace(/pid \d+/, '')), 'the echo');
  return { host, c, pids };
}

test('a handoff keeps both sessions: input, output so far, and an exit code', async (t) => {
  const { host, c, pids } = await started(Object.fromEntries(NO_USER.map((k) => [k, undefined])), t);
  const oldPid = host.pid, oldSocket = host.socket;
  await c.close();
  const r = await host.handoff();
  assert.deepStrictEqual(r, { ok: true, count: 2 });
  assert.notStrictEqual(host.pid, oldPid, 'a new process');
  assert.notStrictEqual(host.socket, oldSocket);
  assert.strictEqual(path.dirname(host.socket), path.dirname(oldSocket), 'in the folder the sessions\' holders are in');
  await until(() => !alive(oldPid), 'the old host to leave');
  assert.ok(alive(host.pid) && !host.gone(), 'the new host runs');
  for (const id of [A, B]) assert.ok(alive(pids[id]), id + ' still runs');
  assert.strictEqual(fs.statSync(host.socket).mode & 0o777, 0o600);

  const n = await connect(host.socket);
  const list = await n.list();
  assert.deepStrictEqual(list.map((s) => [s.id, s.exited, s.meta]).sort(), [[A, false, { id: A }], [B, false, { id: B }]]);
  const first = text(list.find((s) => s.id === A).out);
  assert.match(first, new RegExp('pid ' + pids[A])); assert.match(first, /before/, 'its output so far is kept');
  n.write(A, 'after\r');
  await until(() => /after/.test(n.output(A)), 'the first session to answer input');
  n.write(B, 'late\r');
  await until(() => /got late/.test(n.output(B)), 'the second session to answer input');
  const exit = await until(() => n.got.find((m) => m.op === 'exit' && m.id === B), 'its exit');
  assert.strictEqual(exit.code, 7, 'an exit after the handoff reports its code');
  n.send({ op: 'resize', id: A, cols: 100, rows: 30 });
  n.send(spawnMsg('cccccccccccc', 'echo fresh'));
  await until(() => /fresh/.test(n.output('cccccccccccc')), 'a session the new host starts');
  await until(() => n.got.find((m) => m.op === 'exit' && m.id === 'cccccccccccc'), 'its exit, told while this connection is the client');
  await n.close();

  const again = await host.handoff();
  assert.deepStrictEqual(again, { ok: true, count: 1 }, 'a new host hands over too');
  const last = await connect(host.socket);
  last.write(A, 'third\r');
  await until(() => /third/.test(last.output(A)), 'the session after two handoffs');
  const everything = text((await last.list()).find((s) => s.id === A).out);
  assert.strictEqual((everything.match(/before/g) || []).length, 2, 'typed and echoed, no more');
  assert.strictEqual((everything.match(/after/g) || []).length, 2, 'typed and echoed, no more');
  await last.close();
  await new Promise<any>((r) => host.stop(r));
  assert.ok(host.gone(), 'stopping ends the host the supervisor handed to');
  await until(() => !alive(pids[A]), 'its session to end with it', 50);
  assert.ok(!fs.existsSync(path.dirname(host.socket)), 'and its folder is gone');
});

for (const [mode, why] of [['nak', /stub says no/], ['silent', /no answer from the new host within 400 ms/], ['exit', /the new host stopped with exit code 3/], ['late', /no answer from the new host within 400 ms/]]) {
  test('a new host that ' + ({ nak: 'refuses', silent: 'never answers', exit: 'stops', late: 'takes the holders and goes quiet' })[mode as string] + ' leaves every session on the old host, next to a handoff that works', async (t) => {
    const noUser = Object.fromEntries(NO_USER.map((k) => [k, undefined]));
    const { host, pids } = await started({ ...noUser, RELAY_HOST_HANDOFF_MS: '400', RELAY_HOST_HANDOFF_FILE: STUB, HANDOFF_STUB_MODE: mode }, t);
    const oldPid = host.pid, oldSocket = host.socket;
    const r = await host.handoff();
    assert.strictEqual(r.ok, false);
    assert.match((r as any).why, why as RegExp);
    assert.strictEqual(host.pid, oldPid); assert.strictEqual(host.socket, oldSocket);
    assert.ok(alive(oldPid) && !host.gone(), 'the old host runs');
    for (const id of [A, B]) assert.ok(alive(pids[id]), id + ' still runs');
    const n = await connect(host.socket);
    const list = await n.list();
    assert.deepStrictEqual(list.map((x) => x.id).sort(), [A, B], 'both are listed');
    assert.match(text(list.find((x) => x.id === A).out), /before/, 'with their output so far');
    n.write(A, 'still\r');
    await until(() => /still/.test(n.output(A)), 'the first session to answer on the old host');
    n.write(B, 'here\r');
    await until(() => /got here/.test(n.output(B)), 'the second to answer');
    assert.strictEqual((await until(() => n.got.find((m) => m.op === 'exit' && m.id === B), 'its exit')).code, 7);
    assert.strictEqual((text((await n.list()).find((x) => x.id === A).out).match(/before/g) || []).length, 2, 'typed and echoed once');
    await n.close();
    await until(() => !fs.readdirSync(path.dirname(host.socket)).some((f) => f.startsWith('host-')), 'the new host\'s socket to go');
    const control = await started(noUser, t);
    assert.deepStrictEqual(await control.host.handoff(), { ok: true, count: 2 }, 'the same sessions, handed to the code on disk');
  });
}

test('a host that never answers a handoff, as one from before it, is reported and left alone', async (t) => {
  const { host, c } = await started(Object.fromEntries(NO_USER.map((k) => [k, undefined])), t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-old-host-'));
  const quiet = net.createServer((x) => x.on('error', () => {}).on('data', () => {}));
  await new Promise<void>((r) => quiet.listen(path.join(dir, 'q.sock'), r));
  t.after(() => { quiet.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  process.env.RELAY_HOST_HANDOFF_MS = '200';
  t.after(() => { delete process.env.RELAY_HOST_HANDOFF_MS; });
  const real = host.socket;
  host.socket = path.join(dir, 'q.sock');
  const r: any = await host.handoff();
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /did not answer in \d+ seconds, so it may be from before the handoff/);
  host.socket = real;
  c.write(A, 'ok\r');
  await until(() => /ok/.test(c.output(A).replace(/pid \d+/, '')), 'the session to answer');
  await c.close();
});

test('with a session user, each bridge still starts through setpriv without capabilities, before and after a handoff, and no session holds a socket', { skip: !fs.existsSync('/proc/self/fd') }, async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'office-fake-setpriv-'));
  const log = path.join(bin, 'log');
  fs.writeFileSync(path.join(bin, 'setpriv'), '#!/bin/sh\necho "$*" >> "$FAKE_SETPRIV_LOG"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', { mode: 0o755 });
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const env = { ROOM_SESSION_USER: 'session', ROOM_SESSION_UID: '1234', ROOM_SESSION_GID: '1234', ROOM_SESSION_HOME: '/tmp', PATH: bin + ':' + process.env.PATH, FAKE_SETPRIV_LOG: log, RELAY_HOST_HANDOFF_MS: '4000' };
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v as string; } });
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const c = await connect(host.socket);
  const fds = 'for f in /proc/$$/fd/*; do readlink "$f"; done';
  c.send(spawnMsg(A, 'echo "sockets: $(' + fds + ' | grep -c socket)"; exec cat'));
  c.send(spawnMsg(B, 'exec cat'));
  await until(() => /sockets: \d/.test(c.output(A)), 'the first session to start');
  assert.match(c.output(A), /sockets: 0/);
  await c.close();
  assert.deepStrictEqual(await host.handoff(), { ok: true, count: 2 });
  const n = await connect(host.socket);
  n.send(spawnMsg('cccccccccccc', 'echo "sockets: $(' + fds + ' | grep -c socket)"'));
  await until(() => /sockets: \d/.test(n.output('cccccccccccc')), 'a session the new host starts');
  assert.match(n.output('cccccccccccc'), /sockets: 0/, 'a session of the new host holds no socket either');
  n.write(B, 'alive\r');
  await until(() => /alive/.test(n.output(B)), 'a session of the old host to answer');
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.strictEqual(calls.length, 3, 'each session\'s bridge went through setpriv, and the handoff started none');
  for (const call of calls) {
    for (const flag of ['--reuid=session', '--regid=session', '--inh-caps=-all', '--ambient-caps=-all', '--no-new-privs']) assert.ok(call.includes(flag), flag + ' in: ' + call);
  }
  const rules = (await until(() => fs.readdirSync(path.dirname(host.socket)).filter((f) => f.endsWith('.sock')), 'the sockets')).length;
  assert.ok(rules >= 2);
  const mode = (f) => fs.statSync(path.join(path.dirname(host.socket), f)).mode & 0o777;
  for (const f of fs.readdirSync(path.dirname(host.socket)).filter((x) => x.endsWith('.sock'))) assert.strictEqual(mode(f), 0o600, f);
  assert.strictEqual(fs.statSync(path.dirname(host.socket)).mode & 0o777, 0o700, 'the folder is still only the relay\'s');
  await n.close();
});

test('a session that already ended, whose exit nobody has read, is handed over with its exit, and does not stop the handoff', async (t) => {
  const { host, c, pids } = await started(Object.fromEntries(NO_USER.map((k) => [k, undefined])), t);
  await c.close();
  process.kill(pids[B], 'SIGKILL');
  await until(() => !alive(pids[B]), 'the second session to end');
  const r = await host.handoff();
  assert.deepStrictEqual(r, { ok: true, count: 2 });
  const n = await connect(host.socket);
  const list = await n.list();
  const ended = list.find((s) => s.id === B);
  assert.strictEqual(ended && ended.exited, true, 'its exit is told once the relay lists');
  assert.ok(alive(pids[A]));
});

for (const [name, extra, ok] of [['a failed one leaves host.sock reachable', { RELAY_HOST_HANDOFF_FILE: STUB, HANDOFF_STUB_MODE: 'nak' }, false], ['a good one hands over', {}, true]] as any[]) {
  test('a session that prints during the handoff does not turn the answer into undefined: ' + name, async (t) => {
    const { host, c } = await started({ ...Object.fromEntries(NO_USER.map((k) => [k, undefined])), ...extra }, t);
    c.send(spawnMsg('cccccccccccc', 'while true; do echo tick; sleep 0.01; done'));
    await until(() => /tick/.test(c.output('cccccccccccc')), 'the chatty session to print');
    await c.close();
    const old = host.socket;
    const r: any = await host.handoff();
    assert.strictEqual(r.ok, ok, String(r.why));
    if (ok) { assert.strictEqual(r.count, 3); return; }
    assert.match(r.why, /stub says no/, 'the real reason, never undefined');
    assert.strictEqual(host.socket, old);
    const still = await connect(old);
    assert.strictEqual((await still.list()).length, 3, 'the old host answers on its own host.sock');
    await still.close();
  });
}
