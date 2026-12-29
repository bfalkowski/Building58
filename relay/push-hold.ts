// The push hold: after a review's verdict says merge, the Dev's checkout refuses a push, except a
// merge of the base that GitHub needs to clear a conflict, with the small fixes that merge forces. A push
// for a merge verdict's findings costs a pipeline run and a review round, and can break what was reviewed (T-253).
//
//
//   The relay side. sync() writes a mark, office-push-hold.json, in the git folder of a task's own
//   checkout (that worktree's folder under .git/worktrees, so git never shows or commits it). It writes
//   the mark while the latest posted verdict on the task's PR says merge, and removes it when a newer
//   verdict says fix, the PR merges or closes, or the task is Done. A newer fix verdict is a review's, or the
//   person's Fix it (the Lead's under its merge rung), which relay/autopilot.ts keeps on the reviewed commit.
//   relay/autopilot.ts, which keeps the verdicts, calls it when a verdict is posted or decided, when a task
//   changes state, and on each of its looks.
//   The git side. .githooks/pre-push runs this file with --pre-push when the mark is there. In a repo
//   that does not use .githooks, relay/push-hold-hooks.ts gives the task's worktree a hooks folder that
//   runs this file and then the repo's own hooks. A push goes
//   through only when every new commit since the reviewed one is a merge whose first parent is the
//   reviewed commit or another such merge, and whose other parents are on the remote's base branch, or a
//   commit after such a merge that changes only files a merge in the push changed (the version bump or
//   test fix the merge forces), or a commit after such a merge that changes only generated files, the ones a
//   command of the repo writes (relay/generated-files.ts: docs/openapi.json, and tsc-baseline.json when no count
//   goes up). A follow-up review of the merge and the fixes is owed as for any push.
//   While the PR's latest pipeline run is red with a check that failed (not only cancelled), there is no mark: a merge verdict on a red PR cannot merge, and
//   the hold would block the push that fixes it. sync() keeps office-push-hold-lifted.json for the verdict's
//   commit, so the hold stays off until a newer verdict (the follow-up review's) says merge. A run that is
//   only pending or cancelled lifts nothing. relay/autopilot.ts tells the Dev and logs the jam once.
//   A refused push is written to office-refused-pushes.jsonl beside the mark, and a later push that goes
//   through is noted after it: the relay reads it for the jam log and for Needs you (relay/autopilot.ts,
//   relay/needs-you.ts), and clears it with the mark.
//   A second refusal of the same tip goes to the PR's failure channel for the Lead at once (repeated(),
//   relay/failures.ts pushRefused), so the Dev does not wait for the person.
//   A refusal records the pushed tip. Needs you shows it with the commits since the reviewed one and their diff stat
//   (statOf), so the person sees what waits. When the Dev's own reply on the PR (the Dev mark) names a commit that
//   is in this checkout, is under the refused tip and is not part of the reviewed commit, namedFix() gives its
//   full sha, and relay/autopilot.ts lifts the hold as Fix it does, so a follow-up review reads it before any
//   merge. Only a sha git finds in this checkout counts, never the words around it. New work with no such reply
//   stays refused.
//   It also goes through when the remote branch has commits the verdict did not read (a push after
//   the review began), since then a follow-up review is owed anyway. That holds only for commits this
//   checkout has: a remote commit it has not fetched is refused, with a message to fetch first.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import * as hooks from './push-hold-hooks.ts';
import { baseRef } from './base-ref.ts';
import { GENERATED, loweredOnly } from './generated-files.ts';

const MARK = 'office-push-hold.json';
const REFUSED = 'office-refused-pushes.jsonl';
const SEEN = 'office-refused-pushes.seen';
const LIFTED = 'office-push-hold-lifted.json';
const ZERO = /^0+$/;
const RED_CI_TEXT = 'CI is red on your PR. Fix the failure in this PR, run the tests, and push. A follow-up review checks the fix.';

function markOf(task, verdict, seen) {
  if (!task || !task.pr || task.state === 'done') return null;
  if (seen && seen.open === false) return null;
  if (!verdict || !verdict.posted || verdict.kind !== 'merge' || !verdict.commit) return null;
  return { pr: task.pr, commit: verdict.commit, base: task.base || 'main' };
}

function gitDirOf(worktree) {
  const dot = path.join(worktree, '.git');
  let stat;
  try { stat = fs.statSync(dot); } catch (e) { return null; }
  if (stat.isDirectory()) return dot;
  const m = fs.readFileSync(dot, 'utf8').match(/^gitdir:\s*(.+)$/m);
  return m ? path.resolve(worktree, m[1].trim()) : null;
}

function sync(task, verdict, seen?) {
  if (!task || !task.worktree) return false;
  const dir = gitDirOf(task.worktree);
  if (!dir) return false;
  const file = path.join(dir, MARK), lifted = path.join(dir, LIFTED);
  let mark = markOf(task, verdict, seen);
  let was = null;
  try { was = fs.readFileSync(file, 'utf8'); } catch (e) { was = null; }
  let lift = null;
  try { lift = JSON.parse(fs.readFileSync(lifted, 'utf8')); } catch (e) { lift = null; }
  if (mark && lift && lift.commit === mark.commit) mark = null;
  else if (mark && seen && seen.state === 'red' && seen.failing) {
    fs.writeFileSync(lifted, JSON.stringify({ pr: mark.pr, commit: mark.commit, at: new Date().toISOString(), told: false }) + '\n');
    mark = null;
  } else if (lift) fs.rmSync(lifted, { force: true });
  if (!mark) {
    for (const name of [REFUSED, SEEN]) fs.rmSync(path.join(dir, name), { force: true });
    if (was === null) return !!lift !== !!readLift(dir);
    fs.rmSync(file, { force: true });
    return true;
  }
  const text = JSON.stringify(mark) + '\n';
  const hooked = hooks.ensure(task.worktree, dir);
  if (was === text) return hooked;
  fs.writeFileSync(file, text);
  return true;
}

function readLift(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, LIFTED), 'utf8')); } catch (e) { return null; }
}
function untoldLift(task) {
  const dir = task && task.worktree ? gitDirOf(task.worktree) : null;
  const lift = dir && readLift(dir);
  return lift && !lift.told ? lift : null;
}
function held(task) {
  const dir = task && task.worktree ? gitDirOf(task.worktree) : null;
  return !!dir && fs.existsSync(path.join(dir, MARK));
}
function markLiftTold(task) {
  const dir = task && task.worktree ? gitDirOf(task.worktree) : null;
  const lift = dir && readLift(dir);
  if (lift) fs.writeFileSync(path.join(dir, LIFTED), JSON.stringify(Object.assign(lift, { told: true })) + '\n');
}

function gitIn(task, args) {
  const dir = task && task.worktree;
  if (!dir) return null;
  try { return execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim(); } catch (e) { return null; }
}
function statOf(task, from, to) {
  if (!from || !to) return null;
  const list = gitIn(task, ['rev-list', '--abbrev-commit', '--max-count=20', to, '--not', from]);
  if (!list) return null;
  const commits = list.split('\n').filter(Boolean);
  const stat = gitIn(task, ['diff', '--shortstat', from, to]) || '';
  return { commits, stat };
}
function namedFix(task, words, reviewed, tip) {
  if (!reviewed || !tip) return null;
  for (const word of words) {
    if (!/^[0-9a-f]{7,40}$/.test(word)) continue;
    const full = gitIn(task, ['rev-parse', '--verify', '--quiet', word + '^{commit}']);
    if (!full || full === reviewed) continue;
    if (gitIn(task, ['merge-base', '--is-ancestor', full, tip]) === null) continue;
    if (gitIn(task, ['merge-base', '--is-ancestor', full, reviewed]) !== null) continue;
    return full;
  }
  return null;
}

function refusal(mark, why) {
  return 'The review of ' + mark.commit.slice(0, 7) + ' says merge. Do not push. Reply on the PR, and file a ticket only for a finding that is a real bug or risk outside this PR.' +
    ' Only a merge of ' + mark.base + ' that clears a conflict may be pushed now, and after it only commits that change files the merge changed.' +
    (why ? ' Refused: ' + why : '') + ' PR: ' + mark.pr;
}

const splitZ = (git, args) => git(args).split('\0').filter(Boolean);
function listOf(files) {
  const shown = files.slice(0, 3).join(', ');
  return files.length > 3 ? shown + ' and ' + (files.length - 3) + ' more' : shown;
}

function judge(git, tip, reviewed, base) {
  if (tip === reviewed) return null;
  let out;
  try { out = git(['rev-list', '--parents', tip, '--not', reviewed].concat(base ? [base] : [])); } catch (e) { return 'git could not list the new commits.'; }
  const rows = out.split('\n').filter(Boolean).map((l) => l.split(' '));
  if (!rows.length) return isAncestor(git, tip, reviewed) ? null : 'the push does not build on the reviewed commit.';
  const fresh = new Map<any, any>(rows.map((r) => [r[0], r]));
  const merges = rows.filter((r) => r.length > 2);
  const allowed = new Set<any>();
  const bad = (sha, text) => 'commit ' + sha.slice(0, 7) + ' ' + text;
  for (const [sha, first] of merges) {
    if (first !== reviewed && !fresh.has(first)) return bad(sha, 'is a merge that does not continue from the reviewed commit.');
    try { for (const f of splitZ(git, ['diff', '--name-only', '-z', first, sha])) allowed.add(f); } catch (e) { return bad(sha, 'is a merge git could not read.'); }
  }
  for (const [sha, first, ...others] of rows) {
    if (others.length) continue;
    if (!first || !fresh.has(first)) return bad(sha, 'is new work, not a merge of the base or a fix after one.');
    let files;
    try { files = splitZ(git, ['diff', '--name-only', '-z', first, sha]); } catch (e) { return bad(sha, 'is a commit git could not read.'); }
    const extra = files.filter((f) => !allowed.has(f) && !generated(git, first, sha, f));
    if (extra.length) return bad(sha, 'changes ' + listOf(extra) + ', which the merge did not change.');
  }
  return null;
}
function generated(git, first, sha, file) {
  const rule = GENERATED[file];
  if (!rule) return false;
  if (!rule.loweredOnly) return true;
  try { return loweredOnly(git(['show', first + ':' + file]), git(['show', sha + ':' + file])); } catch (e) { return false; }
}
function isAncestor(git, a, b) {
  try { git(['merge-base', '--is-ancestor', a, b]); return true; } catch (e) { return false; }
}

function known(git, sha) {
  try { git(['cat-file', '-e', sha + '^{commit}']); return true; } catch (e) { return false; }
}

function check(git, mark, remote, lines) {
  const base = baseRef(git, mark.base, remote);
  for (const line of lines) {
    const [, local, , remoteSha] = line.trim().split(/\s+/);
    if (!local) continue;
    if (ZERO.test(local)) return { ok: false, why: 'it deletes the branch.', message: refusal(mark, 'it deletes the branch.') };
    if (remoteSha && !ZERO.test(remoteSha) && !known(git, remoteSha)) {
      const why = 'the remote branch has commit ' + remoteSha.slice(0, 7) + ', which this checkout has not fetched. Fetch first (git fetch), so the push can be judged against it.';
      return { ok: false, why, message: refusal(mark, why), tip: local };
    }
    const covered = !remoteSha || ZERO.test(remoteSha) || judge(git, remoteSha, mark.commit, base) === null;
    if (!covered) continue;
    const why = judge(git, local, mark.commit, base);
    if (why) return { ok: false, why, message: refusal(mark, why), tip: local };
  }
  return { ok: true };
}

function note(dir, line, onlyIfThere?) {
  const file = path.join(dir, REFUSED);
  try {
    if (onlyIfThere && !fs.existsSync(file)) return;
    fs.appendFileSync(file, JSON.stringify(Object.assign({ at: new Date().toISOString() }, line)) + '\n');
  } catch (e) { return; }
}

function refusalsOf(task) {
  const dir = task && task.worktree ? gitDirOf(task.worktree) : null;
  if (!dir) return { list: [], seen: 0 };
  let list: any[] = [];
  try { list = fs.readFileSync(path.join(dir, REFUSED), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { list = []; }
  let seen = 0;
  try { seen = Number(fs.readFileSync(path.join(dir, SEEN), 'utf8')) || 0; } catch (e) { seen = 0; }
  return { list, seen };
}
function repeated(list) {
  const last = list[list.length - 1];
  if (!last || last.allowed || !last.tip) return null;
  const same = list.filter((x) => !x.allowed && x.tip === last.tip);
  return same.length >= 2 ? last : null;
}
function markSeen(task, count) {
  const dir = task && task.worktree ? gitDirOf(task.worktree) : null;
  if (dir) fs.writeFileSync(path.join(dir, SEEN), String(count) + '\n');
}

function prePush(remote, input, cwd) {
  const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let mark;
  try { mark = JSON.parse(fs.readFileSync(path.join(git(['rev-parse', '--absolute-git-dir']), MARK), 'utf8')); } catch (e) { return { ok: true }; }
  if (!mark || !mark.commit) return { ok: true };
  const r = check(git, mark, remote || 'origin', String(input).split('\n'));
  try {
    const dir = git(['rev-parse', '--absolute-git-dir']);
    if (r.ok) note(dir, { allowed: true }, true); else note(dir, { pr: mark.pr, commit: mark.commit, tip: r.tip || null, why: r.why });
  } catch (e) { return r; }
  return r;
}

if (import.meta.main && process.argv[2] === '--pre-push') {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { input += d; });
  process.stdin.on('end', () => {
    const r = prePush(process.argv[3], input, process.cwd());
    if (!r.ok) { process.stderr.write('Push refused: ' + r.message + '\n'); process.exit(1); }
  });
}

export { statOf, namedFix, held, untoldLift, markLiftTold, RED_CI_TEXT, LIFTED, markOf, sync, gitDirOf, check, prePush, refusal, refusalsOf, repeated, markSeen, MARK, REFUSED, SEEN };
