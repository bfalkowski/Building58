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
// Removed tests (ticket 1893): the check also reads the test files the pull request deletes, and the unit and browser
// test files it changes, at the merge base and at the head, and compares the tests by title (test(...), it(...), t.test(...),
// test.each([...])('title', ...) and test.each`table`('title', ...) that start a line, over all the touched files together;
// a title that is not one quoted string is read as its source text, "unread title: <text>", ticket 2073; describe.each is read as a describe). A test inside
// describe.skip(...), or describe(..., { skip: ... }), counts as skipped (ticket 2051). A skip inside a string is not read. It lists each test that is gone, and each test that is
// newly skipped (.skip, { skip: ... }, t.skip(), .todo, t.todo()) or left out because another test in its file is .only.
// A test that moved to another touched file under its title, a file that is only renamed, and a skip that was already
// there are not listed. A reworded title is listed. A list that is not empty fails the check unless a line of the body
// starts "tests removed: <what they checked, and why they go>". Then the summary lists the tests with the reason.
// control: none does not stand in for it. The reviewer judges the reason (office/reviews.js). The check reads the body
// of the run's event, which CI does not refresh when a description is edited, so the message tells the Dev to push a commit.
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

function changedFiles(nameStatus) {
  const parts = String(nameStatus).split('\0');
  const files: { status: string; from: string; to: string }[] = [];
  for (let i = 0; i < parts.length && parts[i]; ) {
    const status = parts[i][0];
    if (status === 'R' || status === 'C') { files.push({ status, from: parts[i + 1], to: parts[i + 2] }); i += 3; } else { files.push({ status, from: parts[i + 1], to: parts[i + 1] }); i += 2; }
  }
  return files;
}

const TEST_CALL = /^[ \t]*(?:await\s+)?(?:t\.)?(?:test|it)(?:\.(skip|only|todo))?\s*\(/gm;
const EACH_CALL = /^[ \t]*(?:await\s+)?(?:test|it)(?:\.(skip|only|todo))?\.each\s*(?=[(`])/gm;
const DESCRIBE_CALL = /^[ \t]*(?:await\s+)?describe(?:\.(skip|only|todo))?\s*\(/gm;
const DESCRIBE_EACH = /^[ \t]*(?:await\s+)?describe(?:\.(skip|only|todo))?\.each\s*(?=[(`])/gm;
const CALL_OPEN = /\s*\(/y;
const QUOTED = /^(['"`])((?:\\.|(?!\1)[^\\\n])*)\1$/;
const STRING = /(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g;

function closeOf(text: string, open: number) {
  const pair = { '(': ')', '{': '}' }[text[open]];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i], two = text.slice(i, i + 2);
    if (two === '//') { const n = text.indexOf('\n', i); if (n < 0) break; i = n; continue; }
    if (two === '/*') { const n = text.indexOf('*/', i + 2); if (n < 0) break; i = n + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      for (i++; i < text.length && text[i] !== quote; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (c === text[open]) depth++;
    else if (c === pair && --depth === 0) return i;
  }
  return text.length;
}

function firstArg(text: string, open: number) {
  let depth = 0;
  for (let i = open + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { if (depth-- === 0) return text.slice(open + 1, i); }
    else if (c === ',' && depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

function titleOf(text: string, open: number) {
  const arg = firstArg(text, open).trim();
  const quoted = QUOTED.exec(arg);
  return quoted ? quoted[2] : 'unread title: ' + arg;
}

function afterTable(text: string, open: number) {
  let end = open;
  if (text[open] === '(') end = closeOf(text, open);
  else for (end = open + 1; end < text.length && text[end] !== '`'; end++) if (text[end] === '\\') end++;
  CALL_OPEN.lastIndex = end + 1;
  const m = CALL_OPEN.exec(text);
  return m ? m.index + m[0].length - 1 : -1;
}

function testsIn(text: string) {
  text = String(text);
  const calls: { index: number; flag: string; title: string; describe: boolean; open?: number }[] = [];
  for (const m of text.matchAll(TEST_CALL)) calls.push({ index: m.index, flag: m[1], title: titleOf(text, m.index + m[0].length - 1), describe: false });
  for (const m of text.matchAll(EACH_CALL)) {
    const open = afterTable(text, m.index + m[0].length);
    if (open >= 0) calls.push({ index: m.index, flag: m[1], title: titleOf(text, open), describe: false });
  }
  for (const m of text.matchAll(DESCRIBE_CALL)) calls.push({ index: m.index, flag: m[1], title: '', describe: true, open: m.index + m[0].length - 1 });
  for (const m of text.matchAll(DESCRIBE_EACH)) {
    const open = afterTable(text, m.index + m[0].length);
    if (open >= 0) calls.push({ index: m.index, flag: m[1], title: '', describe: true, open });
  }
  calls.sort((x, y) => x.index - y.index);
  const groups: { from: number; to: number; state: string; only: boolean }[] = [];
  const found = calls.map((m, i) => {
    const segment = text.slice(m.index, i + 1 < calls.length ? calls[i + 1].index : text.length);
    const cut = ['=>', 'function'].map((k) => segment.indexOf(k)).filter((n) => n >= 0);
    const header = segment.slice(0, cut.length ? Math.min(...cut) : 200);
    const code = segment.replace(STRING, '""');
    let state = '';
    if (m.flag === 'skip' || /\{[^}]*\bskip\s*:/.test(header) || (!m.describe && /\bt\.skip\s*\(/.test(code))) state = 'skipped';
    else if (m.flag === 'todo' || /\{[^}]*\btodo\s*:/.test(header) || (!m.describe && /\bt\.todo\s*\(/.test(code))) state = 'todo';
    const only = m.flag === 'only' || /\{[^}]*\bonly\s*:\s*true/.test(header);
    if (m.describe && (state || only)) groups.push({ from: m.index, to: closeOf(text, m.open), state, only });
    return { index: m.index, describe: m.describe, name: oneLine(m.title, 200), state, only };
  });
  const within = (t: { index: number }) => groups.filter((g) => t.index > g.from && t.index < g.to);
  const tests = found.filter((t) => !t.describe).map((t) => {
    const inside = within(t);
    const group = inside.find((g) => g.state === 'skipped') || inside.find((g) => g.state);
    return { ...t, state: t.state || (group ? group.state : ''), only: t.only || inside.some((g) => g.only) };
  });
  const anyOnly = tests.some((t) => t.only) || groups.some((g) => g.only);
  return tests.map((t) => ({ name: t.name, state: t.state || (anyOnly && !t.only ? 'left out by only' : '') }));
}

function lostTests(before: { name: string; state: string }[], after: { name: string; state: string }[]) {
  const count = (list, key) => list.filter((t) => key(t)).length;
  const lost: string[] = [], marked: string[] = [];
  for (const name of new Set(before.map((t) => t.name))) {
    const gone = count(before, (t) => t.name === name) - count(after, (t) => t.name === name);
    for (let i = 0; i < gone; i++) lost.push(name + ' (gone)');
  }
  for (const key of new Set(after.filter((t) => t.state).map((t) => t.name + '\0' + t.state))) {
    const [name, state] = key.split('\0');
    const same = (t) => t.name === name && t.state === state;
    for (let i = count(before, same); i < count(after, same); i++) marked.push(name + ' (' + state + ')');
  }
  return [...lost, ...marked];
}

function testsRemoved(body) {
  for (const line of keepLines(body, 20000).split('\n')) {
    const m = /^\s*tests removed:\s*(.*\S)\s*$/i.exec(line);
    if (m) return oneLine(m[1], 500);
  }
  return '';
}

function controlNone(body) {
  for (const line of keepLines(body, 20000).split('\n')) {
    const m = /^\s*control:\s*none,\s*because\s+(.*\S)\s*$/i.exec(line);
    if (m) return oneLine(m[1], 300);
  }
  return '';
}

function judge({ unit, browser, head, base, reason, repeats = 1, shifted = {} as Record<string, { ok: boolean }>, removed = [] as string[], removedReason = '' }) {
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
  return { rows, browser, removed, removedReason, ok: rows.every((r) => r.ok) && (!removed.length || !!removedReason) };
}

function report({ rows, browser, ok, removed = [] as string[], removedReason = '' }: { rows: { file: string; ok: boolean; note: string }[]; browser: string[]; ok: boolean; removed?: string[]; removedReason?: string }) {
  const lines = ['## Test controls', ''];
  if (!rows.length && !browser.length && !removed.length) lines.push('The pull request adds or changes no test file, so there is nothing to check.');
  if (rows.length) {
    lines.push('| Test file | Result |', '| --- | --- |');
    for (const r of rows) lines.push('| ' + r.file + ' | ' + (r.ok ? 'ok' : 'FAIL') + ': ' + r.note + ' |');
  }
  if (browser.length) lines.push('', 'Not run, since a browser test cannot run on the old code (the browser job runs them on the head): ' + browser.join(', '));
  if (removed.length) {
    lines.push('', '### Tests removed or skipped', '', ...removed.map((t) => '- ' + t), '');
    if (removedReason) lines.push('Let through: tests removed: ' + removedReason);
    else lines.push('FAIL: the pull request removes or skips tests and its body has no line "tests removed: <what they checked, and why they go>". Add the line to the description, then push a commit (git commit --allow-empty), because a check does not run again when only the description changes. control: none does not stand in for it.');
  }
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
  const files = changedFiles(git(['diff', '--name-status', '-z', '--diff-filter=AMRD', '-M', mergeBase, head], root)).filter((f) => classify([f.from, f.to]).unit.length + classify([f.from, f.to]).browser.length);
  const { unit, browser } = classify(files.filter((f) => f.status !== 'D').map((f) => f.to));
  const read = (sha, file) => { try { return execFileSync('git', ['show', sha + ':' + file], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch { return ''; } };
  const before = files.filter((f) => f.status !== 'A' && f.status !== 'C').flatMap((f) => testsIn(read(mergeBase, f.from)));
  const after = files.filter((f) => f.status !== 'D').flatMap((f) => testsIn(read(head, f.to)));
  const removed = lostTests(before, after), removedReason = testsRemoved(body);
  if (!unit.length) return judge({ unit, browser, head: {}, base: {}, reason: '', removed, removedReason });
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
    return judge({ unit, browser, head: headResult, base: baseResult, reason: controlNone(body), repeats, shifted, removed, removedReason });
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
export { repeatsFor, classify, changedPaths, changedFiles, testsIn, lostTests, testsRemoved, controlNone, judge, report, check, runShifted };
