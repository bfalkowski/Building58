#!/usr/bin/env bun
// Runs every test file (.test.js, .test.ts or .test.mts), or only the files named after it, several at once, each under
// bun test in a process of its own (ticket 1386). Most tests start a relay
// and wait on its timers, so they wait far more than they compute. A runner alone runs one file
// fewer than the cores at a time, which is one at a time on CI's two cores, and the suite took 10
// minutes there. TEST_JOBS sets how many run at once (6). Each file's output is printed whole once it ends.
// bun test's --timeout ends a test, not the file:
// a relay or other child that no cleanup stopped keeps the file running after its last test. So each
// file also has a time limit of its own, TEST_FILE_SECONDS (600). A file still running then is stopped
// with everything it started, and fails with a message that says so, and the run goes on (T-184).
// When a file ends, passes or fails, or the run is stopped with Ctrl-C, SIGTERM or SIGHUP, the run kills
// the file's whole group at once, so no Chromium outlives its file (T-1226). That also ends what a file
// left behind in its group before the held-output check below can see it. Only a process in a group of
// its own still fails that check.
// Each file is told TEST_LOAD, the files run per core rounded up, and until (relay/test/helpers.ts) lengthens its limit by it, and so do the per-test timeout and the file's time limit (T-2303).
// Browser files share the room's 4 browser slots (relay/test/browser/budget.js), which run.js tells each
// file about as BROWSER_SLOTS. In the room a run of only browser files uses 3 files at a time, not 6,
// unless TEST_JOBS says otherwise, so two runs together fit in the 4 slots. A file that waits for a slot
// says so in its output, and its time limit does not run while it waits, and starts over when it takes
// the slot, so a busy room never fails a file for its wait.
// With TEST_CLOCK_SHIFT_DAYS set, the real clock of each file reads that many days ahead (relay/test/clock-shift.js, ticket 2027).
// Each file runs as bun test <file>, one file to a process, so the file's own process is the child here.
// A runner of many files waits for every process that holds its child's output, so a file that left one running
// in a group of its own (as the session host is) never ended, and its time limit stopped only the
// group. Now a file whose process has ended, but whose output something still holds after
// HELD_SECONDS (5), fails with a message that says so, and the run goes on (T-170).
// Each file runs with its own empty HOME, removed when it ends, and without the room settings of
// the session that runs the tests (OFFICE_*, RELAY_*, CLAUDE_CODE_*, PORT, HOST). Some tests load relay modules in their
// own process, and those keep their files under ~/.office-world, so with your HOME they would read
// your room's files and fight every other checkout that runs the tests at the same time.
// A run that is killed leaves its files in groups of their own, so each file loads relay/test/orphan-guard.js,
// which kills the file's group once its parent is no longer this run. Before it, a killed run left files running
// with their relays, and a done task's checkout held 140 processes and 2.7 GiB (T-1191).
// Every run on this computer shares TEST_SLOTS test slots, one for each core by default, so at most that many files run at once
// across all checkouts (relay/test/slots.js). Four Devs once ran the suite together, 24 files at a time,
// and the runs took 20 minutes instead of 6, with files failing on the slow machine (T-351). A run
// that must wait says so once, and when slots free, the run that started first goes first. TEST_SLOTS=0
// turns the limit off, and a value that is not a whole number counts as the default. Test files of
// other repos that sessions of the room run take the same slots, through relay/test/slot-gate.js. Each file runs with
// TEST_SLOTS=0, so a run inside a test never waits behind its own parent. TEST_SLOTS_DIR moves the slots' folder, for the runner's own tests.
// When every file is done, the run lists the processes that still carry its TEST_RUN_ID (relay/test/leaks.ts): a relay or other child a
// test left running, even in a group of its own. It stops them, prints them and fails the run (ticket 2163).
// The files keep node:test's test() and node:assert, which bun test runs. bun test ends a file when its tests end,
// even with a child it started still running, and this run then stops what was left in the file's group.
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { slots, sizeOf } from './slots.js';
import { withoutRoom, bun, loadOf } from './helpers.ts';
import * as browserSlots from './browser/budget.js';
import { survivors } from './leaks.ts';

const RUNNER = process.versions.bun ? process.execPath : bun();
const asked = process.argv.slice(2);
// A folder named here stands for its test files, so a script needs no shell glob (cmd on Windows has none).
const inFolder = (dir) => fs.readdirSync(dir).filter((f) => /\.test\.(js|ts|mts)$/.test(f)).sort().map((f) => path.join(dir, f));
const files = asked.length ? asked.map((f) => path.resolve(f)).flatMap((f) => (fs.statSync(f).isDirectory() ? inFolder(f) : [f])) : inFolder(import.meta.dirname);
const everyBrowser = files.every((f) => path.dirname(f) === path.join(import.meta.dirname, 'browser'));
const BROWSER_SLOTS = browserSlots.sizeOf(process.env);
const JOBS = browserSlots.jobsOf(process.env, everyBrowser);
const LOAD = loadOf(JOBS, os.availableParallelism());
const LIMIT = Math.max(1, Number(process.env.TEST_FILE_SECONDS) || 600 * LOAD);
const HELD_SECONDS = 5;
const RUN_ID = process.pid + '-' + crypto.randomBytes(4).toString('hex');
const SLOTS = sizeOf(process.env.TEST_SLOTS);
const pool = SLOTS ? slots({ dir: process.env.TEST_SLOTS_DIR || undefined, size: SLOTS }) : null;
// Playwright looks for its browser under HOME, so the browser tests are told where it is under yours.
const CACHE = { darwin: path.join(os.homedir(), 'Library', 'Caches'), win32: process.env.LOCALAPPDATA }[process.platform] || process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(CACHE || os.homedir(), 'ms-playwright');

// A file in its own group does not get the terminal's Ctrl-C, so the run passes it on, and ends.
const running = new Set();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    for (const pid of running) { try { process.kill(-pid, 'SIGKILL'); } catch (e) { /* already gone */ } }
    process.exit(130);
  });
}

function runOne(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    let out = '';
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-home-')));
    const env = Object.fromEntries(Object.entries(withoutRoom(process.env)).filter(([k]) => !['PORT', 'HOST', 'NODE_TEST_CONTEXT'].includes(k)));
    // Its own process group, so a file that runs out of time is stopped with every process it started.
    // Those hold its output open, and the file is not over until they let go. Windows has no groups.
    const group = process.platform !== 'win32';
    const child = spawn(RUNNER, ['test', '--timeout=' + 120000 * LOAD, '--preload', path.join(import.meta.dirname, 'orphan-guard.js'), '--preload', path.join(import.meta.dirname, 'clock-shift.js'), file], { env: { ...env, TEST_RUN_ID: RUN_ID, HOME: home, PLAYWRIGHT_BROWSERS_PATH: BROWSERS, TEST_SLOTS: '0', TEST_LOAD: String(LOAD), BROWSER_SLOTS: String(BROWSER_SLOTS) }, stdio: ['ignore', 'pipe', 'pipe'], detached: group });
    if (group) running.add(child.pid);
    child.stdout.on('data', (d) => { out += d; watchWait(); });
    child.stderr.on('data', (d) => { out += d; watchWait(); });
    let late = false, held = false, wait = null, over = false;
    const stopAll = () => { try { if (group) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch (e) { /* already gone */ } };
    let limit = null;
    const startLimit = () => { clearTimeout(limit); limit = setTimeout(() => { late = true; stopAll(); }, LIMIT * 1000); };
    startLimit();
    const waiting = () => out.lastIndexOf(browserSlots.WAITING) > out.lastIndexOf(browserSlots.TOOK);
    let paused = false;
    const watchWait = () => {
      if (waiting() && !paused) { paused = true; clearTimeout(limit); } else if (!waiting() && paused) { paused = false; startLimit(); }
    };
    const end = (code) => {
      if (over) return;
      over = true; clearTimeout(limit); clearTimeout(wait); running.delete(child.pid);
      if (late) out += '\n' + path.basename(file) + ' did not end within ' + LIMIT + ' seconds, so it was stopped. A test may have left a relay or other process running.\n';
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      resolve({ file, ok: code === 0 && !late && !held, out, seconds: Math.round((Date.now() - started) / 1000) });
    };
    child.on('exit', (code) => {
      stopAll();
      wait = setTimeout(() => {
        held = true;
        out += '\n' + path.basename(file) + ' ended, but a process it started still held its output ' + HELD_SECONDS + ' seconds later, so the file failed. A test may have left a relay, session host or other process running in a group of its own.\n';
        stopAll(); child.stdout.destroy(); child.stderr.destroy(); end(code);
      }, HELD_SECONDS * 1000);
    });
    child.on('close', (code) => end(code));
  });
}

(async () => {
  const queue = files.slice(), failed = [];
  let told = false;
  const tell = () => {
    if (told) return;
    told = true;
    process.stdout.write(pool.waitNote('other runs on this computer hold all ' + SLOTS + ' slots (TEST_SLOTS), or started first and wait too.'));
  };
  const slot = () => (pool ? pool.take(tell) : Promise.resolve(Object.assign(() => {}, { held: () => true })));
  const worker = async () => {
    let release = null;
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (!release || !release.held()) release = await slot();
      const r = await runOne(file);
      process.stdout.write('\n# ' + path.basename(r.file) + ' (' + r.seconds + 's, ' + (r.ok ? 'pass' : 'FAIL') + ')\n' + r.out);
      if (!r.ok) failed.push(path.basename(r.file));
      if (!queue.length || (pool && pool.olderWaiting())) { release(); release = null; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(JOBS, files.length) }, worker));
  const left = survivors(RUN_ID);
  if (left.length) {
    for (const x of left) { try { process.kill(x.pid, 'SIGKILL'); } catch (e) { /* gone */ } }
    process.stdout.write('\n# LEAK: ' + left.length + ' process' + (left.length === 1 ? '' : 'es') + ' a test started still ran when the run ended, and were stopped: ' + left.map((x) => x.pid + ' ' + x.command).join('; ') + '\n');
    failed.push('leaked processes');
  }
  console.log('\n# ' + files.length + ' test files, ' + (files.length - failed.length) + ' passed' + (failed.length ? ', failed: ' + failed.join(', ') : ''));
  process.exitCode = failed.length ? 1 : 0;
})();
