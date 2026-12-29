// A repo's own setup for each new Dev checkout. The repo says what in room-setup.json, a file at the top of the repo:
//   { "setup": "bun install", "cleanup": "docker compose down", "copy": ["config/local.json"] }
// setup is a command, cleanup is a command, and copy is a list of
// files to copy from the main checkout into the new checkout. Each is optional. A repo with no such file is set up as before:
// node_modules linked and a stub .env (relay/tasks.ts).
//
// What runs, and when (relay/tasks.ts, createTask): after the checkout is added, node_modules linked and the stub .env
// written, the files in copy are copied, then setup runs with sh -c in the new checkout. It runs under the session user
// when there is one (relay/session-user.ts), with the environment a session gets (relay/session-env.ts), so it never
// sees the relay's keys, and it is ended at the limit, RELAY_SETUP_TIMEOUT_MS or 10 minutes, with its process group. The
// brief is not delivered until setup has passed. A setup that fails or times out gives one item on Needs you with the last
// lines of its output (relay/needs-you-plan.ts, kind setup).
//
// Clean-up (relay/tasks.ts, clean and discard): before the room removes the checkout of a task whose setup ran, the file is read
// again from the main checkout and cleanup runs with sh -c in the checkout, with the same user, environment, process group and
// limit as setup (RELAY_SETUP_TIMEOUT_MS, 10 minutes). A clean-up that fails or times out is written to the relay's log with the
// last lines of its output, and the checkout is removed all the same. A task whose setup never ran (a repo the person did not add)
// runs no clean-up.
//
// The file is read from the main checkout, never from a Dev's branch, so a Dev cannot change what runs for the next one.
// It is read only from a regular file, not a link, of at most 16 KB. The commands run only for a repo the person added:
// the room's own repo, a task the person started, or a Lead's start of a ticket the person approved (trusted). A Lead's start of
// a ticket nobody approved, which names any folder, runs nothing.
//
// The secret check is loaded with createRequire, as relay/security.ts does: a relay that runs from a folder with no .githooks
// still starts, and refuses every copy.
// The copy list takes paths inside the repo. Each entry is refused, with its reason, and the rest still run, when it:
//   is absolute, holds .. or a NUL, or leaves the repo through a link,
//   is not a regular file in the main checkout,
//   is a file the secret check names (.env, key files: FILES in .githooks/check-secrets.js), so the stub .env stays the
//   only env file a checkout gets, or holds a line the secret check flags (checkLine),
//   would land where git does not ignore it, so a copy never reaches a commit (git answers no for a path beyond a link in the
//   new checkout, so a copy is never written through one).
//
//   trusted(top, { lead, approved }) -> whether the commands of the repo at top may run for this start
//   read(top) -> { found: false } | { found: true, setup, cleanup, copy, problem }
//   copyFiles(top, folder, list) -> { copied: [path], refused: [{ path, why }] }
//   shown(top) -> null (no such file) | the file's own text for Settings, "About this room", through keepLines, at most 16 KB;
//                 a link or a file that is not plain shows a line saying so
//   cleanUp(top, folder, { timeoutMs }) -> { ran: false } | { ran: true, ok, timedOut, output }: cleanup runs the way setup does (run), in
//                 the checkout just before the room removes it, and never throws; a repo with no file, a file with a problem or no cleanup runs nothing
//   run(command, folder, { timeoutMs }) -> { ok, timedOut, output }, the command's stderr goes to its stdout, so the lines keep the order it wrote them (two pipes read apart lost it, T-1855), output is the last lines, cleaned, a line the secret check flags left out
//   setUp(top, folder, { timeoutMs }) -> { ran: false } | { ran: true, ok, timedOut, output, copied, refused }
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { git } from './ref-mend.ts';
import { keepLines } from './clean.ts';
import * as sessionEnv from './session-env.ts';
import * as sessionUser from './session-user.ts';
import { createRequire } from 'node:module';
import * as setupFiles from './setup-files.ts';

const require = createRequire(import.meta.url);
const secretCheck = () => { try { return require('../.githooks/check-secrets.js'); } catch (e) { return null; } };
const FILE = 'room-setup.json';
const MAX_FILE = 16 * 1024, MAX_COMMAND = 2000, MAX_COPY = 50, MAX_ENTRY = 300;
const TAIL_LINES = 20, MAX_OUTPUT = 2000, MAX_KEPT = 256 * 1024;
const DEFAULT_TIMEOUT = 10 * 60 * 1000;

const timeoutMs = () => (Number(process.env.RELAY_SETUP_TIMEOUT_MS) > 0 ? Number(process.env.RELAY_SETUP_TIMEOUT_MS) : DEFAULT_TIMEOUT);
const inside = (root, file) => file === root || file.startsWith(root + path.sep);
const realOf = (p) => { try { return fs.realpathSync(p); } catch (e) { return null; } };

function read(top) {
  const file = path.join(top, FILE);
  let st;
  try { st = fs.lstatSync(file); } catch (e) { return { found: false }; }
  const bad = (problem) => ({ found: true, setup: null, cleanup: null, copy: [], problem });
  if (!st.isFile()) return bad(FILE + ' is not a plain file.');
  if (st.size > MAX_FILE) return bad(FILE + ' is longer than ' + MAX_FILE + ' bytes.');
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return bad(FILE + ' is not JSON: ' + e.message); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad(FILE + ' is not an object.');
  const command = (key) => (typeof doc[key] === 'string' && doc[key].trim() ? doc[key].trim().slice(0, MAX_COMMAND) : null);
  if (doc.setup != null && typeof doc.setup !== 'string') return bad('setup in ' + FILE + ' is not a string.');
  if (doc.cleanup != null && typeof doc.cleanup !== 'string') return bad('cleanup in ' + FILE + ' is not a string.');
  if (doc.copy != null && (!Array.isArray(doc.copy) || doc.copy.some((c) => typeof c !== 'string'))) return bad('copy in ' + FILE + ' is not a list of paths.');
  return { found: true, setup: command('setup'), cleanup: command('cleanup'), copy: (doc.copy || []).slice(0, MAX_COPY), problem: null };
}

function whyRefused(top, entry) {
  if (!entry || entry.length > MAX_ENTRY || entry.includes('\0')) return 'it is not a path';
  if (path.isAbsolute(entry) || /^[A-Za-z]:/.test(entry) || entry.startsWith('\\')) return 'it is an absolute path';
  const parts = entry.split(/[\\/]+/);
  if (parts.includes('..')) return 'it holds ..';
  const check = secretCheck();
  if (!check) return 'the secret check is not in this relay\'s folder, so nothing can be copied safely';
  const { checkLine, FILES } = check;
  if (FILES.test(entry)) return 'the secret check names this kind of file, and the stub .env stays the only env file a checkout gets';
  const from = path.join(top, entry), root = realOf(top), real = realOf(from);
  if (!real) return 'there is no such file in the main checkout';
  if (!inside(root, real)) return 'it leaves the repo through a link';
  if (FILES.test(real)) return 'the secret check names this kind of file';
  if (!fs.statSync(real).isFile()) return 'it is not a plain file';
  const buf = fs.readFileSync(real);
  if (!buf.subarray(0, 8000).includes(0)) {
    const lines = buf.toString('utf8').split('\n');
    const at = lines.findIndex((l) => checkLine(l));
    if (at >= 0) return 'line ' + (at + 1) + ' looks like a key or a password (the secret check)';
  }
  return null;
}

async function copyFiles(top, folder, list) {
  const copied: string[] = [], refused: { path: string; why: string }[] = [];
  for (const entry of list) {
    const shown = keepLines(String(entry), 120).replace(/\s+/g, ' ');
    let why = whyRefused(top, entry);
    if (!why) {
      const ignored = await git(folder, ['check-ignore', '-q', '--', entry]).then(() => true, () => false);
      if (!ignored) why = 'git does not ignore it in the checkout, so it could land in a commit';
    }
    if (!why && !inside(path.resolve(folder), path.resolve(folder, entry))) why = 'it leaves the checkout';
    if (!why) {
      try {
        const to = path.join(folder, entry);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.rmSync(to, { force: true });
        fs.copyFileSync(path.join(top, entry), to);
        sessionUser.own(to);
        copied.push(entry);
        continue;
      } catch (e) { why = 'it could not be copied: ' + e.message; }
    }
    refused.push({ path: shown, why });
  }
  return { copied, refused };
}

function run(command, folder, options?) {
  const limit = (options && options.timeoutMs) || timeoutMs();
  return new Promise<{ ok: boolean; timedOut: boolean; output: string }>((resolve) => {
    const launch = sessionUser.launch(['sh', '-c', 'exec 2>&1\n' + command], sessionEnv.build(process.env, {}));
    let out = '', timedOut = false, done = false;
    const finish = (ok, extra) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const check = secretCheck();
      const lines = (out + (extra || '')).split('\n').filter((l) => l.trim()).slice(-TAIL_LINES).map((l) => (check && check.checkLine(l) ? '[a line the secret check flags is left out]' : l)).join('\n');
      resolve({ ok, timedOut, output: keepLines(lines, MAX_OUTPUT) });
    };
    let child;
    try { child = spawn(launch.cmd[0], launch.cmd.slice(1), { cwd: folder, env: launch.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { resolve({ ok: false, timedOut: false, output: keepLines('could not start: ' + e.message, MAX_OUTPUT) }); return; }
    const take = (b) => { out = (out + b).slice(-MAX_KEPT); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => {
      timedOut = true;
      const group = (() => { try { process.kill(-child.pid, 'SIGKILL'); return true; } catch (e) { return false; } })();
      if (!group) child.kill('SIGKILL');
      finish(false, '\nSetup ran longer than ' + Math.ceil(limit / 1000) + ' seconds and was ended.');
    }, limit);
    child.on('error', (e) => finish(false, '\ncould not start: ' + e.message));
    child.on('close', (code, signal) => finish(code === 0, code === 0 ? '' : '\nSetup ended with ' + (signal ? 'signal ' + signal : 'code ' + code) + '.'));
  });
}

function shown(top) {
  const file = path.join(top, FILE);
  let st;
  try { st = fs.lstatSync(file); } catch (e) { return null; }
  if (!st.isFile()) return FILE + ' is not a plain file.';
  if (st.size > MAX_FILE) return FILE + ' is longer than ' + MAX_FILE + ' bytes.';
  try { return keepLines(fs.readFileSync(file, 'utf8'), MAX_FILE); } catch (e) { return null; }
}

const trusted = (top, by?) => !!top && (setupFiles.ownRepo(top) || !(by && by.lead) || !!(by && by.approved));

async function setUp(top, folder, options?) {
  const file = read(top);
  if (!file.found) return { ran: false };
  if (file.problem) return { ran: true, ok: false, timedOut: false, output: keepLines(file.problem, MAX_OUTPUT), copied: [], refused: [] };
  const { copied, refused } = await copyFiles(top, folder, file.copy);
  if (!file.setup) return { ran: true, ok: true, timedOut: false, output: '', copied, refused };
  const result = await run(file.setup, folder, options);
  return Object.assign({ ran: true, copied, refused }, result);
}

async function cleanUp(top, folder, options?): Promise<{ ran: boolean; ok?: boolean; timedOut?: boolean; output?: string }> {
  try {
    const file = read(top);
    if (!file.found || file.problem || !file.cleanup) return { ran: false };
    const result = await run(file.cleanup, folder, options);
    return Object.assign({ ran: true }, result);
  } catch (e) { return { ran: true, ok: false, timedOut: false, output: keepLines(e.message, MAX_OUTPUT) }; }
}

export { FILE, trusted, read, shown, copyFiles, run, setUp, cleanUp };
