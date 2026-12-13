// The room-wide browser budget and the clean-up of a file's processes (T-1226). A full browser run once
// started 6 Chromiums at a time, two Devs ran it together, and the kernel killed 197 Chromes and 14 sessions.
// These tests use a folder of their own, not the shared one, and run files as separate processes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync } from 'child_process';
const { slots } = require('./slots.js');
const budget = require('./browser/budget.js');
const { until, removeDir } = require('./helpers.ts');

const tempDir = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'office-budget-')); t.after(() => removeDir(d)); return d; };
const runEnv = (extra) => { const env = { ...process.env, ...extra }; delete env.NODE_TEST_CONTEXT; return env; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };

// A browser file that takes its slot as page.js does, says so, and ends when told on its input.
function browserFile(dir) {
  const code = "const b = require(" + JSON.stringify(path.join(import.meta.dirname, 'browser', 'budget.js')) + ");"
    + "b.hold(); b.hold(); console.log('running'); process.stdin.once('data', () => process.exit(0));";
  const child = spawn(process.execPath, ['-e', code], { env: runEnv({ BROWSER_SLOTS: '4', BROWSER_SLOTS_DIR: dir }), stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  return { child, out: () => out, finish: () => child.stdin.write('go\n'), ended: new Promise<any>((r) => child.once('exit', r)) };
}

test('with every browser slot taken, a fifth file says it waits, and runs once a slot is free', async (t) => {
  const dir = tempDir(t);
  const files = [1, 2, 3, 4].map(() => browserFile(dir));
  t.after(() => files.forEach((f) => f.child.kill('SIGKILL')));
  for (const f of files) await until(() => /running/.test(f.out()), 'a file to take a slot');
  const fifth = browserFile(dir);
  t.after(() => fifth.child.kill('SIGKILL'));
  await until(() => /Waiting for a browser slot in this room \(since \d\d:\d\d:\d\d UTC\)/.test(fifth.out()), 'the fifth file to say it waits');
  assert.doesNotMatch(fifth.out(), /running/, 'it does not run while the four hold their slots');
  assert.strictEqual(fs.readdirSync(dir).filter((f) => f.startsWith('slot-')).length, 4, 'four slots, no more');
  files[0].finish();
  await until(() => /running/.test(fifth.out()), 'the fifth file to run after a slot frees');
  for (const f of [...files.slice(1), fifth]) { f.finish(); await f.ended; }
  await files[0].ended;
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.startsWith('slot-')), [], 'every slot is given back');
});

test('a browser slot whose process is gone is taken back', async (t) => {
  const dir = tempDir(t);
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  for (let n = 0; n < 4; n++) fs.writeFileSync(path.join(dir, 'slot-' + n), dead.stdout);
  const file = browserFile(dir);
  t.after(() => file.child.kill('SIGKILL'));
  await until(() => /running/.test(file.out()), 'the file to take a slot from a process that is gone');
  assert.doesNotMatch(file.out(), /Waiting/, 'it did not wait');
  file.finish(); await file.ended;
});

test('a file stopped with SIGTERM gives its slot back and ends by the signal\'s code', async (t) => {
  const dir = tempDir(t);
  const file = browserFile(dir);
  t.after(() => file.child.kill('SIGKILL'));
  await until(() => /running/.test(file.out()), 'the file to take a slot');
  file.child.kill('SIGTERM');
  assert.strictEqual(await file.ended, 143);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.startsWith('slot-')), [], 'no slot is left held');
});

test('a file that holds twice takes one slot', async (t) => {
  const dir = tempDir(t);
  const file = browserFile(dir);
  t.after(() => file.child.kill('SIGKILL'));
  await until(() => /running/.test(file.out()), 'the file to take its slot');
  assert.strictEqual(fs.readdirSync(dir).filter((f) => f.startsWith('slot-')).length, 1);
  file.finish(); await file.ended;
});

test('the budget is 4 in the room, and nothing outside it or in CI', () => {
  assert.strictEqual(budget.sizeOf({ OFFICE_HOOK_URL: 'http://127.0.0.1:1/hook' }), 4);
  assert.strictEqual(budget.sizeOf({}), 0, 'no room, no limit');
  assert.strictEqual(budget.sizeOf({ OFFICE_HOOK_URL: 'x', CI: 'true' }), 0, 'CI keeps no limit');
  assert.strictEqual(budget.sizeOf({ OFFICE_HOOK_URL: 'x', BROWSER_SLOTS: '2' }), 2);
  assert.strictEqual(budget.sizeOf({ BROWSER_SLOTS: '0', OFFICE_HOOK_URL: 'x' }), 0, '0 turns it off');
  assert.strictEqual(budget.sizeOf({ OFFICE_HOOK_URL: 'x', BROWSER_SLOTS: 'many' }), 4, 'a value that is not a whole number counts as the default');
});

test('in the room a run of only browser files uses 3 at a time, unless TEST_JOBS is set; CI keeps its own', () => {
  const room = { OFFICE_HOOK_URL: 'x' };
  assert.strictEqual(budget.jobsOf(room, true), 3);
  assert.strictEqual(budget.jobsOf(room, false), 6, 'a run of other files keeps 6');
  assert.strictEqual(budget.jobsOf({ ...room, TEST_JOBS: '5' }, true), 5);
  assert.strictEqual(budget.jobsOf({}, true), 6, 'outside the room it stays 6');
  assert.strictEqual(budget.jobsOf({ CI: 'true', OFFICE_HOOK_URL: 'x', TEST_JOBS: '8' }, true), 8);
});

test('a file that ends leaving a process in its group leaves nothing running, and passes', async (t) => {
  const dir = tempDir(t);
  const pidFile = path.join(dir, 'pid');
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'run.js'), path.join(import.meta.dirname, 'left.fixture.ts')],
    { env: runEnv({ TEST_SLOTS: '0', HANG_PID_FILE: pidFile }), encoding: 'utf8', timeout: 60000 });
  t.after(() => { try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch (e) { /* gone */ } });
  assert.strictEqual(r.status, 0, 'the run passes: ' + r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /still held its output/, 'it did not fail as a file whose output a process holds');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  await until(() => !alive(pid), 'the process the file left to be stopped');
});

test('a run that is stopped partway leaves no process of its files running', async (t) => {
  const dir = tempDir(t);
  const pidFile = path.join(dir, 'pid');
  const run = spawn(process.execPath, [path.join(import.meta.dirname, 'run.js'), path.join(import.meta.dirname, 'hang.fixture.ts')],
    { env: runEnv({ TEST_SLOTS: '0', HANG_PID_FILE: pidFile, TEST_FILE_SECONDS: '300' }), stdio: 'ignore' });
  t.after(() => { run.kill('SIGKILL'); try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch (e) { /* gone */ } });
  await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8') !== '', 'the file to start its child');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(alive(pid));
  const ended = new Promise<any>((r) => run.once('exit', r));
  run.kill('SIGTERM');
  await ended;
  await until(() => !alive(pid), 'the run\'s stop to stop the file\'s child');
});

test('loading the browser test helper takes a slot in the room, and takes none outside it', async (t) => {
  const dir = tempDir(t);
  const code = "require(" + JSON.stringify(path.join(import.meta.dirname, 'browser', 'page.ts')) + "); console.log(require('fs').readdirSync(process.env.BROWSER_SLOTS_DIR).filter((f) => f.startsWith('slot-')).length);";
  const run = (env) => spawnSync(process.execPath, ['-e', code], { env: runEnv({ BROWSER_SLOTS_DIR: dir, ...env }), encoding: 'utf8' });
  assert.strictEqual(run({ OFFICE_HOOK_URL: 'http://127.0.0.1:1/hook', CI: '', BROWSER_SLOTS: '' }).stdout.trim(), '1', 'in the room it holds a slot');
  assert.strictEqual(run({ OFFICE_HOOK_URL: '', BROWSER_SLOTS: '' }).stdout.trim(), '0', 'outside the room it holds none');
});

test('a file that waits for a slot is not stopped by its time limit while it waits, and the limit starts when it takes the slot', async (t) => {
  const dir = tempDir(t);
  const holders = [slots({ dir, size: 1 })];
  t.after(() => holders.forEach((h) => h.close()));
  const give = await holders[0].take();
  const run = spawn(process.execPath, [path.join(import.meta.dirname, 'run.js'), path.join(import.meta.dirname, 'slow-slot.fixture.ts')],
    { env: runEnv({ TEST_SLOTS: '0', BROWSER_SLOTS: '1', BROWSER_SLOTS_DIR: dir, TEST_FILE_SECONDS: '1' }), stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => run.kill('SIGKILL'));
  let out = '';
  run.stdout.on('data', (d) => { out += d; }); run.stderr.on('data', (d) => { out += d; });
  await until(() => fs.readdirSync(dir).some((f) => f.startsWith('wait-')), 'the file to wait for the slot');
  await new Promise<any>((r) => setTimeout(r, 2500));
  assert.doesNotMatch(out, /did not end within/, 'its limit of 1 second does not run while it waits');
  give();
  const code = await new Promise<any>((r) => run.once('exit', r));
  assert.strictEqual(code, 0, out);
  assert.match(out, /Took a browser slot in this room/);
});
