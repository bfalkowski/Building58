// The end check of bun run test (ticket 2163): a run fails when a process a test started is still alive after its file ended, and stops it.
// A relay a test left running once spent 26 hours at 92 percent of a core.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync } from 'child_process';
import { survivors } from './leaks.ts';
const { removeDir, until } = require('./helpers.ts');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const run = (extra) => {
  const env: Record<string, any> = { ...process.env, TEST_SLOTS: '0', ...extra };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [path.join(import.meta.dirname, 'run.js'), path.join(import.meta.dirname, 'leak.fixture.ts')], { env, encoding: 'utf8', timeout: 90000 });
};

test('the run fails and stops a process a test left alive, and passes when a test left none', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-leak-'));
  const pidFile = path.join(dir, 'pid');
  const kill = () => { try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch (e) { /* gone, or never started */ } };
  try {
    const clean = run({});
    assert.strictEqual(clean.status, 0, 'a file that leaves nothing passes: ' + clean.stdout + clean.stderr);
    assert.doesNotMatch(clean.stdout, /LEAK/);
    const r = run({ LEAK_PID_FILE: pidFile });
    assert.strictEqual(r.status, 1, 'the run fails: ' + r.stdout + r.stderr);
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.match(r.stdout, new RegExp('# LEAK: 1 process a test started still ran when the run ended.*' + pid));
    assert.match(r.stdout, /failed: leaked processes/);
    await until(() => !alive(pid), 'the run to stop what the test left');
  } finally { kill(); removeDir(dir); }
});

test('survivors finds a process by the run id in its environment, even in a session of its own, and not another run\'s', async () => {
  const id = 'leaks-test-' + process.pid;
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, TEST_RUN_ID: id }, stdio: 'ignore', detached: true });
  child.unref();
  try {
    assert.deepStrictEqual(survivors(id).map((x) => x.pid), [child.pid]);
    assert.deepStrictEqual(survivors(id + '-other'), []);
  } finally { child.kill('SIGKILL'); }
  await until(() => survivors(id).length === 0, 'a killed process to stop counting');
});
