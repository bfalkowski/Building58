// The Health floor of Metrics: the sample read from made-up /sys/fs/cgroup and /proc folders
// (relay/room-health.ts, relay/room-procs.ts), the numbers made from it (relay/health-plan.ts), the Needs you
// item for memory (relay/needs-you-plan.ts), and the route on a real relay.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as plan from '../health-plan.ts';
import { sampleOf } from '../room-health.ts';
import * as needs from '../needs-you-plan.ts';
const { relay } = require('./helpers.ts');

const MB = 1048576, GB = 1024 * MB, SEC = 1000, MIN = 60 * SEC;
const T0 = Date.parse('2026-12-06T10:00:00Z');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'health-'));

function cgroup(over?) {
  const dir = temp(), f = { 'memory.current': String(7 * GB), 'memory.max': String(8 * GB), 'memory.peak': String(8 * GB), 'memory.stat': 'anon ' + 2 * GB + '\nfile ' + 5 * GB + '\n', 'memory.events': 'low 0\nhigh 0\nmax 12\noom 0\noom_kill 0\n', ...over };
  for (const [n, t] of Object.entries<any>(f)) fs.writeFileSync(path.join(dir, n), t);
  return dir;
}
function proc(dir, pid, { comm, args, cwd, rssKb }: any) {
  const d = path.join(dir, String(pid));
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(d + '/status', 'Name:\t' + comm + '\nVmRSS:\t' + rssKb + ' kB\n');
  fs.writeFileSync(d + '/cmdline', (args || [comm]).join('\0') + '\0');
  if (cwd) fs.symlinkSync(cwd, d + '/cwd');
}
function fakeProc() {
  const dir = temp(), open = path.join(dir, 'work/open'), done = path.join(dir, 'work/done');
  fs.mkdirSync(open, { recursive: true });
  fs.mkdirSync(done, { recursive: true });
  proc(dir, 10, { comm: 'claude', rssKb: 300 * 1024, cwd: open });
  proc(dir, 11, { comm: 'node', args: ['node', '/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js'], rssKb: 200 * 1024, cwd: open });
  for (let i = 0; i < 3; i++) proc(dir, 20 + i, { comm: 'chrome-headless-s', args: ['/x/chrome-headless-shell', '--headless'], rssKb: 100 * 1024, cwd: '/' });
  proc(dir, 30, { comm: 'node', args: ['node', 'relay/server.ts'], rssKb: 90 * 1024, cwd: path.join(open, 'relay') });
  proc(dir, 31, { comm: 'node', args: ['node', 'relay/server.ts'], rssKb: 80 * 1024, cwd: done });
  proc(dir, 32, { comm: 'node', args: ['node', 'relay/server.ts'], rssKb: 70 * 1024, cwd: done + ' (deleted)' });
  proc(dir, 33, { comm: 'node', args: ['node', 'x.js'], rssKb: 10 * 1024, cwd: '/srv' });
  proc(dir, 40, { comm: 'bash', rssKb: 5 * 1024, cwd: '/' });
  fs.mkdirSync(path.join(dir, 'self'));
  fs.writeFileSync(path.join(dir, 'meminfo'), 'MemTotal:       16777216 kB\n');
  return { dir, checkouts: [{ id: 'T-open', folder: open, done: false }, { id: 'T-done', folder: done, done: true }] };
}

test('the sample counts Claude sessions, Chrome, and node in task checkouts, with those of a done task, from /proc', () => {
  const { dir, checkouts } = fakeProc();
  const s = sampleOf(cgroup(), dir, checkouts);
  assert.deepStrictEqual([s.claude, s.chrome, s.node, s.nodeDone], [2, 3, 3, 2]);
  assert.deepStrictEqual(s.groups.map((g) => [g.name, g.count, g.mb]), [
    ['Claude sessions', 2, 500], ['Chrome', 3, 300], ['node in the checkout of T-done (done)', 2, 150], ['node in the checkout of T-open', 1, 90], ['node', 1, 10],
  ]);
});

test('a relay on Bun in a task checkout counts as node there, as a relay on Node does', () => {
  const { dir, checkouts } = fakeProc();
  proc(dir, 34, { comm: 'bun', args: ['bun', 'relay/server.ts'], rssKb: 60 * 1024, cwd: checkouts[1].folder });
  const s = sampleOf(cgroup(), dir, checkouts);
  assert.deepStrictEqual([s.node, s.nodeDone], [4, 3]);
  assert.deepStrictEqual(s.groups.find((g) => g.name === 'node in the checkout of T-done (done)'), { name: 'node in the checkout of T-done (done)', count: 3, mb: 210 });
});

test('the sample takes program memory (anon) as used, and the cgroup\'s own peak, limit and counters', () => {
  const { dir } = fakeProc();
  const s = sampleOf(cgroup(), dir, []);
  assert.deepStrictEqual([s.used, s.current, s.limit, s.peak, s.oomKill, s.max], [2 * GB, 7 * GB, 8 * GB, 8 * GB, 0, 12]);
  const bare = sampleOf(cgroup({ 'memory.stat': '', 'memory.max': 'max\n', 'memory.peak': '' }), dir, []);
  assert.deepStrictEqual([bare.used, bare.limit, bare.peak], [7 * GB, 16 * GB, null], 'no anon: current is used; no limit: the machine\'s memory');
  assert.strictEqual(sampleOf(temp(), dir, []), null, 'no cgroup memory files, no sample');
});

const point = (store, at, over) => plan.take(store, at, { used: 1 * GB, current: 1 * GB, limit: 8 * GB, oomKill: 0, max: 0, claude: 1, chrome: 0, node: 0, nodeDone: 0, groups: [], ...over });
const high = { used: 7 * GB };

test('memory at 85% of the limit for 5 minutes in a row is high; it is not before, and it clears when memory falls', () => {
  const store = plan.blank();
  for (let i = 0; i < 10; i++) point(store, T0 + i * 30 * SEC, high);
  assert.strictEqual(plan.highOf(store, T0 + 9 * 30 * SEC), null, '4.5 minutes is not enough');
  point(store, T0 + 10 * 30 * SEC, high);
  assert.deepStrictEqual(plan.highOf(store, T0 + 10 * 30 * SEC), { since: T0, percent: 88 });
  point(store, T0 + 11 * 30 * SEC, { used: 6 * GB });
  assert.strictEqual(plan.highOf(store, T0 + 11 * 30 * SEC), null, 'one sample below 85% clears it');
  point(store, T0 + 12 * 30 * SEC, high);
  assert.strictEqual(plan.highOf(store, T0 + 12 * 30 * SEC), null, 'the run starts again');
});

test('file cache does not make memory high: only what the programs hold counts', () => {
  const store = plan.blank();
  for (let i = 0; i <= 20; i++) point(store, T0 + i * 30 * SEC, { used: 2 * GB, current: 8 * GB });
  assert.strictEqual(plan.highOf(store, T0 + 20 * 30 * SEC), null);
});

test('a gap in the samples ends the run, and a sampler that stopped clears the item', () => {
  const store = plan.blank();
  for (let i = 0; i <= 10; i++) point(store, T0 + i * 30 * SEC, high);
  point(store, T0 + 10 * 30 * SEC + 5 * MIN, high);
  assert.strictEqual(plan.highOf(store, T0 + 10 * 30 * SEC + 5 * MIN), null, 'the run began again after the gap');
  const stale = plan.blank();
  for (let i = 0; i <= 10; i++) point(stale, T0 + i * 30 * SEC, high);
  assert.ok(plan.highOf(stale, T0 + 5 * MIN));
  assert.strictEqual(plan.highOf(stale, T0 + 5 * MIN + 2 * MIN), null);
});

test('limit hits and killed programs are counted per hour from the counters, and a counter that restarts counts its new value', () => {
  const store = plan.blank(), H = T0;
  point(store, H, { max: 100, oomKill: 3 });
  point(store, H + 30 * SEC, { max: 110, oomKill: 3 });
  point(store, H + 60 * MIN, { max: 112, oomKill: 4 });
  point(store, H + 61 * MIN, { max: 5, oomKill: 0 });
  const e = plan.build(store, H + 2 * 60 * MIN, { days: 1, bucket: 5 * MIN }).memory.events;
  assert.deepStrictEqual(e.map((x) => [x.at, x.limitHits, x.oomKills]), [['2026-12-06T10:00:00.000Z', 10, 0], ['2026-12-06T11:00:00.000Z', 7, 1]]);
  assert.deepStrictEqual(plan.killsOf(store, H), [H + 60 * MIN]);
  assert.deepStrictEqual(plan.killsOf(store, H + 61 * MIN), [], 'only the kills since the time asked');
});

test('the answer holds memory in MB, the peak, the highest process counts of each bucket, and the groups', () => {
  const store = plan.blank();
  point(store, T0, { used: 2 * GB, current: 6 * GB, peak: 8 * GB, chrome: 4, node: 1, nodeDone: 1 });
  point(store, T0 + 30 * SEC, { used: 4 * GB, current: 6 * GB, peak: 8 * GB, chrome: 9, node: 2, nodeDone: 1, groups: [{ name: 'Chrome', count: 9, mb: 900 }] });
  const h = plan.build(store, T0 + MIN, { days: 1, bucket: 5 * MIN });
  assert.deepStrictEqual(h.memory.points, [{ at: '2026-12-06T10:00:00.000Z', usedMb: 3072, currentMb: 6144, limitMb: 8192 }]);
  assert.strictEqual(h.memory.peakMb, 8192);
  assert.deepStrictEqual(h.processes.points, [{ at: '2026-12-06T10:00:00.000Z', claude: 1, chrome: 9, node: 2, nodeDone: 1 }]);
  assert.deepStrictEqual(h.groups, [{ name: 'Chrome', count: 9, mb: 900 }]);
  assert.strictEqual(h.high, null);
});

test('points older than 14 days are dropped, and a damaged file reads as empty', () => {
  const store = plan.blank();
  point(store, T0, {});
  point(store, T0 + 14 * 24 * 60 * MIN + SEC, {});
  assert.strictEqual(store.points.length, 1);
  assert.deepStrictEqual(plan.shape('nonsense'), plan.blank());
  assert.deepStrictEqual(plan.shape({ points: [[1, 2], 'x', null] }).points, [[1, 2]]);
});

const groups = [{ name: 'Chrome', count: 197, mb: 2100 }, { name: 'Claude sessions', count: 14, mb: 900 }];
test('Needs you shows one memory item with the top groups: for 5 minutes at 85%, and for a killed program, which wins', () => {
  const list = (input) => needs.listOf(input).filter((i) => i.kind === 'oom');
  const hi = list({ memory: { high: { since: T0, percent: 90 }, groups, now: T0 + 6 * MIN } });
  assert.strictEqual(hi.length, 1);
  assert.strictEqual(hi[0].id, 'memory|' + T0);
  assert.strictEqual(hi[0].line, 'Memory has stayed at 85% of the limit or more for 6 minutes, now 90%. Stop what you do not need before the system kills programs. Most memory: Chrome 2100 MB in 197 processes, Claude sessions 900 MB in 14 processes. See Health on the Metrics page.');
  const both = list({ oomKills: [T0], memory: { high: { since: T0, percent: 90 }, groups, now: T0 + 6 * MIN } });
  assert.strictEqual(both.length, 1);
  assert.strictEqual(both[0].id, 'oom|' + T0);
  assert.match(both[0].line, /killed a program for lack of memory, last seen at 2026-12-06 10:00 UTC\. Most memory: Chrome 2100 MB in 197 processes/);
  assert.deepStrictEqual(list({ memory: { high: null, groups, now: T0 } }), [], 'memory below 85%: no item');
});

test('the route answers health, and Needs you shows the memory item from made-up cgroup and /proc folders', async (t) => {
  const home = fs.realpathSync(temp()), now = Date.now(), state = path.join(home, '.office-world');
  fs.mkdirSync(state, { recursive: true });
  const rows = [];
  for (let i = 12; i >= 1; i--) rows.push([now - i * 30 * SEC, 7 * GB, 7 * GB, 8 * GB, 0, 0, 1, 0, 0, 0]);
  fs.writeFileSync(path.join(state, 'health.json'), JSON.stringify({ points: rows, groups: [], peak: 8 * GB }));
  const cg = cgroup({ 'memory.stat': 'anon ' + 7 * GB + '\nfile 0\n' }), { dir } = fakeProc();
  const R = await relay({ RELAY_CGROUP_DIR: cg, RELAY_PROC_DIR: dir }, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const got = (await R.call('GET', '/metrics?range=1d')).body.health;
  assert.ok(got.memory.points.length >= 1);
  assert.strictEqual(got.high.percent, 88);
  assert.strictEqual(got.groups[0].name, 'Claude sessions');
  const item = (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'oom');
  assert.match(item.line, /^Memory has stayed at 85% of the limit or more for \d+ minutes, now 88%\./);
  assert.match(item.line, /Most memory: Claude sessions/);
});
