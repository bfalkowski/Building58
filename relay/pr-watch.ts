// The PR watch: the relay keeps every open task PR moving by reading its state on a timer, not by waiting
// for a hook (T-106). A missed hook, a closed page, a relay restart or a quiet push then costs one look, not a
// night.
//
// While the person's switch Watch each open PR is on (Settings, off by default), every prWatchSeconds (120):
//   1. Each task with an open PR is read: the PR from GitHub (gh pr view: head, checks, mergeable), what the
//      relay keeps about its reviews (relay/reviews.ts) and verdicts (relay/autopilot.ts), its Dev's session
//      (relay/liveness.ts), and the commits in its Dev's checkout that the PR does not have.
//   2. relay/pr-watch-plan.ts says who owes the next move, and what to do about it:
//      - no review read the head: ask relay/reviews.ts for one, within its limit on automatic reviews;
//      - blocking findings, a conflict with main, a failed check, or commits the idle Dev has not pushed: tell the
//        Dev, as a saved message (relay/delivery.ts), which checks that a turn began after it and else marks the
//        Dev stuck (T-100);
//      - reviewed at the head, green and clean: tell the Lead. One that changes CLAUDE.md or the constitution,
//        or the room's setup in the relay's own repo (relay/setup-files.ts), waits on the person.
//   3. Each PR has one line: who it waits on, and for how long. The Floor, the Board and ticket.ts floor show it.
//      A PR that waits on anyone but the person for prWatchWaitMinutes (60) waits on the person, and the chat
//      board says so once.
// Before it reads the PRs, each look opens the PR of a task that has none when its Dev's turn has ended with the branch pushed and commits
// ahead of its base (relay/pr-open.ts, ticket 2017): auto mode can refuse a Dev's gh pr create, and the pushed work would wait for a person.
// When the Dev's session was refused a gh pr create (its PermissionDenied command, relay/terminal.ts) and the relay then opens the PR, the rule-table
// row pr-create-refused (relay/rule-table.ts, ticket 2018) logs a jam of kind pr-create-refused by 'the relay', worker mechanic, so Metrics counts it.
// A red head's message names each failing check with its link and the last 20 lines of its log (relay/failing-checks.ts), and goes again when the set of failing checks changes.
// Each look also keeps the pipeline's result for the PR's head in the task's history (type ci, head, result red
// or green; a pending pipeline is not kept), once for each head and result, so the COO counts PRs CI sent back.
// A head whose newest runs were only cancelled (pipeline.cancelledOf) is not told to its Dev: relay/ci-cancelled.ts reruns it.
// For a head whose failed checks the pipeline read names (relay/pipeline.ts), the tell of a red head is the flake sweep's (relay/flake.ts), which reruns a red merge commit first, so the watch does not tell it.
// Each action is kept by PR, head commit and cause in RELAY_PR_WATCH_FILE, so a second look, or a look after a
// restart, does not do it again. With RELAY_TEST_SETTLED=1 each look that ran ends with the settled line tick:pr-watch (relay/settled.ts). A task that Autopilot moves is left to it. The watch merges nothing.
import * as state from './state.ts';
import { ciOf } from './autopilot-plan.ts';
import * as plan from './pr-watch-plan.ts';
import * as flakePlan from './flake-plan.ts';
import { livenessOf } from './liveness.ts';
import { claim } from './lockfile.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import * as reviews from './reviews.ts';
import * as autopilot from './autopilot.ts';
import * as setupFiles from './setup-files.ts';
import * as setupRung from './setup-rung.ts';
import { unpushedIn } from './merge-hold.ts';
import * as delivery from './delivery.ts';
import * as chat from './chat.ts';
import * as config from './config.ts';
import * as gh from './gh.ts';
import * as stuck from './stuck.ts';
import * as pipeline from './pipeline.ts';
import * as failing from './failing-checks.ts';
import { openFor } from './pr-open.ts';
import { TRIES } from './pr-open-plan.ts';
import * as table from './rule-table.ts';
import * as jams from './jams.ts';
import { oneLine } from './clean.ts';
import { settled } from './settled.ts';

const FILE = state.file('pr-watch.json', 'RELAY_PR_WATCH_FILE');
const PR_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/;
const ON = () => config.get('prWatch');
const LATE = () => config.get('prWatchWaitMinutes') * 60 * 1000;
const KEEP = 12 * 60 * 60 * 1000;

const ownsFile = claim(FILE);
let store: Record<string, any> = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOf((c) => files.isRecord(c) && files.isRecord(c.prs)));
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save the PR watch to ' + FILE + ': ' + e.message); }
}
const chOf = (channel) => store[channel] || (store[channel] = { prs: {} });
const number = (pr) => '#' + pr.split('/').pop();
let ctx = null;
const log = (text) => { if (ctx) ctx.log('PR watch: ' + text); };

import * as conflictText from './conflict-text.ts';
import { localOnly } from './local-only.ts';
const TEXT = {
  push: (pr, n) => 'Your checkout has ' + n + ' commit' + (n === 1 ? '' : 's') + ' that your PR ' + pr + ' does not have. Push them with a plain git push, so the PR holds all your work and gets its review.',
  conflict: (pr) => conflictText.first(pr),
  red: (pr, head) => flakePlan.redText(pr, head),
  fix: (pr, head) => 'The review of your PR ' + pr + ' at ' + head.slice(0, 7) + ' has blocking or fix-now findings. Read it with gh pr view ' + pr + ' --comments, fix each blocking and fix-now finding on your branch, and push. Do not push for its follow-up findings.',
  ready: (pr, head, ticket) => 'PR ' + pr + (ticket ? ' (' + ticket + ')' : '') + ' is reviewed at its head ' + head.slice(0, 7) + ' with a merge verdict, its checks are green, and GitHub can merge it cleanly. Check it, and mark it with ticket.ts ready (run it bare to see how). If you may merge it and the merge conditions hold, merge it; if not, tell the person it is ready. This is from the relay\'s PR watch and grants nothing.',
};

let looking = false;
async function tick() {
  if (looking || !ctx || !ON() || gh.paused()) return;
  looking = true;
  try {
    for (const channel of tasks.channels()) { await openMissing(channel); await look(channel); }
  } catch (e) { log(e.message); } finally { looking = false; settled('tick:pr-watch'); }
}
const sweepTells = (pr, head) => plan.sweepTells(pipeline.on() ? pipeline.of(pr) : null, head);
const OPENS = ['building', 'changes_requested', 'waiting_on_you'];
async function openMissing(channel) {
  const c = chOf(channel);
  for (const task of tasks.list(channel)) {
    if (task.pr || !OPENS.includes(task.state) || !task.worktree || !task.branch) continue;
    try {
      const now = Date.now(), dev = terminal.find(channel, task.owner && task.owner.terminal), lv = livenessOf(dev, now);
      const tries = (c.opens || {})[task.id];
      const out = await openFor(task, lv.state, lv.since == null ? 0 : now - lv.since, !!task.devStopped, tries);
      if (!out.head || out.why) continue;
      (c.opens || (c.opens = {}))[task.id] = { head: out.head, n: out.error ? (tries && tries.head === out.head ? tries.n : 0) + 1 : TRIES };
      save();
      if (out.error) { log('Could not open the PR of ' + task.branch + ': ' + out.error); continue; }
      if (!out.url) continue;
      tasks.attach(channel, task, out.url);
      const refused = table.nextMove({ task: { id: task.id, state: task.state }, pr: null, dev: { state: lv.state }, denied: dev && dev.denied, done: {}, now, wait: 0 });
      if (refused) jams.record(channel, { kind: table.jamOf(refused.row), ticket: task.ticket || undefined, pr: out.url, fix: oneLine('The relay did it: ' + refused.why, 200), by: 'the relay', worker: 'mechanic' });
      const said = (task.ticket ? task.ticket + ': ' : '') + 'its Dev ended with the branch pushed and no PR, so the relay opened ' + out.url + ' from ' + (out.from === 'file' ? 'the Dev\'s body file' : 'the commit messages') + '.';
      chat.announce(channel, said, task.ticket);
      log(said);
    } catch (e) { log('Could not open the PR of ' + task.branch + ': ' + e.message); }
  }
}
const openTasks = (channel) => tasks.list(channel).filter((t) => t.state !== 'done' && PR_URL.test(t.pr || ''));
async function look(channel) {
  const c = chOf(channel), list = openTasks(channel);
  for (const pr of Object.keys(c.prs)) if (!list.some((t) => t.pr === pr)) forget(channel, pr);
  for (const task of list) {
    try { await lookAt(channel, task, Date.now()); } catch (e) { log('Could not look at ' + task.pr + ': ' + e.message); }
  }
}
function forget(channel, pr) {
  stuck.clear(channel, 'pr ' + pr);
  delete chOf(channel).prs[pr];
  delivery.drop(channel, 'pr-watch ' + pr); delivery.drop(channel, 'pr-watch-lead ' + pr);
  save();
}
function keepCi(task, head, result) {
  if (!plan.ciKept(task.history, head, result)) return;
  tasks.record(task, { type: 'ci', head, result });
  tasks.save();
}
const setupOf = (task, head, files, enabled?) => (files ? setupRung.modeFor(task.pr, head, files, setupFiles.ownRepo(task.repo), enabled) : undefined);
async function lookAt(channel, task, now) {
  const pr = await gh.pr(task.pr, task.repo);
  if (pr.state !== 'OPEN' || !pr.headRefOid) { forget(channel, task.pr); return; }
  const head = pr.headRefOid;
  keepCi(task, head, ciOf(pr.statusCheckRollup));
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  const lv = livenessOf(dev, now);
  const unpushed = await unpushedIn(task.worktree || (dev && dev.cwd), head);
  const verdict = autopilot.verdictOf(channel, task.pr);
  let files = null;
  if (ciOf(pr.statusCheckRollup) === 'red' || (verdict && verdict.kind === 'merge' && verdict.posted && verdict.commit === head)) {
    files = await gh.files(task.pr, head, task.repo);
  }
  const from = (dev && dev.cwd) || task.worktree || task.repo;
  if (from && reviews.owesFirst(channel, task.pr)) log('PR ' + number(task.pr) + ' had no review of ' + head.slice(0, 7) + ': ' + reviews.owe(channel, task.pr, { from, dev, head }) + '.');
  if (from && autopilot.movesIt(channel, task) && reviews.owesFollowUp(channel, task.pr, head)) log('PR ' + number(task.pr) + ' had no review of ' + head.slice(0, 7) + ': ' + reviews.owe(channel, task.pr, { from, dev, head }) + '.');
  const lead = terminal.leadOf(channel);
  const move = plan.nextMove({
    pr, task: { state: task.state, autopilot: autopilot.movesIt(channel, task) },
    dev: dev ? { state: lv.state, cause: lv.cause } : null,
    unpushed: unpushed ? unpushed.count : null,
    review: reviews.stateOf(channel, task.pr), verdict, files, own: setupFiles.ownRepo(task.repo), setup: setupOf(task, head, files),
    leadMerges: !!(lead && lead.merge && !autopilot.isOn(channel)),
  });
  const rec = chOf(channel).prs[task.pr] || (chOf(channel).prs[task.pr] = { done: {} });
  Object.assign(rec, plan.track(rec, move, head, now, config.get('prWatchSeconds') * 1000));
  const checks = move.cause === 'red' ? pipeline.failedOf(pr.statusCheckRollup) : [];
  const key = plan.keyOf(move, head, unpushed) + (checks.length ? ' ' + failing.signatureOf('', checks) : '');
  const cancelled = move.cause === 'red' && pipeline.cancelledOf(pr.statusCheckRollup).length > 0;
  if (move.act && !cancelled && !rec.done[key]) {
    await act(channel, task, move, { head, dev, unpushed, review: reviews.stateOf(channel, task.pr), checks });
    rec.done[key] = new Date(now).toISOString();
  }
  const late = plan.lateness(move, rec.since, now, LATE());
  rec.late = late ? late.why : null;
  if (late && !rec.done[plan.lateKeyOf(move, head)]) {
    rec.done[plan.lateKeyOf(move, head)] = new Date(now).toISOString();
    stuck.raise(channel, { kind: 'handed-over', id: 'pr ' + task.pr, text: 'PR ' + number(task.pr) + (task.ticket ? ' (' + task.ticket + ')' : '') + ' waits on you: ' + late.why });
    chat.announce(channel, 'PR ' + number(task.pr) + (task.ticket ? ' (' + task.ticket + ')' : '') + ' waits on you: ' + late.why, task.ticket);
    log('PR ' + number(task.pr) + ' waits on the person: ' + late.why);
  }
  rec.done = plan.kept(rec.done, head);
  save();
}
async function act(channel, task, move, { head, dev, unpushed, review, checks }) {
  const pr = task.pr;
  if (move.act === 'review') {
    const what = reviews.owe(channel, pr, { from: (dev && dev.cwd) || task.worktree || task.repo, dev, head });
    log('PR ' + number(pr) + ' had no review of ' + head.slice(0, 7) + ': ' + what + '.');
  } else if (move.act === 'tell-dev') {
    if (move.cause === 'red' && ((review && review.red === head) || sweepTells(pr, head))) return;
    let text = move.cause === 'push' ? TEXT.push(pr, unpushed.count) : TEXT[move.cause](pr, head);
    if (move.cause === 'red' && checks.length) text += '\nThe failing checks:\n' + await failing.textOf(checks, task.repo);
    delivery.save(channel, { key: 'pr-watch ' + pr, terminal: dev.id, sessionId: dev.sessionId, expiresAt: Date.now() + KEEP, text });
    log('Told the Dev of PR ' + number(pr) + ': ' + move.why);
  } else if (move.act === 'tell-lead') {
    delivery.save(channel, { key: 'pr-watch-lead ' + pr, to: 'lead', expiresAt: Date.now() + KEEP, text: TEXT.ready(pr, head, task.ticket) });
    log('Told the Lead PR ' + number(pr) + ' is ready: ' + move.why);
  }
}

function lineOf(channel, task, now?) {
  if (!ON() || !task || !task.pr) return null;
  const r = store[channel] && store[channel].prs[task.pr];
  if (!r || !r.owner) return null;
  return plan.lineOf(r.late ? Object.assign({}, r, { owner: 'you', why: r.late, late: true }) : r, now || Date.now());
}

gh.waiting((pr) => Object.values<any>(store).some((c) => c && c.prs && c.prs[pr] && c.prs[pr].owner === 'you'));
function moveOf(channel, pr) {
  const r = ON() && store[channel] && store[channel].prs[pr];
  return r && r.owner ? { owner: r.owner, cause: r.cause, why: r.why } : null;
}

async function handle(req, res, channel, rest, rctx) {
  if (rest !== '/pr-watch') return false;
  const deny = localOnly(req, rctx.port);
  if (deny) { rctx.problem(res, 403, 'local_only', deny); return true; }
  if (req.method !== 'GET') { rctx.problem(res, 404, 'not_found', 'The PR watch answers GET. Turn it on or off in Settings.'); return true; }
  if (rctx.agent) { rctx.problem(res, 401, 'unauthorized', 'Sessions read the PR watch\'s lines on the Floor.'); return true; }
  const now = Date.now();
  const prs = openTasks(channel).map((t) => Object.assign({ pr: t.pr, task: t.id, ticket: t.ticket || null, head: ((store[channel] || { prs: {} }).prs[t.pr] || {}).head || null }, lineOf(channel, t, now) || {}));
  rctx.send(res, 200, { ok: true, on: ON(), every: config.get('prWatchSeconds'), waitMinutes: config.get('prWatchWaitMinutes'), prs });
  return true;
}

function begin(relayCtx) {
  ctx = relayCtx;
  config.every('prWatchSeconds', tick, 5000, 1000, undefined, true);
}

export { handle, begin, lineOf, moveOf, tick, TEXT, setupOf };
