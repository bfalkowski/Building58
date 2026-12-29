// The way back from a relay that fails on new code. The supervisor (relay/supervisor.ts) loads this
// once, so a broken relay cannot break it. While RELAY_ROLLBACK=1, each time it starts the relay it
// checks that the relay answers /health, serves the room page, and brings back the sessions it
// saved, within RELAY_ROLLBACK_SECONDS. A pass records the commit as the last good one, in
// good-commit.json in the state folder. A fail after an Update's restart checks that commit out in the
// relay's folder and starts the relay again on it (a folder on a branch whose upstream has every commit of it stays on the branch, which goes back to that commit, so Update still works there and retries the failed commit only once main has moved past it; any other folder is detached), at most once in a row, and never over changes to
// tracked files. It keeps the last lines the failed relay printed (tail), with keys and tokens taken out
// (relay/scrub.ts), in the record of the rollback. The file also keeps a short list of each rollback (failed commit, commit it went back to, time; the newest 200), which history() returns and the COO counts. The relay that comes back tells the page (relay/update.ts). The install step loads relay/install-deps.ts only when it runs, and
// before the checkout, since the commit it goes back to may not have that file. The supervisor does not load relay/tasks.ts with it.
import { execFileSync } from 'child_process';
import path from 'path';
import * as state from './state.ts';
import { scrub } from './scrub.ts';
import * as files from './store.ts';
import * as installDepsModule from './install-deps.ts';

const TAIL_LINES = 40;
const TAIL_WIDTH = 300;
const TAIL_KEEP = 4000;
const KEEP_ROLLBACKS = 200;
const ON = () => process.env.RELAY_ROLLBACK === '1';
const WITHIN = () => Math.max(5, Number(process.env.RELAY_ROLLBACK_SECONDS) || 60) * 1000;
const FILE = () => state.file('good-commit.json', 'RELAY_GOOD_FILE');
const DIR = () => path.resolve(process.env.RELAY_UPDATE_DIR || path.join(import.meta.dirname, '..'));

const git = (args) => execFileSync('git', args, { cwd: DIR(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }).trim();
function head() { try { return git(['rev-parse', 'HEAD']); } catch (e) { return null; } }
function changed() { try { return git(['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean); } catch (e) { return []; } }

function read() {
  try { const s = files.load(FILE(), {}); return s && typeof s === 'object' && s.dir === DIR() ? s : {}; } catch (e) { return {}; }
}
function write(state) {
  files.save(FILE(), state);
}
function passed(commit) {
  const was = read();
  write(Object.assign({ dir: DIR(), commit, at: new Date().toISOString(), rollbacks: was.rollbacks || [] }, was.rollback && was.rollback.running === commit ? { rollback: was.rollback } : {}));
}

function plan({ newCode, again, good, head: now, dirty }) {
  if (!newCode) return { rollback: false, why: 'This start did not follow an Update, so there is nothing to go back from.' };
  if (again) return { rollback: false, why: 'It already rolled back once, and rolls back only once in a row.' };
  if (!good) return { rollback: false, why: 'No commit has passed the check yet, so there is none to go back to.' };
  if (good === now) return { rollback: false, why: 'The commit that failed is the last one that passed, so there is nothing older to go back to.' };
  if (dirty && dirty.length) return { rollback: false, why: 'The relay\'s folder has changes to tracked files (' + dirty.join(', ') + '), and a rollback never touches them.' };
  return { rollback: true, why: null };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, key?) {
  try {
    const r = await fetch(url, { headers: key ? { Authorization: 'Bearer ' + key } : {}, signal: AbortSignal.timeout(3000) });
    return { status: r.status, text: await r.text() };
  } catch (e) { return null; }
}
function host() {
  const h = String(process.env.HOST || '127.0.0.1').replace(/^\[|\]$/g, '');
  return h === '::1' ? '[::1]' : h === 'localhost' ? 'localhost' : '127.0.0.1';
}
async function check({ port, key, alive, within }: { port: string | number, key: string, alive: () => boolean, within?: number }) {
  const base = 'http://' + host() + ':' + port, limit = within || WITHIN(), end = Date.now() + limit;
  let why = 'it did not answer /health within ' + Math.round(limit / 1000) + ' seconds';
  while (Date.now() < end) {
    if (!alive()) return { ok: false, why: 'it stopped before it passed' };
    const h = await get(base + '/health', key);
    let body = null;
    try { body = h && h.status === 200 ? JSON.parse(h.text) : null; } catch (e) { /* not JSON */ }
    if (h && !body) why = '/health answered ' + h.status;
    else if (body && !(body.restore && body.restore.done)) why = 'it had not finished bringing back its sessions';
    else if (body) {
      const failed = body.restore.failed || [];
      if (failed.length) return { ok: false, why: 'it could not bring back ' + failed.length + ' of its ' + body.restore.saved + ' saved sessions: ' + failed.map((f) => f.who + ' (' + f.why + ')').join(', ') };
      const page = await get(base + '/office/');
      if (page && page.status === 200 && /<html/i.test(page.text)) return { ok: true };
      why = 'it answered /health but not the room page' + (page ? ' (' + page.status + ')' : '');
    }
    await sleep(500);
  }
  return { ok: false, why };
}

function onBranch() { try { git(['symbolic-ref', '-q', 'HEAD']); return true; } catch (e) { return false; } }
function branchToKeep() {
  try {
    const branch = git(['symbolic-ref', '--short', '-q', 'HEAD']);
    git(['merge-base', '--is-ancestor', branch, branch + '@{upstream}']);
    return branch;
  } catch (e) { return null; }
}
function checkout(commit) {
  const branch = branchToKeep();
  if (branch) git(['-c', 'advice.detachedHead=false', 'checkout', '-q', '-B', branch, commit]);
  else git(['-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', commit]);
}
async function checkoutAndInstall(commit, from, why, run?, log?) {
  let load = null, installIfLockChanged = null;
  try { installIfLockChanged = installDepsModule.installIfLockChanged; } catch (e) { load = e; }
  checkout(commit);
  noteRollback(from, commit, why, log);
  try {
    if (load) throw load;
    await installIfLockChanged(DIR(), from, commit, run);
  } catch (e) { e.moved = true; throw e; }
}
function noteRollback(failed, running, why, log) {
  const lines = Array.isArray(log) ? log.map((l) => scrub(l).slice(0, TAIL_WIDTH)).slice(-TAIL_LINES) : [];
  const was = read(), at = new Date().toISOString();
  const rollbacks = (was.rollbacks || []).concat({ failed, running, at }).slice(-KEEP_ROLLBACKS);
  write({ dir: DIR(), commit: running, at: was.at || null, rollbacks, rollback: { failed, running, why: scrub(why), log: lines, at } });
}
function history() { const r = read().rollbacks; return Array.isArray(r) ? r : []; }
function tail() {
  const lines = [];
  let part = '';
  return {
    push(chunk) {
      const rows = (part + chunk).split(/\r?\n/);
      part = rows.pop().slice(0, TAIL_KEEP);
      for (const r of rows) lines.push(r.slice(0, TAIL_KEEP));
      if (lines.length > TAIL_LINES) lines.splice(0, lines.length - TAIL_LINES);
    },
    lines: () => (part ? lines.concat(part) : lines.slice()).slice(-TAIL_LINES)
  };
}

export { ON, WITHIN, FILE, DIR, host, head, changed, onBranch, read, history, passed, plan, check, checkout, checkoutAndInstall, noteRollback, tail };
