// A cgroup for each session (relay/session-cgroup.ts, relay/session-host.ts). The folder tests run on a made-up
// cgroup folder of plain files. The last test runs on the real cgroup folder when it is writable (the real server
// with the setting on), and is skipped where it is not, as in a container that mounts it read only.
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import { spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import * as cg from '../session-cgroup.ts';
import { launch } from '../session-host.ts';
const require = createRequire(import.meta.url);
const { until } = require('./helpers.ts');

function fakeRoot(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-'));
  const all = Object.assign({ 'cgroup.controllers': 'cpuset cpu io memory pids', 'cgroup.procs': '11\n12\n', 'cgroup.subtree_control': '' }, files);
  for (const [n, v] of Object.entries(all)) fs.writeFileSync(path.join(root, n), v as string);
  return root;
}
const text = (root, n) => fs.readFileSync(path.join(root, n), 'utf8');

test('prepare gives the relay a leaf, caps the sessions below the reserved cores, and says when it cannot', () => {
  const root = fakeRoot();
  assert.deepStrictEqual(cg.prepare(root, { cores: 8, reservedCores: 2 }), { ok: true, why: null });
  assert.match(text(root, 'room/cgroup.procs'), /12/);
  assert.strictEqual(text(root, 'cgroup.subtree_control'), '+cpu +memory');
  assert.strictEqual(text(root, 'sessions/cpu.max'), '600000 100000', '8 cores less the 2 kept for the relay');
  assert.strictEqual(text(root, 'room/cpu.weight'), '10000');
  assert.ok(Number(text(root, 'sessions/cpu.weight')) < Number(text(root, 'room/cpu.weight')));
  assert.strictEqual(cg.prepare(root, { cores: 8, reservedCores: 2 }).ok, true, 'a second call changes nothing');
  assert.strictEqual(cg.prepare(fakeRoot(), { cores: 2, reservedCores: 5 }).ok, true);

  const bare = fakeRoot({ 'cgroup.controllers': 'cpuset io' });
  const refused = cg.prepare(bare, { cores: 8, reservedCores: 2 });
  assert.strictEqual(refused.ok, false);
  assert.match(refused.why, /no cpu or memory controller/);
  assert.ok(!fs.existsSync(path.join(bare, 'room')), 'it made nothing');
});

test('a step that fails puts the relay\'s programs back and says which step', () => {
  const root = fakeRoot();
  fs.rmSync(path.join(root, 'cgroup.subtree_control'));
  fs.mkdirSync(path.join(root, 'cgroup.subtree_control'));
  const r = cg.prepare(root, { cores: 8, reservedCores: 2 });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /Could not enable cpu and memory in /);
  assert.match(text(root, 'cgroup.procs'), /12/, 'the programs went back');
  assert.ok(!fs.existsSync(path.join(root, 'sessions')), 'no sessions folder was left');
});

test('a session gets its limits, is read for Health, and its end kills the folder and reports a memory kill', () => {
  const root = fakeRoot();
  cg.prepare(root, { cores: 8, reservedCores: 2 });
  const made = cg.create(root, 'abc123', { memoryMax: 100 * 1048576, cpuWeight: 50 });
  assert.strictEqual(made.ok, true);
  const dir = cg.dirOf(root, 'abc123');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'memory.max'), 'utf8'), String(100 * 1048576));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'memory.oom.group'), 'utf8'), '1');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'cpu.weight'), 'utf8'), '50');
  assert.strictEqual(cg.procsFile(root, 'abc123'), path.join(dir, 'cgroup.procs'));
  fs.writeFileSync(path.join(dir, 'memory.current'), '52428800\n');
  fs.writeFileSync(path.join(dir, 'cpu.stat'), 'usage_usec 3500000\nuser_usec 1\n');
  fs.writeFileSync(path.join(dir, 'memory.events'), 'low 0\nhigh 0\nmax 4\noom 1\noom_kill 1\n');
  assert.deepStrictEqual(cg.view(root, true), { enabled: true, ready: true, sessions: [{ id: 'abc123', memoryMb: 50, limitMb: 100, cpuSeconds: 4, oomKills: 1 }] });
  assert.deepStrictEqual(cg.view(fakeRoot(), false), { enabled: false, ready: false, sessions: [] });
  const r = cg.stop(root, 'abc123');
  assert.strictEqual(r.oomKills, 1);
  assert.strictEqual(r.memoryMax, 100 * 1048576);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'cgroup.kill'), 'utf8'), '1', 'the whole folder is killed');
  assert.deepStrictEqual(cg.stop(root, 'nobody'), { oomKills: 0, memoryMax: null, removed: true });
});

test('the setting is off by default and a session id cannot leave the folder', () => {
  const get = (name) => ({ sessionCgroup: false, sessionMemoryMb: 4096, sessionCpuWeight: 100, relayReservedCores: 2 })[name];
  assert.strictEqual(cg.limitsOf(get), null);
  const on = cg.limitsOf((n) => (n === 'sessionCgroup' ? true : get(n)), { ROOM_SESSION_CGROUP_DIR: '/x' });
  assert.deepStrictEqual(on, { root: '/x', memoryMax: 4096 * 1048576, cpuWeight: 100, reservedCores: 2 });
  assert.strictEqual(cg.dirOf('/x', '../../etc'), path.join('/x', 'sessions', '.._.._etc'));
});

function connect(socket) {
  return new Promise<any>((resolve, reject) => {
    const c = net.createConnection(socket), got = [];
    let pending = '';
    c.on('data', (d) => { pending += d; const l = pending.split('\n'); pending = l.pop(); for (const x of l) got.push(JSON.parse(x)); });
    c.on('error', reject);
    c.on('connect', () => resolve({ got, send: (m) => c.write(JSON.stringify(m) + '\n'), close: () => c.end(),
      output: (id) => got.filter((m) => m.op === 'out' && m.id === id).map((m) => Buffer.from(m.data, 'base64').toString()).join('') }));
  });
}
async function withHost(t) {
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const c = await connect(host.socket);
  t.after(() => c.close());
  return c;
}

test('the host puts a session in its folder, and an exit after a memory kill says so, in the output and in the exit', async (t) => {
  const root = fakeRoot();
  const c = await withHost(t);
  const limits = { root, memoryMax: 64 * 1048576, cpuWeight: 100, reservedCores: 1 };
  const dir = cg.dirOf(root, 'bbbbbbbbbbbb');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'memory.events'), 'oom_kill 1\n');
  c.send({ op: 'spawn', id: 'bbbbbbbbbbbb', cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', 'echo up; sleep 0.2'], cols: 80, rows: 24, meta: {}, cgroup: limits });
  const exit = await until(() => c.got.find((m) => m.op === 'exit' && m.id === 'bbbbbbbbbbbb'), 'the exit');
  assert.deepStrictEqual(exit.oom, { memoryMb: 64 });
  assert.match(c.output('bbbbbbbbbbbb'), /hit its memory limit of 64 MB/);
  assert.match(text(root, 'sessions/bbbbbbbbbbbb/memory.max'), /67108864/);
  assert.match(text(root, 'sessions/bbbbbbbbbbbb/cgroup.kill'), /1/);

  c.send({ op: 'spawn', id: 'cccccccccccc', cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', 'echo fine'], cols: 80, rows: 24, meta: {}, cgroup: limits });
  const fine = await until(() => c.got.find((m) => m.op === 'exit' && m.id === 'cccccccccccc'), 'the second exit');
  assert.strictEqual(fine.oom, undefined, 'a session the system did not end for memory says nothing of it');
  assert.doesNotMatch(c.output('cccccccccccc'), /memory limit/);
});

test('a folder that cannot be used starts the session without a limit and says why', async (t) => {
  const c = await withHost(t);
  c.send({ op: 'spawn', id: 'dddddddddddd', cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', 'echo ran'], cols: 80, rows: 24, meta: {}, cgroup: { root: '/nowhere/cgroup', memoryMax: 1048576, cpuWeight: 100, reservedCores: 1 } });
  await until(() => c.got.find((m) => m.op === 'exit' && m.id === 'dddddddddddd'), 'the exit');
  assert.match(c.output('dddddddddddd'), /runs with no cgroup limit/);
  assert.match(c.output('dddddddddddd'), /ran/);
});

const realRoot = process.env.ROOM_SESSION_CGROUP_DIR || '/sys/fs/cgroup';
const writable = (() => { try { fs.accessSync(realRoot, fs.constants.W_OK); return fs.readFileSync(path.join(realRoot, 'cgroup.controllers'), 'utf8').includes('memory'); } catch (e) { return false; } })();

test('on the real cgroup folder, a forked CPU loop ends with its session and stays off the relay\'s share', { skip: !writable && 'the cgroup folder is read only here' }, async (t) => {
  const c = await withHost(t);
  const limits = { root: realRoot, memoryMax: 512 * 1048576, cpuWeight: 100, reservedCores: 1 };
  c.send({ op: 'spawn', id: 'eeeeeeeeeeee', cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', '(while :; do :; done) & echo "loop $!"; wait'], cols: 80, rows: 24, meta: {}, cgroup: limits });
  const pid = Number((await until(() => c.output('eeeeeeeeeeee').match(/loop (\d+)/), 'the loop'))[1]);
  const max = fs.readFileSync(path.join(realRoot, 'sessions', 'cpu.max'), 'utf8').trim().split(' ');
  assert.ok(Number(max[0]) <= (os.availableParallelism() - 1) * 100000 || os.availableParallelism() === 1, 'the sessions together cannot take the relay\'s share');
  assert.ok(fs.readFileSync(path.join(realRoot, 'sessions', 'eeeeeeeeeeee', 'cgroup.procs'), 'utf8').includes(String(pid)), 'the forked loop is in the session\'s cgroup');
  c.send({ op: 'kill', id: 'eeeeeeeeeeee', signal: 'SIGKILL' });
  await until(() => c.got.find((m) => m.op === 'exit' && m.id === 'eeeeeeeeeeee'), 'the exit');
  await until(() => spawnSync('kill', ['-0', String(pid)]).status !== 0, 'the loop to end');
});

test('a folder with no programs left is hidden from Health and removed by the next sweep', () => {
  const root = fakeRoot();
  cg.prepare(root, { cores: 8, reservedCores: 1 });
  cg.create(root, 'gone', { memoryMax: 1048576, cpuWeight: 100 });
  cg.create(root, 'live', { memoryMax: 1048576, cpuWeight: 100 });
  fs.writeFileSync(path.join(cg.dirOf(root, 'gone'), 'cgroup.events'), 'populated 0\nfrozen 0\n');
  fs.writeFileSync(path.join(cg.dirOf(root, 'live'), 'cgroup.events'), 'populated 1\nfrozen 0\n');
  assert.deepStrictEqual(cg.view(root, true).sessions.map((s) => s.id), ['live']);
  assert.strictEqual(cg.sweep(root, ['live']), 0, 'a kept session is never swept');
  fs.rmSync(path.join(cg.dirOf(root, 'gone'), 'cgroup.events'));
  fs.rmSync(path.join(cg.dirOf(root, 'gone'), 'cgroup.kill'), { force: true });
  for (const f of fs.readdirSync(cg.dirOf(root, 'gone'))) fs.rmSync(path.join(cg.dirOf(root, 'gone'), f));
  assert.strictEqual(cg.sweep(root, ['live']), 1);
  assert.ok(!fs.existsSync(cg.dirOf(root, 'gone')));
});

test('a memory kill the relay was not connected for stays in the next list', async (t) => {
  const root = fakeRoot();
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const first = await connect(host.socket);
  const dir = cg.dirOf(root, 'ffffffffffff');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'memory.events'), 'oom_kill 1\n');
  first.send({ op: 'spawn', id: 'ffffffffffff', cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', 'sleep 1'], cols: 80, rows: 24, meta: { channel: 'x' }, cgroup: { root, memoryMax: 64 * 1048576, cpuWeight: 100, reservedCores: 1 } });
  await until(() => fs.existsSync(path.join(dir, 'memory.max')), 'the folder');
  first.close();
  await until(() => fs.existsSync(path.join(dir, 'cgroup.kill')), 'the session to end with no relay connected');
  const second = await connect(host.socket);
  second.send({ op: 'list' });
  const list = await until(() => second.got.find((m) => m.op === 'list'), 'the list');
  const row = list.sessions.find((x) => x.id === 'ffffffffffff');
  assert.deepStrictEqual([row.exited, row.oom], [true, { memoryMb: 64 }]);
  second.close();
});
