// Timed snapshots of each Dev's uncommitted work (T-1364). A Dev's work that is not committed is lost when its
// checkout is removed or its session breaks it, and the room had no copy. Every 5 minutes (EVERY_MS) the room
// takes a snapshot of each open task's checkout and keeps it as refs/office/wip/<task id> in the task's repo.
//
// A snapshot is a commit made by git stash create on a temporary index, in a folder of its own, that starts from
// HEAD (not a copy of the real index, whose stat cache can miss an edit of the same size made in the same clock
// tick as the last write of the index). It does not touch the branch, the real index or any file, and it moves
// no ref but its own. The temporary index first gets git add -A, so a new file that git does not ignore is in the snapshot too, which
// git stash create alone leaves out. A file git ignores is not in it. What was staged and what was not is not
// kept apart: restore it with git stash apply <ref>, or git cherry-pick -n <ref> for the files alone.
// A checkout is skipped, and tried again at the next timer, when
//   its folder is gone, or git holds index.lock in it (a Dev's own git command runs, and the snapshot must not race it);
//   it has no changes: git stash create answers nothing;
//   its files are those of the last snapshot (the same tree), so a still checkout makes no new commit.
// A snapshot that fails is logged once, not at each timer.
// In the container git runs as the user that owns the checkout (docker/git-as-session.sh), the session user, and
// the relay runs as node. The temporary folder is made by node (mode 700), so handOver (relay/git-temp.ts) gives it
// to the owner of the checkout when that is another user, and to no one else.
// view(now) is the Health line: { tasks: [{ id, lastGoodAt, error }] }. lastGoodAt is the time of
// the last run that worked (a snapshot made, or nothing to make), error the last failure of a task or null. A task
// that is no longer open is dropped. A task that fails starts its own clock, and one run that works clears it. When a
// clock is TROUBLE_MS (15 minutes) old, trouble(now) is one fault with the oldest cause (Needs you, kind
// wip-snapshot), and needsOf(now) gives it as an item. All are in memory: a restart starts them again.
// Clean up (relay/tasks.ts) takes a last snapshot, removes the checkout, and then keeps the ref for KEEP_DAYS
// days (kept, in wip-kept.json): it says in its answer where the snapshot is and until when. The timer deletes
// a ref once that time has passed. A ref of a task that was removed some other way is not deleted. Snapshots
// stay in the repo on this computer and are not pushed (out of scope).
// Every git command runs under the repo's lock (relay/repo-lock.ts), so none runs while a checkout is removed.
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { git } from './ref-mend.ts';
import { serial } from './repo-lock.ts';
import { oneLine } from './clean.ts';
import { handOver, useOwner } from './git-temp.ts';

const EVERY_MS = 5 * 60 * 1000, KEEP_DAYS = 7, PREFIX = 'refs/office/wip/', ID = /^[\w.-]+$/;
const FILE = state.file('wip-kept.json', 'RELAY_WIP_KEPT_FILE');
const ownsFile = claim(FILE);
const kept = ownsFile ? files.load(FILE, {}, files.isRecord) : {};
let logging = console.log, running = null;
const failed = new Map();
const TROUBLE_MS = 15 * 60 * 1000;
const good = new Map<string, number>(), lastError = new Map<string, string>();
const badSince = new Map<string, number>();

function save() {
  if (!ownsFile) return;
  try { files.save(FILE, kept); } catch (e) { console.error('Could not save the kept snapshots to ' + FILE + ': ' + e.message); }
}
const refOf = (id) => PREFIX + id;
const treeOf = (folder, rev) => git(folder, ['rev-parse', '--verify', '-q', rev + '^{tree}']).catch(() => null);

async function snapshot(repo, folder, id) {
  if (!ID.test(String(id)) || !fs.existsSync(folder)) return { made: false, why: 'gone' };
  return serial(repo, async () => {
    const gitDir = await git(folder, ['rev-parse', '--absolute-git-dir']);
    if (fs.existsSync(path.join(gitDir, 'index.lock'))) return { made: false, why: 'locked' };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-wip-'));
    try {
      handOver(tmp, folder);
      const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
      await git(folder, ['read-tree', 'HEAD'], { env });
      await git(folder, ['add', '-A'], { env });
      const commit = await git(folder, ['stash', 'create', 'office wip ' + id], { env });
      if (!commit) return { made: false, why: 'clean' };
      const ref = refOf(id);
      if (await treeOf(folder, commit) === await treeOf(folder, ref)) return { made: false, why: 'same', ref };
      await git(folder, ['update-ref', ref, commit]);
      return { made: true, ref, commit };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

async function lastOf(repo, id) {
  if (!ID.test(String(id)) || !fs.existsSync(repo)) return null;
  const ref = refOf(id);
  const commit = await serial(repo, () => git(repo, ['rev-parse', '--verify', '-q', ref]).catch(() => null));
  return commit ? { ref, commit } : null;
}

function keep(repo, id, now = Date.now()) {
  const until = new Date(now + KEEP_DAYS * 86400000).toISOString();
  kept[repo] = { ...(kept[repo] || {}), [refOf(id)]: until };
  save();
  return until;
}

async function expire(now = Date.now()) {
  const gone = [];
  for (const repo of Object.keys(kept)) {
    for (const [ref, until] of Object.entries<string>(kept[repo])) {
      if (Date.parse(until) > now) continue;
      try {
        if (fs.existsSync(repo)) await serial(repo, () => git(repo, ['update-ref', '-d', ref]));
        delete kept[repo][ref]; gone.push(ref);
      } catch (e) { logging('Could not delete the snapshot ' + ref + ' in ' + repo + ': ' + e.message); }
    }
    if (!Object.keys(kept[repo]).length) delete kept[repo];
  }
  if (gone.length) save();
  return gone;
}

async function once(list, now = Date.now()) {
  const made = [];
  const open = list();
  for (const id of [...good.keys(), ...lastError.keys()]) if (!open.some((c) => c.id === id)) { good.delete(id); lastError.delete(id); badSince.delete(id); }
  for (const c of open) {
    try {
      const r = await snapshot(c.repo, c.folder, c.id);
      failed.delete(c.id);
      if (r.why !== 'locked' && r.why !== 'gone') { good.set(c.id, now); lastError.delete(c.id); badSince.delete(c.id); }
      if (r.made) { made.push(r.ref); logging('Saved a snapshot of the uncommitted work of task ' + c.id + ' as ' + r.ref + ' (' + r.commit.slice(0, 8) + ').'); }
    } catch (e) {
      lastError.set(c.id, e.message); if (!badSince.has(c.id)) badSince.set(c.id, now);
      if (failed.get(c.id) !== e.message) logging('Could not snapshot the work of task ' + c.id + ': ' + e.message);
      failed.set(c.id, e.message);
    }
  }
  await expire(now);
  return made;
}
function view() {
  const ids = new Set([...good.keys(), ...lastError.keys()]);
  const tasks = [...ids].map((id) => ({ id, lastGoodAt: good.has(id) ? new Date(good.get(id)).toISOString() : null, error: lastError.get(id) || null }));
  return { tasks };
}
function trouble(now = Date.now()) {
  const old = [...badSince].filter(([, at]) => now - at >= TROUBLE_MS).sort((a, b) => a[1] - b[1]);
  if (!old.length) return null;
  const [id, at] = old[0];
  const more = old.length > 1 ? ' (' + old.length + ' tasks)' : '';
  return { id: 'wip-snapshot', kind: 'wip-snapshot', line: 'No snapshot of the uncommitted work of task ' + id + more + ' has worked for ' + Math.floor((now - at) / 60000) + ' minutes, so the room keeps no copy of it. Cause: ' + oneLine(lastError.get(id), 300) };
}
const needsOf = (now = Date.now()) => { const t = trouble(now); return t ? [t] : []; };
function reset() { failed.clear(); good.clear(); lastError.clear(); badSince.clear(); }

function sweepNow(list) {
  if (!running) running = once(list).catch((e) => { logging('Could not look for work to snapshot: ' + e.message); return []; }).then((r) => { running = null; return r; });
  return running;
}

function begin({ log, list }) {
  logging = log || console.log;
  setInterval(() => sweepNow(list), EVERY_MS).unref();
}

export { begin, sweepNow, once, snapshot, view, trouble, needsOf, reset, useOwner, TROUBLE_MS, lastOf, keep, expire, refOf, EVERY_MS, KEEP_DAYS, PREFIX };
