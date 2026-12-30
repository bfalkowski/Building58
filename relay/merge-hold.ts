// Whether a task's PR holds all of its Dev's work yet, asked before a merge (T-203). A merge that leaves
// the Dev's last fixes behind needs another ticket and PR to land them, as T-139, T-144, T-145 and T-186
// did. So before Autopilot merges (relay/autopilot.ts), and on the Floor the Lead reads before its own
// merge (relay/floor.ts), the relay asks:
//   - Has the comment check (relay/pr-comments.ts) looked at the PR since the room's latest review of it
//     was posted? Until then that review is not news yet, though its verdict may already say merge
//     (T-229). The poll runs about once a minute and Autopilot looks every 20 s, so without this a merge
//     verdict could merge before its Dev was told. With the check off, the Dev is never told of reviews.
//   - Has the Dev been told the latest review? News it was not told yet is still to answer.
//   - Is the Dev at work, running a job (such as npm test in the background), at a question, or told
//     something it has not started on? It may still be answering the latest review, and its fixes would
//     land after the merge.
//     A running job alone holds nothing while the push hold covers the PR's head (relay/push-hold.ts): the
//     latest verdict says merge for that head, so the Dev cannot push, and a job cannot change what merges.
//   - Was the Dev told something (t.toldAt, set by relay/delivery.ts when it types a note) after its
//     last turn began (t.turnAt)? Then the review news is delivered, so task.reviews.pending is empty,
//     but its hooks still say idle until its UserPromptSubmit hook comes, about a second later, and it is
//     not stuck until RELAY_TOLD_CHECK_MS has passed (T-238). It is about to start, so wait, but only for
//     RELAY_TOLD_HOLD_MS, the time delivery itself gives a note to start a turn before it types another.
//   - Does its checkout hold uncommitted changes, or commits that are on no remote? Then the PR does
//     not hold them. An untracked copy that iCloud made of a tracked file, named like it plus " 2"
//     (relay/icloud-copies.ts), is no change: it holds nothing, and Needs you names it. So is any untracked file: only
//     tracked changes, staged or not, count as uncommitted work (2116), because a scratch file such as .reply.md is
//     not work and held PR 2093. scratchIn(dir) lists the untracked files that are no iCloud copy, and the untracked scratch files git ignores, and Autopilot
//     tells the Dev to delete them. Commits the PR's head on GitHub already has count as pushed, whatever the checkout's
//     copies of the remote branches say: a push from outside the room leaves those stale.
//     Autopilot (relay/autopilot.ts) does not hand a task over for commits that are not pushed until they
//     have been there GRACE_MS, 5 minutes, since it first saw them (leftOutStep in relay/autopilot-plan.ts),
//     unless they change a file under .github/workflows, which only a person pushes (changesWorkflows).
//     A task handed over for them returns to in_review once unpushedIn says its PR's head has them.
// holdOf(task, dev, now) -> null, or { act, why }, with a reason word when act is 'person'. act is 'wait'
// while the Dev may still push, and 'person' when nothing will: the Dev is idle or gone with work its PR
// does not hold.
import fs from 'fs';
import path from 'path';
import { execFile, execFileSync } from 'child_process';
import { livenessOf, jobWords } from './liveness.ts';
import * as config from './config.ts';
import { TOLD_HOLD } from './stop-verdict.ts';
import * as pushHold from './push-hold.ts';
import * as icloudCopies from './icloud-copies.ts';
import { SCRATCH, isScratch } from './scratch-files.ts';

function onPrHead(git, head) {
  try {
    if (git('rev-parse', 'HEAD') === head) return true;
    git('cat-file', '-e', head + '^{commit}');
    git('merge-base', '--is-ancestor', 'HEAD', head);
    return true;
  } catch (e) { return false; }
}

function changedPaths(status) {
  const out = [], parts = status.split('\0').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    out.push({ code: parts[i].slice(0, 2), file: parts[i].slice(3) });
    if (/[RC]/.test(parts[i].slice(0, 2))) i++;
  }
  return out;
}

const trackedChanges = (raw) => changedPaths(raw('--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=no')).filter((c) => !isScratch(c.file));

function dirtyIn(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  try { return trackedChanges((...args) => execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).map((c) => c.file); } catch (e) { return []; }
}

function unsavedWork(dir, head = null) {
  const raw = (...args) => execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  const git = (...args) => raw(...args).trim();
  try {
    const copies = new Set(icloudCopies.copiesIn(dir));
    icloudCopies.note(dir, [...copies]);
    if (trackedChanges(raw).length) return 'its checkout has uncommitted changes';
    if (head && onPrHead(git, head)) return null;
    const n = Number(git('rev-list', '--count', 'HEAD', '--not', '--remotes'));
    return n ? 'its checkout has ' + n + ' commit' + (n === 1 ? '' : 's') + ' that ' + (n === 1 ? 'is' : 'are') + ' not pushed' : null;
  } catch (e) { return 'git could not say whether its checkout has work that is not pushed'; }
}

function scratchIn(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  try {
    const copies = new Set(icloudCopies.copiesIn(dir));
    const tracked = new Set(execFileSync('git', ['-C', dir, 'ls-files', '-z', '--', ...SCRATCH], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0'));
    const listed = changedPaths(execFileSync('git', ['-C', dir, '--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'], { encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).filter((c) => c.code === '??' && !copies.has(c.file)).map((c) => c.file);
    return listed.concat(SCRATCH.filter((f) => !listed.includes(f) && fs.existsSync(path.join(dir, f)) && !tracked.has(f)));
  } catch (e) { return []; }
}

const UNPUSHED = /commits? that (?:is|are) not pushed/;

const gitAsync = (cwd, args) => new Promise((resolve, reject) => execFile('git', ['-C', cwd].concat(args), { timeout: 10000 }, (e, out) => (e ? reject(e) : resolve(String(out).trim()))));

async function unpushedIn(dir, head) {
  if (!dir || !fs.existsSync(dir)) return null;
  try {
    const known = await gitAsync(dir, ['cat-file', '-e', head + '^{commit}']).then(() => true, () => false);
    const n = Number(await gitAsync(dir, known ? ['rev-list', '--count', 'HEAD', '^' + head] : ['rev-list', '--count', 'HEAD', '--not', '--remotes']));
    return Number.isFinite(n) && n > 0 ? { count: n, at: await gitAsync(dir, ['rev-parse', 'HEAD']) } : null;
  } catch (e) { return null; }
}

function changesWorkflows(dir, head) {
  if (!dir || !fs.existsSync(dir)) return false;
  const git = (...args) => execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    let known = false;
    try { git('cat-file', '-e', head + '^{commit}'); known = !!head; } catch (e) { known = false; }
    return !!git('log', '--name-only', '--format=', ...(known ? ['HEAD', '^' + head] : ['HEAD', '--not', '--remotes']), '--', '.github/workflows');
  } catch (e) { return false; }
}

const UNSEEN = 'No comment check has listed the latest posted review on the PR yet, so its Dev was not told of it.';
const unseen = (r) => !!r.posted && !r.posted.seen && config.get('reviewPollSeconds') > 0;

const busy = (lv, dev) => ({ working: 'is working', quiet: 'is in a turn', waiting: 'is at a question', job: 'is running a job (' + jobWords(dev) + ')',
  stuck: lv.cause === 'told' ? 'has not started on what it was told' : 'is in a turn with no hook' })[lv.state] || null;

const toldSinceTurn = (dev, now) => (dev.toldAt || 0) > (dev.turnAt || 0) && now - dev.toldAt < TOLD_HOLD;

function pushHeld(task, head) {
  const dir = task.worktree && pushHold.gitDirOf(task.worktree);
  if (!dir) return false;
  try {
    const mark = JSON.parse(fs.readFileSync(path.join(dir, pushHold.MARK), 'utf8'));
    const at = head || execFileSync('git', ['-C', task.worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return !!mark.commit && mark.commit === at;
  } catch (e) { return false; }
}

function holdOf(task, dev, now, unsaved = unsavedWork, head = null) {
  const lv = livenessOf(dev, now);
  const gone = lv.state === 'gone';
  const r = task.reviews || {};
  if (unseen(r)) return { act: 'wait', why: UNSEEN };
  const news = r.pending;
  if (news && !gone) return { act: 'wait', why: 'Its Dev has not been told of the latest review yet.' };
  if (busy(lv, dev) && !(lv.state === 'job' && pushHeld(task, head))) return { act: 'wait', why: 'Its Dev ' + busy(lv, dev) + ', maybe still answering the latest review, so the PR may not hold every fix yet.' };
  if (!gone && toldSinceTurn(dev, now)) return { act: 'wait', why: 'Its Dev was told something and has not started on it yet, so the PR may not hold every fix yet.' };
  const dir = task.worktree || (dev && dev.cwd);
  const left = dir && fs.existsSync(dir) ? unsaved(dir, head) : null;
  if (left) return { act: 'person', reason: 'work-left-out', why: 'Its Dev ' + (gone ? 'has ended' : 'stopped') + ', but ' + left + ', so the PR does not hold all its work.' };
  if (news) return { act: 'person', reason: 'news-untold', why: 'There is review news its Dev was never told, and its session has ended.' };
  return null;
}

export { holdOf, unsavedWork, scratchIn, dirtyIn, unpushedIn, changesWorkflows, UNPUSHED };
