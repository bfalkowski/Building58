// The uptime, session host and restart numbers of the Health floor, read from made-up /proc and /sys/fs/cgroup folders
// (relay/room-host.ts, relay/uptime-plan.ts), and the route on a real relay.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as plan from '../health-plan.ts';
import * as uptime from '../uptime-plan.ts';
import * as roomHost from '../room-host.ts';
import * as procs from '../room-procs.ts';
import { sampleOf } from '../room-health.ts';
const { relay } = require('./helpers.ts');

const MB = 1048576, GB = 1024 * MB, SEC = 1000, MIN = 60 * SEC;
const BTIME = Date.parse('2026-12-04T00:00:00Z') / 1000;
const BOOT = BTIME * 1000 + 60 * SEC;
const SOCKET = '/tmp/office-host-abc/host.sock';
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'uptime-'));

function proc(dir, pid, { comm, args, ppid, state, rssKb, hwmKb, cpuTicks, start, fds }: any) {
  const d = path.join(dir, String(pid));
  fs.mkdirSync(d, { recursive: true });
  const mem = state === 'Z' ? '' : 'VmHWM:\t' + (hwmKb || rssKb) + ' kB\nVmRSS:\t' + rssKb + ' kB\n';
  fs.writeFileSync(d + '/status', 'Name:\t' + comm + '\nState:\t' + (state || 'S') + ' (x)\nPPid:\t' + ppid + '\n' + mem);
  fs.writeFileSync(d + '/cmdline', state === 'Z' ? '' : (args || [comm]).join('\0') + '\0');
  fs.writeFileSync(d + '/stat', pid + ' (' + comm + ') ' + (state || 'S') + ' ' + ppid + ' 1 1 0 -1 0 0 0 0 0 ' + (cpuTicks || 0) + ' 0 0 0 20 0 1 0 ' + (start || 0) + ' 0 0\n');
  if (fds) { fs.mkdirSync(d + '/fd'); for (let i = 0; i < fds; i++) fs.writeFileSync(d + '/fd/' + i, ''); }
}
function fakeProc({ held = 7, zombies = 0, socket = SOCKET } = {}) {
  const dir = temp();
  fs.writeFileSync(dir + '/stat', 'cpu  1 2 3 4\nbtime ' + BTIME + '\n');
  fs.writeFileSync(dir + '/meminfo', 'MemTotal:       16777216 kB\n');
  proc(dir, 1, { comm: 'node', args: ['node', 'relay/supervisor.ts'], ppid: 0, rssKb: 50 * 1024, start: 6000 });
  proc(dir, 50, { comm: 'node', args: ['node', '/app/relay/session-host.ts', socket], ppid: 1, rssKb: 85 * 1024, hwmKb: 101 * 1024, cpuTicks: 36000, start: 7000, fds: 48 });
  for (let i = 0; i < held; i++) proc(dir, 100 + i, { comm: 'python3', args: ['python3', '/app/relay/pty-holder.py', path.dirname(socket) + '/h' + i + '.sock', '262144', 'python3', '/app/relay/pty-bridge.py', '80'], ppid: i % 2 ? 50 : 1, rssKb: 9 * 1024 });
  for (let i = 0; i < zombies; i++) proc(dir, 200 + i, { comm: 'claude', ppid: 50, state: 'Z' });
  proc(dir, 300, { comm: 'python3', args: ['python3', '/app/relay/pty-holder.py', '/tmp/office-host-other/h1.sock', '262144', 'python3', '/app/relay/pty-bridge.py', '80'], ppid: 1, rssKb: 9 * 1024 });
  proc(dir, 301, { comm: 'node', args: ['node', '/app/relay/session-host.ts', '/tmp/office-host-other/host.sock'], ppid: 2, rssKb: 40 * 1024 });
  return dir;
}

test('the container and the session host start from btime and the start of their process, in ticks of 10 ms', () => {
  const dir = fakeProc();
  assert.strictEqual(roomHost.bootOf(dir), BOOT);
  assert.strictEqual(roomHost.startOf(dir, 50), BTIME * 1000 + 70 * SEC);
  assert.strictEqual(roomHost.bootOf(temp()), null, 'a computer without /proc has no start');
});

test('the session host row reads its memory, peak, CPU time, files, live sessions and zombies from /proc, and only its own children count', () => {
  const dir = fakeProc({ held: 7, zombies: 2 });
  const h = roomHost.hostOf(dir, procs.readAll(dir), SOCKET);
  assert.deepStrictEqual(h, { pid: 50, startedAt: BTIME * 1000 + 70 * SEC, memoryKb: 85 * 1024, peakKb: 101 * 1024, cpuMs: 360 * SEC, openFiles: 48, held: 7, zombies: 2 });
  assert.strictEqual(roomHost.hostOf(dir, procs.readAll(dir), '/tmp/office-host-none/host.sock'), null, 'a host with another socket is not this relay\'s');
  assert.strictEqual(roomHost.hostOf(dir, procs.readAll(dir), '', 1).pid, 50, 'with no socket named, the host that is the relay\'s child');
  assert.strictEqual(roomHost.hostOf(dir, procs.readAll(dir), '', 999), null);
  assert.strictEqual(roomHost.hostOf(temp(), [], SOCKET), null);
});

test('a zombie is read but is no Claude session or program in the sample counts', () => {
  const dir = fakeProc({ zombies: 3 });
  const cg = temp();
  fs.writeFileSync(cg + '/memory.current', String(GB));
  const s = sampleOf(cg, dir, []);
  assert.strictEqual(s.claude, 0);
  assert.ok(procs.readAll(dir).filter((p) => p.state === 'Z').length === 3);
});

const live = { memoryKb: 85 * 1024, peakKb: 101 * 1024, cpuMs: 600 * SEC, openFiles: 48, held: 7, zombies: 0, startedAt: BOOT + 10 * SEC };
const input = (over?) => ({ boot: BOOT, relayStart: BOOT + MIN, host: live, versions: { relay: 3, host: 3 }, relaySessions: 7, socketAnswers: true, restore: { done: true, saved: 7, back: 7, failed: 0 }, ...over });

test('the row reads as the snapshot of 2026-12-06 and warns of nothing when the host and the relay agree', () => {
  const store = plan.blank();
  uptime.begin(store, BOOT);
  uptime.begin(store, BOOT + SEC);
  const v = uptime.view(store, input());
  assert.deepStrictEqual(v.host, { memoryMb: 85, peakMb: 101, cpuSeconds: 600, held: 7, relayHolds: 7, zombies: 0, openFiles: 48, socketAnswers: true, restore: { done: true, saved: 7, back: 7, failed: 0 }, warnings: [] });
  assert.deepStrictEqual(v.uptime, { containerSince: new Date(BOOT).toISOString(), hostSince: new Date(BOOT + 10 * SEC).toISOString(), relaySince: new Date(BOOT + MIN).toISOString(), reloads: 1, versions: { relay: 3, host: 3, differs: false }, warning: null });
});

test('versions that differ warn, and a host that has not answered yet does not', () => {
  const store = plan.blank();
  const v = uptime.view(store, input({ versions: { relay: 3, host: 2 } })).uptime;
  assert.strictEqual(v.versions.differs, true);
  assert.strictEqual(v.warning, 'The session host speaks version 2 of its messages and this relay speaks version 3. Stop and start the office to use the new host.');
  const wait = uptime.view(store, input({ versions: { relay: 3, host: null } })).uptime;
  assert.deepStrictEqual([wait.versions.differs, wait.warning], [false, null]);
});

test('a session count that differs between the host and the relay warns, as does a link that is closed', () => {
  const store = plan.blank();
  const row = uptime.view(store, input({ host: { ...live, held: 6 } })).host;
  assert.deepStrictEqual(row.warnings, ['The session host holds 6 sessions and the relay thinks it has 7.']);
  const shut = uptime.view(store, input({ socketAnswers: false })).host;
  assert.deepStrictEqual(shut.warnings, ['The relay has no open link to the session host.']);
  assert.strictEqual(uptime.view(store, input({ host: null })).host, null, 'no host running: no row');
});

const readings = (store, last, over) => plan.take(store, last, { used: 2 * GB, current: 2 * GB, limit: 8 * GB, oomKill: 0, max: 0, groups: [], ...over });

test('a restart is read as out of memory when the system killed programs just before the last reading', () => {
  const store = plan.blank();
  uptime.begin(store, BOOT);
  readings(store, BOOT + 60 * MIN, { oomKill: 0 });
  readings(store, BOOT + 61 * MIN, { oomKill: 197 });
  uptime.begin(store, BOOT + 62 * MIN);
  assert.deepStrictEqual(store.restarts, [{ at: BOOT + 62 * MIN, cause: 'oom' }]);
  assert.deepStrictEqual(store.run, { boot: BOOT + 62 * MIN, starts: 1, stopped: false });
});

test('a restart is read as out of memory when the last reading had the programs at 95% of the limit, and not at 94%', () => {
  const full = plan.blank();
  uptime.begin(full, BOOT);
  readings(full, BOOT + MIN, { used: 7.7 * GB });
  uptime.begin(full, BOOT + 2 * MIN + 5 * MIN);
  assert.strictEqual(full.restarts[0].cause, 'oom');
  const near = plan.blank();
  uptime.begin(near, BOOT);
  readings(near, BOOT + MIN, { used: 7.4 * GB });
  uptime.begin(near, BOOT + 10 * MIN);
  assert.strictEqual(near.restarts[0].cause, 'unknown');
});

test('a kill long before the last reading is not the cause, and a reading from an older run is none', () => {
  const store = plan.blank();
  uptime.begin(store, BOOT);
  readings(store, BOOT + MIN, { oomKill: 0 });
  readings(store, BOOT + 2 * MIN, { oomKill: 4 });
  readings(store, BOOT + 2 * MIN + 11 * MIN, { oomKill: 4 });
  uptime.begin(store, BOOT + 30 * MIN);
  assert.strictEqual(store.restarts[0].cause, 'unknown');
  const old = plan.blank();
  readings(old, BOOT - 10 * MIN, { used: 8 * GB });
  uptime.begin(old, BOOT);
  uptime.begin(old, BOOT + 60 * MIN);
  assert.strictEqual(old.restarts[0].cause, 'unknown', 'the 95% reading was before this run began');
});

test('a relay told to stop makes the next restart a person\'s, even with memory full, and the next start clears it', () => {
  const store = plan.blank();
  uptime.begin(store, BOOT);
  readings(store, BOOT + MIN, { used: 8 * GB });
  assert.strictEqual(uptime.stopping(store), true);
  assert.strictEqual(uptime.stopping(store), false, 'saved once');
  uptime.begin(store, BOOT + 20 * MIN);
  assert.strictEqual(store.restarts[0].cause, 'restart');
  assert.strictEqual(store.run.stopped, false);
  uptime.begin(store, BOOT + 20 * MIN + SEC);
  assert.strictEqual(store.restarts.length, 1, 'a reload in the same container is no restart');
  assert.strictEqual(store.run.starts, 2);
});

test('the first run is no restart, a boot time that moved by seconds is the same container, and only 20 restarts are kept', () => {
  const store = plan.blank();
  assert.strictEqual(uptime.begin(store, null), false);
  uptime.begin(store, BOOT);
  assert.deepStrictEqual(store.restarts, []);
  uptime.begin(store, BOOT + 90 * SEC);
  assert.strictEqual(store.run.boot, BOOT);
  for (let i = 1; i <= 25; i++) uptime.begin(store, BOOT + i * 60 * MIN);
  assert.strictEqual(store.restarts.length, 20);
  assert.strictEqual(store.restarts[19].at, BOOT + 25 * 60 * MIN);
  const v = uptime.view(store, input());
  assert.strictEqual(v.restarts[0].at, new Date(BOOT + 25 * 60 * MIN).toISOString(), 'newest first');
});

test('the run and the restarts are kept in the store file, and a damaged one reads as none', () => {
  const store = plan.blank();
  uptime.begin(store, BOOT);
  uptime.begin(store, BOOT + 60 * MIN);
  assert.deepStrictEqual(plan.shape(JSON.parse(JSON.stringify(store))), store);
  const bad = plan.shape({ points: [], run: { boot: 'x', starts: 2 }, restarts: [{ at: 1, cause: 'fire' }, null, { at: 2, cause: 'oom' }] });
  assert.strictEqual(bad.run, null);
  assert.deepStrictEqual(bad.restarts, [{ at: 2, cause: 'oom' }]);
});

test('the route answers uptime, the live session host row and a restart read as out of memory, from the relay\'s own /proc and a made-up state', async (t) => {
  const home = fs.realpathSync(temp()), state = path.join(home, '.office-world'), now = Date.now(), boot = roomHost.bootOf('/proc');
  fs.mkdirSync(state, { recursive: true });
  const rows = [[now - 40 * SEC, 2 * GB, 2 * GB, 8 * GB, 0, 0, 0, 0, 0, 0], [now - 30 * SEC, 2 * GB, 2 * GB, 8 * GB, 197, 0, 0, 0, 0, 0]];
  fs.writeFileSync(path.join(state, 'health.json'), JSON.stringify({ points: rows, groups: [], peak: null, run: { boot: boot - 3600 * SEC, starts: 4, stopped: false }, restarts: [] }));
  const cg = temp();
  for (const [n, v] of Object.entries({ 'memory.current': String(2 * GB), 'memory.max': String(8 * GB), 'memory.events': 'max 0\noom_kill 0\n' })) fs.writeFileSync(path.join(cg, n), v);
  const R = await relay({ RELAY_CGROUP_DIR: cg }, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const h = (await R.call('GET', '/metrics?range=1d')).body.health;
  assert.deepStrictEqual(h.restarts, [{ at: new Date(boot).toISOString(), cause: 'oom' }]);
  assert.strictEqual(h.uptime.containerSince, new Date(boot).toISOString());
  assert.strictEqual(h.uptime.reloads, 0);
  assert.deepStrictEqual(h.uptime.versions, { relay: require('../session-host.ts').VERSION, host: require('../session-host.ts').VERSION, differs: false });
  assert.ok(h.uptime.hostSince, 'the host the supervisor started is found in /proc');
  assert.strictEqual(h.host.socketAnswers, true);
  assert.strictEqual(h.host.held, h.host.relayHolds);
  assert.ok(h.host.memoryMb > 0 && h.host.openFiles > 0 && h.host.restore.done);
  assert.deepStrictEqual(h.host.warnings, []);
});
