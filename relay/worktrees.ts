// Where task checkouts live. A new checkout goes in one folder outside the repo, so iCloud and other sync tools
// do not upload it: <root>/<repo name>/<checkout>, where root is RELAY_WORKTREES, or else worktrees in the state
// folder (~/.office-world/worktrees). A checkout made before this stays in <repo>/.worktrees until its task is
// done and cleaned. A checkout holds work that is not pushed yet, so root is never /tmp.
//   bun relay/worktrees.ts           lists the checkouts in root, and which are finished
//   bun relay/worktrees.ts clean     removes the finished ones with git worktree remove
// A checkout is finished when no task that is not done and no checkout of the room has its folder. A folder git
// does not know is named and left alone. Nothing is ever removed with rm.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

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
function projectOf(cwd, env) {
  const legacy = inLegacy(cwd);
  if (legacy) return path.basename(legacy);
  const parts = under(root(env), cwd);
  return parts && parts.length >= 2 ? parts[0] : null;
}
const isCheckout = (cwd, env) => projectOf(cwd, env) !== null;

const sh = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).trim();
function stateFile(name, variable, env) {
  const e = env || process.env;
  if (e[variable]) return e[variable];
  const given = e.RELAY_STATE_DIR;
  return path.join(given ? path.resolve(given.replace(/^~(?=$|[\\/])/, os.homedir())) : path.join(os.homedir(), '.office-world'), name);
}
function readState(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return {}; } }
function inUse(env) {
  const used = new Set<any>();
  const add = (p) => { if (p) { used.add(path.resolve(p)); used.add(real(p)); } };
  for (const list of Object.values<any>(readState(stateFile('tasks.json', 'RELAY_TASKS_FILE', env)))) for (const t of list || []) if (t.state !== 'done') add(t.worktree);
  for (const list of Object.values<any>(readState(stateFile('checkouts.json', 'RELAY_CHECKOUTS_FILE', env)))) for (const c of list || []) add(c.path);
  return used;
}
function repoOf(folder) {
  try { return path.dirname(path.resolve(folder, sh(folder, ['rev-parse', '--git-common-dir']))); } catch (e) { return null; }
}
function leftIn(folder) {
  const out = sh(folder, ['status', '--porcelain', '-z', '--ignored']);
  const stub = require('./stub-env.ts');
  let link = false;
  try { link = fs.lstatSync(path.join(folder, 'node_modules')).isSymbolicLink(); } catch (e) { link = false; }
  return out.split('\0').filter((e) => e && !(link && e === '!! node_modules') && !(stub.ours(folder) && e === '!! ' + stub.NAME));
}
function scan(env?) {
  const base = root(env), used = inUse(env), found: any[] = [];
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
function clean(env?) {
  const out: any[] = [];
  for (const c of scan(env)) {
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
  const rows = doClean ? clean() : scan();
  console.log('Checkouts in ' + root() + ': ' + (rows.length || 'none'));
  for (const r of rows) console.log(r.state + ': ' + r.folder + (r.why ? ' (' + r.why + ')' : ''));
  if (!doClean && rows.some((r) => r.state === 'finished')) console.log('Run: bun relay/worktrees.ts clean');
}

export { root, dirFor, projectOf, isCheckout, scan, clean, LEGACY };
