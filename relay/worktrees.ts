// Where task checkouts live. A new checkout goes in one folder outside the repo, so iCloud and other sync tools
// do not upload it: <root>/<repo name>/<checkout>, where root is RELAY_WORKTREES, or else worktrees in the state
// folder (~/.office-world/worktrees). A checkout made before this stays in <repo>/.worktrees until its task is
// done and cleaned. A checkout holds work that is not pushed yet, so root is never /tmp.
//   bun relay/worktrees.ts           lists the checkouts in root, and which are finished
//   bun relay/worktrees.ts clean     removes the finished ones with git worktree remove
// A checkout is finished when no task that is not done and no checkout of the room has its folder. The tasks and checkouts come from the running
// relay's API (RELAY_URL, default http://localhost:8787, with RELAY_KEY, and CHANNEL naming every channel, a comma between, no default), not from the state files, which a Postgres room does not keep
// current. When the relay does not answer, nothing is listed as finished and nothing is removed. scan and clean take the set inUse gives. A folder git
// does not know is named and left alone. Nothing is ever removed with rm.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as stubEnvModule from './stub-env.ts';

const LEGACY = '.worktrees';
function root(env?) {
  const e = env || process.env;
  if (e.RELAY_WORKTREES) return path.resolve(e.RELAY_WORKTREES.replace(/^~(?=$|[\\/])/, os.homedir()));
  const given = e.RELAY_STATE_DIR;
  return path.join(given ? path.resolve(given.replace(/^~(?=$|[\\/])/, os.homedir())) : path.join(os.homedir(), '.office-world'), 'worktrees');
}
const dirFor = (repo, env?) => path.join(root(env), path.basename(repo));
const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return p; } };
function under(base, cwd) {
  for (const b of new Set([base, real(base)])) {
    const rel = path.relative(b, String(cwd));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep);
  }
  return null;
}
function inLegacy(cwd) {
  const m = String(cwd).match(/^(.*)[\\/]\.worktrees[\\/][^\\/]+(?:[\\/]|$)/);
  return m ? m[1] : null;
}
function projectOf(cwd, env?) {
  const legacy = inLegacy(cwd);
  if (legacy) return path.basename(legacy);
  const parts = under(root(env), cwd);
  return parts && parts.length >= 2 ? parts[0] : null;
}
const isCheckout = (cwd, env?) => projectOf(cwd, env) !== null;

const sh = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).trim();
async function ask(base, key, p) {
  const r = await fetch(base + p, { headers: key ? { Authorization: 'Bearer ' + key } : {}, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error('the relay answered ' + r.status + ' for ' + p);
  return r.json();
}
async function inUse(env?) {
  const e = env || process.env;
  const base = (e.RELAY_URL || 'http://localhost:8787').replace(/\/+$/, ''), channels = String(e.CHANNEL || '').split(',').map((c) => c.trim()).filter(Boolean);
  if (!channels.length) throw new Error('Name the room\'s channels in CHANNEL (a comma between them), since the relay has no list of them and a checkout of a channel left out would count as finished. Nothing was removed.');
  const used = new Set<any>();
  const add = (p) => { if (p) { used.add(path.resolve(p)); used.add(real(p)); } };
  try {
    for (const name of channels) {
      const channel = encodeURIComponent(name);
      const tasks = await ask(base, e.RELAY_KEY, '/channels/' + channel + '/tasks');
      for (const t of tasks.tasks || []) if (t.state !== 'done') add(t.worktree);
      const checkouts = await ask(base, e.RELAY_KEY, '/channels/' + channel + '/checkouts');
      for (const c of checkouts.checkouts || []) add(c.path);
    }
  } catch (err) { throw new Error('Could not ask the relay at ' + base + ' which checkouts are in use (' + (err.message || err) + '). Start the room, and set RELAY_URL and RELAY_KEY if they are not the defaults. Nothing was removed.'); }
  return used;
}
function repoOf(folder) {
  try { return path.dirname(path.resolve(folder, sh(folder, ['rev-parse', '--git-common-dir']))); } catch (e) { return null; }
}
function leftIn(folder) {
  const out = sh(folder, ['--no-optional-locks', 'status', '--porcelain', '-z', '--ignored']);
  const stub = stubEnvModule;
  let link = false;
  try { link = fs.lstatSync(path.join(folder, 'node_modules')).isSymbolicLink(); } catch (e) { link = false; }
  return out.split('\0').filter((e) => e && !(link && e === '!! node_modules') && !(stub.ours(folder) && e === '!! ' + stub.NAME));
}
function scan(env, used: Set<any>) {
  const base = root(env), found: any[] = [];
  let repos: any[] = [];
  try { repos = fs.readdirSync(base); } catch (e) { return found; }
  for (const r of repos) {
    let names: any[] = [];
    try { names = fs.readdirSync(path.join(base, r)); } catch (e) { continue; }
    for (const n of names) {
      const folder = path.join(base, r, n);
      try { if (!fs.statSync(folder).isDirectory()) continue; } catch (e) { continue; }
      const repo = repoOf(folder);
      if (!repo || !fs.existsSync(path.join(folder, '.git'))) found.push({ folder, repo: null, state: 'unknown', why: 'git does not know this folder, so it is left alone' });
      else if (used.has(folder) || used.has(real(folder))) found.push({ folder, repo, state: 'in use' });
      else found.push({ folder, repo, state: 'finished' });
    }
  }
  return found;
}
function clean(env, used: Set<any>) {
  const out: any[] = [];
  for (const c of scan(env, used)) {
    if (c.state !== 'finished') { out.push(c); continue; }
    try {
      const left = leftIn(c.folder);
      if (left.length) { out.push(Object.assign({}, c, { state: 'kept', why: 'it holds ' + left.length + ' changed or ignored files: ' + left.slice(0, 3).join(', ') })); continue; }
      sh(c.repo, ['worktree', 'remove', c.folder]);
      out.push(Object.assign({}, c, { state: 'removed' }));
    } catch (e) { out.push(Object.assign({}, c, { state: 'kept', why: String(e.stderr || e.message).trim().split('\n')[0] })); }
  }
  return out;
}

if (import.meta.main) {
  const doClean = process.argv[2] === 'clean';
  const used = await inUse().catch((e) => { console.error(e.message); process.exit(1); });
  const rows = doClean ? clean(undefined, used) : scan(undefined, used);
  console.log('Checkouts in ' + root() + ': ' + (rows.length || 'none'));
  for (const r of rows) console.log(r.state + ': ' + r.folder + (r.why ? ' (' + r.why + ')' : ''));
  if (!doClean && rows.some((r) => r.state === 'finished')) console.log('Run: bun relay/worktrees.ts clean');
}

export { inUse, root, dirFor, projectOf, isCheckout, scan, clean, LEGACY };
