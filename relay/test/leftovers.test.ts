// Stopping what a done task left running (relay/leftovers.ts, relay/leftovers-watch.ts), with real processes: a node
// process that runs in a done task's checkout is stopped, and one in an open task's checkout is not.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
const { until, withoutRoom } = require('./helpers.ts');
const leftovers = require('../leftovers.ts');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const idle = (cwd) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd, stdio: 'ignore' });
const dirs = [], kids = [];
const folder = (name) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-leftovers-' + name + '-'))); dirs.push(d); return d; };
const start = (cwd) => { const c = idle(cwd); kids.push(c); return c; };
test.after(() => { for (const c of kids) c.kill('SIGKILL'); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

test('stop ends the processes and only them', async () => {
  const dirA = folder('a'), a = start(dirA), b = start(folder('b'));
  const plan = await until(async () => { const p = await leftovers.planFor([{ id: 'a', folder: dirA, done: true }]); return p.length && p; }, 'the process to show its folder');
  assert.deepStrictEqual(plan[0].pids, [a.pid]);
  await leftovers.stop(plan[0].pids);
  await until(() => !alive(a.pid), 'the done task\'s process to end');
  assert.ok(alive(b.pid), 'the process in the other folder still runs');
});

test('stopIn stops a process in the folder, as Clean up does', async () => {
  const dir = folder('c'), c = start(dir);
  await until(() => leftovers.planFor([{ id: 'c', folder: dir, done: true }]).then((p) => p.length), 'the process to show its folder');
  assert.strictEqual(await leftovers.stopIn(dir), 1);
  await until(() => !alive(c.pid), 'the process to end');
});

test('a process that ignores SIGTERM is killed once the limit passes', async () => {
  const dir = folder('d');
  const stubborn = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); process.stdout.write("ready"); setInterval(() => {}, 1000)'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
  kids.push(stubborn);
  await new Promise<any>((resolve) => stubborn.stdout.once('data', resolve));
  await leftovers.stop([stubborn.pid], 300);
  await until(() => !alive(stubborn.pid), 'the process to be killed');
});

test('the sweep stops a done task\'s leftover relay, keeps an open task\'s, and counts the stop for Metrics', { timeout: 30000 }, async () => {
  const home = folder('home'), done = folder('done'), open = folder('open');
  const task = (id, state, worktree) => ({ id, state, worktree, repo: home, title: id, history: [] });
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify({ t: [task('d1', 'done', done), task('o1', 'building', open)] }));
  const gone = start(done), kept = start(open);
  await until(() => leftovers.planFor([{ id: 'x', folder: done, done: true }]).then((p) => p.length), 'the process to show its folder');
  const script = 'const w = require(process.argv[1]); w.sweepNow().then((n) => { process.stdout.write("\\nRESULT " + n + " " + JSON.stringify(require(process.argv[2]).inputOf("t", "7d", Date.now()).leftovers), () => process.exit(0)); });';
  const env = { ...withoutRoom(process.env), HOME: home, RELAY_STATE_DIR: home, RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_METRICS_FILE: path.join(home, 'metrics.json') };
  const r = spawnSync(process.execPath, ['-e', script, path.join(import.meta.dirname, '..', 'leftovers-watch.ts'), path.join(import.meta.dirname, '..', 'metrics.js')], { env, encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const [, n, json] = r.stdout.match(/\nRESULT (\d+) (.*)$/);
  const counted = JSON.parse(json);
  assert.strictEqual(n, '1');
  assert.strictEqual(counted.length, 1);
  assert.strictEqual(counted[0].count, 1);
  await until(() => !alive(gone.pid), 'the done task\'s process to end');
  assert.ok(alive(kept.pid), 'the open task\'s process still runs');
});
