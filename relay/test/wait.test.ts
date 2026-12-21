// A Dev waits for a command with relay/wait.ts, which always ends, and the Dev's brief names it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-wait-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const tasks = require('../tasks.ts');

const WAIT = path.join(import.meta.dirname, '..', 'wait.ts');
const run = (args) => spawnSync(process.execPath, [WAIT, ...args], { encoding: 'utf8', timeout: 20000 });

test('the Dev brief names wait.ts and the limit, and no loop on a log line', () => {
  const text = tasks.briefing({ title: 'T', worktree: home, branch: 'task/t', base: 'main', ticket: '1' }).rules;
  assert.ok(text.includes('bun ' + WAIT + ' --limit'), 'the brief names wait.ts with --limit');
  assert.match(text, /Never loop on a log line/);
});

test('wait.js passes the output and the exit code of a command that ends', () => {
  const r = run(['--limit', '10', '--', process.execPath, '-e', 'console.log("hi"); process.exit(3)']);
  assert.strictEqual(r.stdout, 'hi\n');
  assert.strictEqual(r.status, 3);
});

const GRANDCHILD = 'const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"inherit"});console.log("ready");setInterval(()=>{},1000)';

// The grandchild shares the output pipe, so the pipe closes only when every process that holds it is gone.
function start(args) {
  const child = spawn(process.execPath, [WAIT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  const ready = new Promise<void>((resolve) => child.stdout.on('data', (d) => { out += d; if (out.includes('ready')) resolve(); }));
  child.stderr.on('data', (d) => { err += d; });
  const closed = new Promise<any>((resolve) => child.on('close', (status) => resolve({ status, err })));
  return { child, ready, closed };
}
async function within(promise, what) {
  let timer;
  const late = new Promise<any>((resolve, reject) => { timer = setTimeout(() => reject(new Error(what + ' did not happen in 20 seconds')), 20000); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
}

test('wait.js ends a command that never ends, with its children, and exits 124', async () => {
  const run = start(['--limit', '3', '--', process.execPath, '-e', GRANDCHILD]);
  const done = await within(run.closed, 'the output pipe closing');
  assert.strictEqual(done.status, 124);
  assert.match(done.err, /ended it after 3 seconds/);
});

test('wait.js ends the command and its children when it gets SIGTERM, and exits 143', async () => {
  const run = start(['--limit', '600', '--', process.execPath, '-e', GRANDCHILD]);
  await within(run.ready, 'the command starting');
  run.child.kill('SIGTERM');
  const done = await within(run.closed, 'the output pipe closing');
  assert.strictEqual(done.status, 143);
});

test('wait.js refuses a call with no limit, a bad limit, a limit too large, or no command', () => {
  assert.strictEqual(run(['--', 'true']).status, 2);
  assert.strictEqual(run(['--limit', '5']).status, 2);
  assert.strictEqual(run(['--limit', '--', 'true']).status, 2);
  assert.strictEqual(run(['--limit', 'soon', '--', 'true']).status, 2);
  assert.strictEqual(run(['--limit', '0', '--', 'true']).status, 2);
  assert.strictEqual(run(['--limit', 'Infinity', '--', 'true']).status, 2);
  const huge = run(['--limit', '99999999', '--', 'true']);
  assert.strictEqual(huge.status, 2, 'a limit above a day would overflow the timer');
  assert.ok(!/TimeoutOverflowWarning/.test(huge.stderr));
});

test('wait.js exits 127 for a command that does not exist, and 128 plus the signal for a command a signal ended', () => {
  const missing = run(['--limit', '10', '--', 'office-no-such-command-836']);
  assert.strictEqual(missing.status, 127);
  assert.match(missing.stderr, /could not run it/);
  assert.strictEqual(run(['--limit', '10', '--', process.execPath, '-e', 'process.kill(process.pid, "SIGKILL")']).status, 137);
});
