// The test controls check of a pull request (the "test controls" job in .github/workflows/ci.yml, ticket 1414).
// CLAUDE.md asks each pull request with new behavior or a bug fix to show a test that fails before the change and
// passes after it. This checks it, for each unit test file the pull request adds, changes or renames
// (relay/test/*.test.js, .ts or .mts):
//   positive control: the file passes on the pull request's head. A file that fails there fails the check.
//   negative control: the file, laid over the merge base's code, fails there, at least one test in it. A file that
//   passes on the old code too is reported by name: it does not show the change does anything.
// The pull request may say why in a line of its body that starts "control: none, because <reason>" (a pure
// refactor, a test-only change, a rename). Then a file with no negative control is let through, and the summary
// lists it with the reason. The line never excuses a failed positive control. A browser test file
// (relay/test/browser/) cannot run on the base, so it is listed as not run and never fails the check. A flaky test
// can pass on the old code by chance, so a report for one is for the Dev to fix the test, not to mark control: none.
// Repeats (ticket 1745): the head run repeats each file REPEATS (5) times, one after the other, and one failed run
// fails the file. When the pull request fixes a flaky test (its title, after an optional "<number>:", starts with
// "Flaky", or PR_KIND is "flaky"), each file repeats FLAKY_REPEATS (10) times. The report names the file, the run
// that failed and the last lines of its error. The old code runs once, as before.
// Shifted clock (ticket 2027): a file that passes on the head also runs once more with the system clock 2 days ahead
// (TEST_CLOCK_SHIFT_DAYS, relay/test/clock-shift.js). A file that passes on the real clock and fails there fails the check, and
// control: none does not excuse it. A clock the test sets with setSystemTime is not shifted. It is the test that fixes its own clock to a date while the code under test reads the real one
// (on 2026-12-27 such a test turned main red at 10:01 UTC, hours after it merged).
// Each file runs as `bun relay/test/run.js <file>` in a process of its own, so it gets the empty HOME and the
// room-free environment of the suite. The old code is a git worktree of the merge base in a temp folder, with
// its own bun install (--no-install leaves that out, for the tests of this file), removed at the end.
// As a command: bun relay/test-controls.ts --base <sha> --head <sha> [--no-install], with the pull request's body
// in PR_BODY, its title in PR_TITLE and its ticket's kind in PR_KIND. It prints the report, and writes it to GITHUB_STEP_SUMMARY when that is set. Exit 0 when every
// file has its controls or its reason, 1 when one does not, 2 for bad arguments or a git error.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import { oneLine, keepLines } from './clean.ts';

const UNIT = /^relay\/test\/[^/]+\.test\.(js|ts|mts)$/;
const BROWSER = /^relay\/test\/browser\/[^/]+\.test\.(js|ts|mts)$/;
const SHA = /^[0-9a-f]{40}$/;
const PARALLEL = 4;
const REPEATS = 5;
const FLAKY_REPEATS = 10;
const SHIFT_DAYS = 2;

function repeatsFor(title, kind) {
  const flaky = /^\s*(\d+\s*:\s*)?flaky\b/i.test(oneLine(title, 300)) || /^\s*flaky\s*$/i.test(oneLine(kind, 40));
  return flaky ? FLAKY_REPEATS : REPEATS;
}

function classify(paths: string[]) {
  const list = (re) => [...new Set(paths)].filter((p) => re.test(p)).sort();
  return { unit: list(UNIT), browser: list(BROWSER) };
}

function changedPaths(nameStatus) {
  const parts = String(nameStatus).split('\0');
  const paths = [];
  for (let i = 0; i < parts.length && parts[i]; ) {
    const status = parts[i][0];
    if (status === 'R') { paths.push(parts[i + 2]); i += 3; } else { paths.push(parts[i + 1]); i += 2; }
  }
  return paths;
}

function controlNone(body) {
  for (const line of keepLines(body, 20000).split('\n')) {
    const m = /^\s*control:\s*none,\s*because\s+(.*\S)\s*$/i.exec(line);
    if (m) return oneLine(m[1], 300);
  }
  return '';
}

function judge({ unit, browser, head, base, reason, repeats = 1, shifted = {} as Record<string, { ok: boolean }> }) {
  const rows = unit.map((file) => {
    const h = head[file];
    if (!h || !h.ok) {
      const run = h && h.failedRun ? ' Run ' + h.failedRun + ' of ' + repeats + ' failed' + (h.error ? ': ' + h.error : '.') : '';
      return { file, ok: false, note: 'fails on the pull request\'s code. A test file that changed must pass there (positive control).' + run };
    }
    if (shifted[file] && !shifted[file].ok) return { file, ok: false, note: 'passes on the real clock and fails with the clock ' + SHIFT_DAYS + ' days ahead (' + SHIFT_DAYS + ' days on the system clock of the run). A test that fixes its own clock to a date and still lets the code read the real clock does this. Give the code the same clock, and no date in the test. control: none does not excuse it. A clock the test sets with setSystemTime is not shifted.' };
    if (!base[file]) return { file, ok: true, note: 'passes on the pull request\'s code' + (repeats > 1 ? ' ' + repeats + ' of ' + repeats + ' times' : '') + ' and fails on the old code.' };
    if (reason) return { file, ok: true, note: 'passes on the old code too. Let through: control: none, because ' + reason };
    return { file, ok: false, note: 'passes on the old code too, so it does not show the change does anything (negative control). Add a test that fails on the old code, or put a line "control: none, because <reason>" in the pull request body.' };
  });
  return { rows, browser, ok: rows.every((r) => r.ok) };
}

function report({ rows, browser, ok }) {
  const lines = ['## Test controls', ''];
  if (!rows.length && !browser.length) lines.push('The pull request adds or changes no test file, so there is nothing to check.');
  if (rows.length) {
    lines.push('| Test file | Result |', '| --- | --- |');
    for (const r of rows) lines.push('| ' + r.file + ' | ' + (r.ok ? 'ok' : 'FAIL') + ': ' + r.note + ' |');
  }
  if (browser.length) lines.push('', 'Not run, since a browser test cannot run on the old code (the browser job runs them on the head): ' + browser.join(', '));
  if (rows.length) lines.push('', ok ? 'Every changed unit test file has its controls, or its reason.' : 'A changed unit test file has no control. See the rows marked FAIL.');
  return lines.join('\n') + '\n';
}

function runOnce(root, file, extraEnv = {}) {
  return new Promise<{ ok: boolean; error: string }>((resolve) => {
    const child = spawn(process.execPath, [path.join('relay', 'test', 'run.js'), file], { cwd: root, env: { ...process.env, TEST_SLOTS: '0', ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => resolve({ ok: false, error: oneLine(e.message, 300) }));
    child.on('close', (code) => resolve({ ok: code === 0, error: code === 0 ? '' : out.split('\n').slice(-40).join('\n') }));
  });
}

async function runFile(root, file, repeats, extraEnv = {}) {
  for (let run = 1; run <= repeats; run++) {
    const got = await runOnce(root, file, extraEnv);
    if (!got.ok) {
      process.stderr.write('\n--- ' + file + ' in ' + root + ' failed, run ' + run + ' of ' + repeats + ':\n' + got.error + '\n');
      return { ok: false, failedRun: run, error: oneLine(got.error.split('\n').filter((l) => l.trim()).slice(-3).join(' | '), 300) };
    }
  }
  return { ok: true, failedRun: 0, error: '' };
}

async function runAll(root, files, repeats, extraEnv = {}) {
  const result: Record<string, { ok: boolean; failedRun: number; error: string }> = {}, queue = files.slice();
  const worker = async () => { for (let f = queue.shift(); f; f = queue.shift()) result[f] = await runFile(root, f, repeats, extraEnv); };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, files.length) }, worker));
  return result;
}

function runShifted(root, files) {
  return runAll(root, files, 1, { TEST_CLOCK_SHIFT_DAYS: String(SHIFT_DAYS) });
}

const git = (args, cwd?) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

async function check({ base, head, body, install, root, title = '', kind = '' }) {
  const mergeBase = git(['merge-base', base, head], root).trim();
  const changed = changedPaths(git(['diff', '--name-status', '-z', '--diff-filter=AMR', '-M', mergeBase, head], root));
  const { unit, browser } = classify(changed);
  if (!unit.length) return judge({ unit, browser, head: {}, base: {}, reason: '' });
  const repeats = repeatsFor(title, kind);
  const headResult = await runAll(root, unit, repeats);
  const shifted = await runShifted(root, unit.filter((f) => headResult[f].ok));
  const oldRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'test-controls-'));
  try {
    git(['worktree', 'add', '--detach', '-q', oldRoot, mergeBase], root);
    for (const file of unit) {
      fs.mkdirSync(path.dirname(path.join(oldRoot, file)), { recursive: true });
      fs.writeFileSync(path.join(oldRoot, file), execFileSync('git', ['show', head + ':' + file], { cwd: root, maxBuffer: 64 * 1024 * 1024 }));
    }
    if (install) execFileSync(process.execPath, ['install', '--frozen-lockfile', '--ignore-scripts'], { cwd: oldRoot, stdio: 'inherit' });
    const baseRuns = await runAll(oldRoot, unit, 1);
    const baseResult = Object.fromEntries(Object.entries(baseRuns).map(([f, r]) => [f, r.ok]));
    return judge({ unit, browser, head: headResult, base: baseResult, reason: controlNone(body), repeats, shifted });
  } finally {
    try { git(['worktree', 'remove', '--force', oldRoot], root); } catch { fs.rmSync(oldRoot, { recursive: true, force: true }); }
  }
}

async function main(argv) {
  const arg = (name) => { const i = argv.indexOf('--' + name); return i < 0 ? '' : argv[i + 1]; };
  const base = arg('base'), head = arg('head');
  if (!SHA.test(base) || !SHA.test(head)) { console.error('Usage: bun relay/test-controls.ts --base <40 hex sha> --head <40 hex sha> [--no-install], with PR_BODY set.'); process.exit(2); }
  let verdict;
  try {
    verdict = await check({ base, head, body: process.env.PR_BODY || '', title: process.env.PR_TITLE || '', kind: process.env.PR_KIND || '', install: !argv.includes('--no-install'), root: process.cwd() });
  } catch (e) { console.error('The test controls check could not run: ' + oneLine(e && e.message, 500)); process.exit(2); }
  const text = report(verdict);
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.exitCode = verdict.ok ? 0 : 1;
}

if (import.meta.main) await main(process.argv.slice(2));
export { repeatsFor, classify, changedPaths, controlNone, judge, report, check, runShifted };
