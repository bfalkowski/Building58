// A refused workflow push (494). GitHub refuses the room's App a push that creates or updates a file under
// .github/workflows, on purpose: main needs only the pipeline check, Autopilot merges for itself, release.yml
// publishes the image the server runs, and ci.yml runs on every push to any branch. So only the person pushes
// such a commit. The relay matches the refusal in a Dev's command (the hook sets workflow_refused, see
// relay/office-hook.ts), keeps one item for the task, and Needs you shows it as Push this as you, with the
// branch, the commits GitHub does not have, the diff of each workflow file and the one command to run. While
// the item is open the task waits on the person, and Autopilot's stall clock does not run for it. A look every
// tick asks GitHub for the branch. When it reaches the commit, the item clears, the Dev is told, and the relay
// logs a workflows-push jam. While the branch is not on GitHub, the commits shown are those past origin/<the task base>
// (origin/main when the task records none).
//
//   noteHook(channel, ev)       a hook event with workflow_refused opens the item for that session's task
//   open(channel, { task, terminal }) -> item   keeps one item for the task: { task, ticket, pr, title, terminal, sessionId, cwd, base, branch, commit, since, commits, files, command }
//   check(channel)              clears each item whose branch on GitHub has the commit
//   sweep(channel)              opens an item for a task whose branch, or its branch plus -workflow, holds a workflow commit GitHub lacks, with no refusal seen
// The item keeps its branch: a Dev who switches back to the task branch leaves the -workflow branch's commit in it.
// While an item is open its task is not marked done when its PR merges (relay/autopilot.ts markDone), so the
// ticket stays open until GitHub has the commit or a person says it is not needed (1863).
//   branchesWithWorkflow(repo)  the local branches that hold a workflow commit no remote has, from one git log over all branches and one
//                               for-each-ref for each such commit, so a repo with 700 branches and no such commit costs one git call, not 700
//   knownRepos(channel, list)   the repos to scan: those of tasks, of every ticket and the room's own, but not the room's own for a relay whose state folder is under the temp folder (a test's) unless RELAY_SCAN_OWN_REPO=1
//   sweepBranches(channel)      one item for each local branch in a repo of any task, any ticket or the room's own, held by a task or not, of a done or no task, that holds a workflow commit GitHub lacks (no ticket): keyed by repo and branch, kept apart from tasks (strays(channel)), cleared by check
//   of(channel, id), waits(channel, id), reasonFor(channel, id, fallback), list(channel)
import { execFile } from 'child_process';
import * as state from './state.ts';
import { batchSsh } from './ref-mend.ts';
import * as files from './store.ts';
import { oneLine, keepLines } from './clean.ts';
import { claim } from './lockfile.ts';
import * as terminalModule from './terminal.ts';
import * as tasksModule from './tasks.ts';
import * as deliveryModule from './delivery.ts';
import * as jamsModule from './jams.ts';
import * as configModule from './config.ts';
import * as ticketsModule from './tickets.ts';
import path from 'path';

const REFUSAL = /refusing to allow a GitHub App to create or update workflow/i;
const WAITS = 'waits on the person: push';
const FILE = state.file('workflow-pushes.json', 'RELAY_WORKFLOW_PUSHES_FILE');
import { DIFF_LIMIT } from './needs-you-plan.ts';
const FILES_LIMIT = 10, COMMITS_LIMIT = 20;
const ownsFile = claim(FILE);

let store = {};
function reload() {
  store = files.load(FILE, {}, files.isRecordOf(files.isRecordOfRecords));
}
reload();
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store, { compact: true });
  } catch (e) { console.error('Could not save the workflow pushes to ' + FILE + ': ' + e.message); }
}
const chOf = (channel) => store[channel] || (store[channel] = {});

const refusedIn = (text) => REFUSAL.test(String(text || ''));

const ASKS_REMOTE = new Set(['ls-remote', 'fetch']);
async function git(cwd, args): Promise<any> {
  const env = ASKS_REMOTE.has(args[0]) ? await batchSsh(cwd, process.env) : Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0' });
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 15000, maxBuffer: 4 * 1024 * 1024, env }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}
async function remoteSha(cwd, branch) {
  const out = await git(cwd, ['ls-remote', 'origin', 'refs/heads/' + branch]);
  return out ? out.split(/\s/)[0] : '';
}

async function inspect(cwd, named = null, base = null) {
  const branch = named || await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const commit = await git(cwd, ['rev-parse', named ? 'refs/heads/' + named : 'HEAD']);
  if (!branch || !commit || branch === 'HEAD') return null;
  const remote = await remoteSha(cwd, branch);
  const known = remote && (await git(cwd, ['cat-file', '-t', remote])) === 'commit';
  const from = known ? remote : (await git(cwd, ['rev-parse', '--verify', '-q', 'origin/' + branch])) || (await git(cwd, ['merge-base', commit, 'origin/' + (base || 'main')])) || null;
  const range = from ? from + '..' + commit : '-' + COMMITS_LIMIT;
  const log = (await git(cwd, ['log', '--format=%h%x09%s', '-n', String(COMMITS_LIMIT), range].concat(from ? [] : [commit]))) || '';
  const commits = log.split('\n').filter(Boolean).map((l) => ({ sha: oneLine(l.split('\t')[0], 12), subject: oneLine(l.split('\t').slice(1).join(' '), 200) }));
  const unpushed = [commit, '--not', '--remotes'];
  const names = (await git(cwd, from ? ['diff', '--name-only', from, commit, '--', '.github/workflows'] : ['log', '--name-only', '--format=', ...unpushed, '--', '.github/workflows'])) || '';
  const files = [];
  for (const file of [...new Set(names.split('\n').filter(Boolean))].slice(0, FILES_LIMIT)) {
    const diff = (await git(cwd, from ? ['diff', from, commit, '--', file] : ['log', '-p', '--format=', ...unpushed, '--', file])) || '';
    files.push({ file: oneLine(file, 200), diff: keepLines(diff, DIFF_LIMIT) });
  }
  return { branch: oneLine(branch, 200), commit, commits, files };
}

const commandOf = (cwd, branch) => 'git -C ' + cwd + ' push origin ' + branch;

async function refresh(item) {
  const seen = await inspect(item.cwd, item.branch, item.base);
  if (!seen) return false;
  Object.assign(item, seen, { command: commandOf(item.cwd, seen.branch) });
  save();
  return true;
}

async function open(channel, { task, terminal, branch = null }: any) {
  const c = chOf(channel), have = c[task.id];
  if (have && have.cwd === terminal.cwd) { await refresh(have); return have; }
  const base = oneLine(task.base, 200) || null;
  const seen = await inspect(terminal.cwd, branch, base);
  if (!seen) return null;
  const item = Object.assign({
    task: task.id, ticket: oneLine(task.ticket, 20) || null, pr: task.pr || null, title: oneLine(task.title, 120) || null,
    terminal: terminal.id || null, sessionId: terminal.sessionId || null, cwd: terminal.cwd, base, since: new Date().toISOString(),
  }, seen, { command: commandOf(terminal.cwd, seen.branch) });
  c[task.id] = item;
  save();
  return item;
}

const hooks = { taskOf: null, tell: null, jam: null, repos: null };
function use(overrides) { Object.assign(hooks, overrides); }
function taskOf(channel, ev) {
  if (hooks.taskOf) return hooks.taskOf(channel, ev);
  const terminal = terminalModule, tasks = tasksModule;
  const sid = String(ev.session_id || '');
  const t = sid && terminal.all(channel).find((x) => x.sessionId && x.sessionId.startsWith(sid));
  if (!t || !t.cwd) return null;
  const task = tasks.list(channel).find((x) => x.id === t.task || (x.owner && x.owner.terminal === t.id));
  return task ? { task, terminal: t } : null;
}
function noteHook(channel, ev) {
  if (!ev || !ev.workflow_refused) return;
  const found = taskOf(channel, ev);
  if (!found) return;
  open(channel, found).catch((e) => console.error('Could not look at the refused workflow push: ' + e.message));
}

function tell(channel, item) {
  if (!item.terminal) return;
  const text = 'Your commit is on GitHub, no reset: the person pushed ' + item.branch + ' and GitHub now has ' + item.commit.slice(0, 7) + '. Carry on from your checkout as it is.';
  if (hooks.tell) return hooks.tell(channel, item, text);
  deliveryModule.save(channel, { key: 'workflow-push ' + item.task, terminal: item.terminal, sessionId: item.sessionId, text, expiresAt: Date.now() + 60 * 60 * 1000 });
}
function logJam(channel, item) {
  const jam = { kind: 'workflows-push', ticket: item.ticket || undefined, pr: item.pr || undefined, since: item.since, fix: oneLine('The person pushed ' + item.branch + ' as themselves: GitHub refuses the App a workflow file.', 200), by: 'the relay' };
  if (hooks.jam) return hooks.jam(channel, jam);
  jamsModule.record(channel, jam);
}

async function reached(item) {
  const remote = await remoteSha(item.cwd, item.branch);
  if (!remote) return false;
  if (remote === item.commit) return true;
  await git(item.cwd, ['fetch', '-q', 'origin', item.branch]);
  return (await git(item.cwd, ['merge-base', '--is-ancestor', item.commit, remote])) !== null;
}
async function check(channel) {
  const c = chOf(channel);
  for (const id of Object.keys(c)) {
    const item = c[id];
    if (isStray(id) && !(await holdsWorkflow(item.cwd, item.branch))) { delete c[id]; save(); continue; }
    if ((await git(item.cwd, ['rev-parse', 'refs/heads/' + item.branch])) !== item.commit) await refresh(item);
    if (!(await reached(item))) continue;
    delete c[id];
    save();
    try { tell(channel, item); } catch (e) { console.error('Could not tell the Dev its commit is on GitHub: ' + e.message); }
    try { logJam(channel, item); } catch (e) { console.error('Could not log the workflows push: ' + e.message); }
  }
}

async function holdsWorkflow(cwd, branch) {
  const out = await git(cwd, ['log', '-n', '1', '--format=%h', 'refs/heads/' + branch, '--not', '--remotes', '--', '.github/workflows']);
  return !!out;
}
async function branchesWithWorkflow(repo) {
  const lines = (list) => String(list || '').split('\n').filter(Boolean);
  const found = new Set();
  for (const commit of lines(await git(repo, ['log', '--branches', '--not', '--remotes', '--format=%H', '--', '.github/workflows']))) {
    for (const branch of lines(await git(repo, ['for-each-ref', '--format=%(refname:short)', '--contains', commit, 'refs/heads']))) found.add(branch);
  }
  return [...found].sort();
}
async function sweep(channel, list = tasksModule.list(channel)) {
  for (const task of list) {
    const cwd = task.worktree || task.repo;
    if (task.state === 'done' || !task.branch || !cwd || waits(channel, task.id)) continue;
    for (const branch of [task.branch, task.branch + '-workflow']) {
      if (!(await holdsWorkflow(cwd, branch))) continue;
      const seen = await inspect(cwd, branch, oneLine(task.base, 200) || null);
      if (!seen || !seen.files.length) continue;
      if (await open(channel, { task, terminal: { cwd }, branch })) break;
    }
  }
}

const STRAY = 'branch:';
const isStray = (id) => String(id).startsWith(STRAY);
async function sweepBranches(channel, list = tasksModule.list(channel), repos = null) {
  const ofOpenTask = new Set();
  for (const t of list) if (t.state !== 'done' && t.branch) { ofOpenTask.add(t.branch); ofOpenTask.add(t.branch + '-workflow'); }
  const c = chOf(channel);
  for (const repo of repos || await knownRepos(channel, list)) {
    for (const branch of await branchesWithWorkflow(repo)) {
      const id = STRAY + repo + ':' + branch;
      if (c[id] || ofOpenTask.has(branch)) continue;
      const seen = await inspect(repo, branch);
      if (!seen || !seen.files.length) continue;
      c[id] = Object.assign({ task: id, ticket: null, pr: null, title: null, terminal: null, sessionId: null, cwd: repo, base: null, since: new Date().toISOString() }, seen, { command: commandOf(repo, seen.branch) });
      save();
    }
  }
}
async function knownRepos(channel, list) {
  const found = new Set(list.map((t) => t.repo).filter(Boolean));
  if (hooks.repos) { for (const r of await hooks.repos(channel)) found.add(r); return [...found]; }
  for (const t of await ticketsModule.listAll(channel).catch(() => [])) if (t.repo) found.add(t.repo);
  if (state.underTemp() && process.env.RELAY_SCAN_OWN_REPO !== '1') return [...found];
  const own = await tasksModule.mainCheckout(path.join(import.meta.dirname, '..')).catch(() => null);
  if (own) found.add(own);
  return [...found];
}
const strays = (channel) => list(channel).filter((i: any) => isStray(i.task));

const of = (channel, id) => (store[channel] && store[channel][id]) || null;
const waits = (channel, id) => !!of(channel, id);
const reasonFor = (channel, id, fallback) => (waits(channel, id) ? WAITS : fallback);
function list(channel) { return Object.values(store[channel] || {}); }
function drop(channel, id) { if (store[channel]) { delete store[channel][id]; save(); } }
function forget(channel) {
  const tasks = tasksModule, open = new Set(tasks.list(channel).filter((t) => t.state !== 'done').map((t) => t.id));
  for (const id of Object.keys(chOf(channel))) if (!open.has(id) && !isStray(id)) drop(channel, id);
}
function begin() {
  configModule.every('autopilotTickSeconds', () => {
    for (const channel of Object.keys(store)) { forget(channel); check(channel).catch((e) => console.error('Could not look at the workflow pushes: ' + e.message)); }
    for (const channel of tasksModule.channels()) sweep(channel).then(() => sweepBranches(channel)).catch((e) => console.error('Could not sweep for workflow commits GitHub lacks: ' + e.message));
  });
}

const reasonOfExport = () => WAITS;
export { REFUSAL, refusedIn, noteHook, open, check, sweep, sweepBranches, branchesWithWorkflow, knownRepos, strays, of, waits, reasonFor, reasonOfExport as reasonOf, list, drop, use, reload, begin };
