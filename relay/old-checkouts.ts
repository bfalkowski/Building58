// A daily cleanup of the checkouts and local branches of finished tasks (2163 part 2). A repo of the room held 733
// local branches and 770 checkouts, nearly all of done tasks, and git slows with each. Once a day (EVERY_MS) the
// relay looks at each task, and removes its checkout and deletes its local branch when ALL hold:
//   the task is done or rejected, and moved there more than AGE_DAYS (7) days ago;
//   its PR is merged or closed on GitHub, so the work is not waiting for a PR;
//   no session runs in the checkout;
//   the checkout has no change git can see (git status --porcelain: staged, unstaged or new files; ignored files are not work);
//   no commit of the checkout's HEAD or the task branch is missing from every remote branch (git rev-list --not --remotes).
//     When the PR merged, a commit made before the task became done does not count, since a squash merge leaves
//     the branch tip on no remote branch once GitHub deletes it. A commit made after it still does.
// A checkout with work GitHub does not have is never touched. It is kept as one Needs you item (kind old-checkout, id
// old-checkout|<task id>) for as long as it holds that work, so the person is told once and not on each run.
// The removal is git worktree remove without --force (git refuses a checkout with changes) under the repo's lock
// (relay/repo-lock.ts), then git branch -D. A failure on one task is logged and the next goes on; a failure after
// the checkout is gone leaves the branch, and the next run does not see the task again.
// A dry run (run with dry: true, and the command line unless it is given --remove) removes nothing and says what it would. A real run
// first logs that same list as "would remove", then removes. Every run that removes or holds something appends one
// JSON line to old-checkouts.log in the state folder: { at, dry, removed: [{ task, folder, branch }], held: [{ task, folder, why }] }.
//   bun relay/old-checkouts.ts           dry run on this room's tasks (RELAY_URL, RELAY_KEY, CHANNEL as relay/worktrees.ts)
//   bun relay/old-checkouts.ts --remove  the real run
// Time comes from a clock (relay/clock.ts), so a test moves it by hand. The relay starts the timer in begin().
import fs from 'fs';
import path from 'path';
import * as state from './state.ts';
import * as files from './store.ts';
import { git } from './ref-mend.ts';
import { serial } from './repo-lock.ts';
import { realClock } from './clock.ts';
import type { Clock } from './clock.ts';
import * as gh from './gh.ts';
import { oneLine } from './clean.ts';

const DAY = 24 * 60 * 60 * 1000, AGE_DAYS = 7, EVERY_MS = DAY, FIRST_MS = 10 * 60 * 1000;
const LOG = state.file('old-checkouts.log', 'RELAY_OLD_CHECKOUTS_LOG');

type Candidate = { id: string, state: string, repo: string, worktree: string, branch: string, pr?: string | null, doneAt: number | null };
type Deps = {
  tasks: () => Candidate[],
  prState: typeof prStateOf,
  busy?: typeof fs.existsSync,
  clock?: Clock,
  log?: typeof console.log,
  record?: typeof console.log,
};
type Row = { task: string, folder: string, branch: string, why?: string };
type Result = { dry: boolean, removed: Row[], would: Row[], held: Row[], kept: Row[] };

let lastHeld: Row[] = [];
let running: Promise<Result> | null = null;

async function look(c: Candidate, merged: boolean): Promise<string | null> {
  const dirty = await git(c.worktree, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal']);
  if (dirty) return 'it has ' + dirty.split('\n').length + ' uncommitted change' + (dirty.includes('\n') ? 's' : '');
  const ahead = Number(await git(c.worktree, ['rev-list', '--count', 'HEAD', c.branch, '--not', '--remotes']));
  if (!ahead) return null;
  if (!merged || !c.doneAt) return 'it has ' + ahead + ' unpushed commit' + (ahead === 1 ? '' : 's');
  const late = Number(await git(c.worktree, ['rev-list', '--count', 'HEAD', c.branch, '--not', '--remotes', '--since=' + Math.floor(c.doneAt / 1000)]));
  return late ? 'it has ' + late + ' unpushed commit' + (late === 1 ? '' : 's') + ' made after the task was done' : null;
}

async function once(deps: Deps, dry: boolean): Promise<Result> {
  const clock = deps.clock || realClock, log = deps.log || console.log;
  const now = clock.now();
  const out: Result = { dry, removed: [], would: [], held: [], kept: [] };
  const row = (c: Candidate, why?: string): Row => ({ task: c.id, folder: c.worktree, branch: c.branch, ...(why ? { why } : {}) });
  const ready: { c: Candidate, merged: boolean }[] = [];
  for (const c of deps.tasks()) {
    try {
      if ((c.state !== 'done' && c.state !== 'rejected') || !c.doneAt || now - c.doneAt <= AGE_DAYS * DAY) continue;
      if (!c.worktree || !c.repo || !c.branch || !fs.existsSync(path.join(c.worktree, '.git')) || !fs.existsSync(c.repo)) continue;
      if (deps.busy && deps.busy(c.worktree)) { out.kept.push(row(c, 'a session runs in it')); continue; }
      const pr = await deps.prState(c);
      if (pr !== 'merged' && pr !== 'closed') { out.kept.push(row(c, 'its PR is ' + (pr || 'not known'))); continue; }
      const why = await look(c, pr === 'merged');
      if (why) out.held.push(row(c, why)); else ready.push({ c, merged: pr === 'merged' });
    } catch (e) { out.kept.push(row(c, oneLine(e.message, 200))); }
  }
  for (const { c } of ready) out.would.push(row(c));
  if (out.would.length) log((dry ? 'Dry run: would remove ' : 'Will remove ') + out.would.length + ' old checkout' + (out.would.length === 1 ? '' : 's') + ': ' + out.would.map((r) => r.folder).join(', '));
  if (!dry) {
    for (const { c, merged } of ready) {
      try {
        await serial(c.repo, async () => {
          if (await look(c, merged)) throw new Error('it changed since it was checked');
          await git(c.repo, ['worktree', 'remove', c.worktree]);
          await git(c.repo, ['branch', '-D', c.branch]).catch((e) => { log('Removed the checkout ' + c.worktree + ' but could not delete the branch ' + c.branch + ': ' + e.message); });
        });
        out.removed.push(row(c));
      } catch (e) { out.kept.push(row(c, oneLine(e.message, 200))); log('Could not remove the old checkout ' + c.worktree + ': ' + oneLine(e.message, 200)); }
    }
    if (out.removed.length) log('Removed ' + out.removed.length + ' old checkout' + (out.removed.length === 1 ? '' : 's') + ' and their branches.');
  }
  if (out.removed.length || out.held.length || out.would.length) {
    (deps.record || ((line) => files.append(LOG, line)))(JSON.stringify({ at: new Date(now).toISOString(), dry, removed: out.removed, would: dry ? out.would : undefined, held: out.held }));
  }
  if (!dry) lastHeld = out.held;
  return out;
}

function sweepNow(deps: Deps, dry = false): Promise<Result> {
  if (!running) running = once(deps, dry).finally(() => { running = null; });
  return running;
}

const idle = (): Promise<unknown> => running || Promise.resolve();

function needsOf() {
  return lastHeld.map((h) => ({ id: 'old-checkout|' + h.task, task: h.task, line: 'The finished task ' + h.task + ' has work GitHub does not have in ' + h.folder + ' (branch ' + h.branch + '): ' + h.why + '. The relay keeps it. Push or drop that work, and the next daily cleanup removes the checkout.' }));
}

function begin(deps: Deps) {
  const clock = deps.clock || realClock;
  const run = () => { sweepNow(deps, false).catch((e) => (deps.log || console.log)('Could not clean up old checkouts: ' + e.message)); };
  clock.setTimeout(() => { run(); clock.setInterval(run, EVERY_MS).unref(); }, FIRST_MS).unref();
}

if (import.meta.main) {
  const base = (process.env.RELAY_URL || 'http://localhost:8787').replace(/\/+$/, '');
  const channels = String(process.env.CHANNEL || '').split(',').map((c) => c.trim()).filter(Boolean);
  if (!channels.length) { console.error('Name the room\'s channels in CHANNEL (a comma between them). Nothing was removed.'); process.exit(1); }
  const headers: Record<string, string> = process.env.RELAY_KEY ? { Authorization: 'Bearer ' + process.env.RELAY_KEY } : {};
  const all: any[] = [];
  for (const ch of channels) {
    const r = await fetch(base + '/channels/' + encodeURIComponent(ch) + '/tasks', { headers, signal: AbortSignal.timeout(5000) });
    if (!r.ok) { console.error('The relay answered ' + r.status + '. Nothing was removed.'); process.exit(1); }
    all.push(...((await r.json()).tasks || []));
  }
  const result = await once({
    tasks: () => all.map((t) => ({ id: t.id, state: t.state, repo: t.repo, worktree: t.worktree, branch: t.branch, pr: t.pr, doneAt: doneAtOf(t) })),
    prState: prStateOf,
  }, !process.argv.includes('--remove'));
  console.log((result.dry ? 'Dry run, nothing removed. ' : '') + result.would.length + ' to remove, ' + result.held.length + ' held, ' + result.kept.length + ' kept.');
  for (const h of result.held) console.log('held: ' + h.folder + ' (' + h.why + ')');
  if (result.dry && result.would.length) console.log('Run: bun relay/old-checkouts.ts --remove');
}

function doneAtOf(task): number | null {
  const h = [...(task.history || [])].reverse().find((x) => x.type === 'moved' && (x.to === 'done' || x.to === 'rejected'));
  const at = h ? Date.parse(h.at) : NaN;
  return Number.isFinite(at) ? at : null;
}
async function prStateOf(task): Promise<'merged' | 'closed' | 'open' | null> {
  if (!task.pr) return null;
  const p = await gh.pr(task.pr, task.repo);
  if (p && p.mergedAt) return 'merged';
  return p && p.state === 'CLOSED' ? 'closed' : p && p.state === 'OPEN' ? 'open' : p && p.state === 'MERGED' ? 'merged' : null;
}

export { begin, once, sweepNow, idle, needsOf, doneAtOf, prStateOf, AGE_DAYS, EVERY_MS, FIRST_MS, LOG };
export type { Candidate, Deps, Result };
