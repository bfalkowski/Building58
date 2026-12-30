// The relay mechanic: the relay does the known unstick fixes a person made by hand, each from a rule
// (relay/rule-table.ts has the rows as data and says which one holds, for a task with a PR and for one with none; while the setting
// Run the mechanic from the rule table is off, the older relay/mechanic-plan.ts decides, with the same answers). It is the loop here: while the person's switch
// Let the mechanic clear known jams is on (Settings, off by default), on each PR watch interval (prWatchSeconds), for each
// task with a PR that is not done:
// begin(ctx, clock) ticks through config.every with the clock it is given (relay/clock.ts, the system clock by default), so a test moves the interval with the fake clock (relay/test/mechanic-clock.test.ts).
//   1. Read the PR from GitHub, its reviews and verdict (relay/reviews.ts, relay/autopilot.ts), its Dev's session
//      (relay/liveness.ts), the push hold of its checkout and the files it changes.
//   2. relay/mechanic-plan.ts picks at most one move. The loop does it: asks for a review (reviews.owe), moves the task
//      to in_review, marks it Done (autopilot.mergedYet), brings its Dev back (autopilot.bringBackHanded), lifts the push
//      hold and tells the Dev (autopilot.decideFix, today's ticket.ts fix), asks for a same-commit follow-up review when the Dev
//      answered a fix review with a description edit or a marked reply and no push (reviews.oweAnswer; the PR's lastEditedAt, read with gh api graphql because gh pr view has no such field
//      and the Dev's marked comments are read only for a PR whose last verdict is fix at its head and whose Dev is idle), or tells the Dev again once and then hands the PR to
//      the person (Needs you, relay/stuck.ts).
//      A task handed over as stalled whose Dev's session ended, with restarts left, brings its Dev back (stalled-gone, autopilot.restartHanded, which logs the dev-idle jam by the relay itself).
//      A task with no PR that was handed over because nothing moved, with its Dev gone, goes back to building when Autopilot can revive the Dev or start the ticket over (no-pr-gone, autopilot.backNoPr); it is tried again after a relay restart and every 6 hours.
//      A silent Dev whose transcript or screen shows its turn ended is marked idle and its task goes back (silent-ended).
//      A PR whose newest commit has been red while its Dev is idle, both for 30 minutes (the red-idle row of relay/wait-ladder.ts), goes to the person: one Needs you item naming the PR, and a dev-idle jam (red-idle). The time red is kept as redAt in the PR's record and restarts with a new head.
//   3. An action logs a jam by 'the relay' (relay/jams.ts), so the Metrics page counts it as fixed by the relay. A row
//      that is not safe, a protected file or a Dev at a question, is only listed on Needs you, as today, and the item
//      goes when the cause does.
// Each action is kept by PR, head commit and cause in RELAY_MECHANIC_FILE (mechanic.json in the state folder), so a second look,
// or a look after a restart, does not repeat it. A note counts as untaken after 5 times delivery's TOLD_CHECK, past its own retries. A move that fails is not kept, so the next look tries again.
// The ladder loop (relay/ladder.ts, ticket 1970) calls lookTask(channel, task) when the task's row in the work table is due: the same look as the tick makes, for one task, with the same keep, so a second look repeats nothing. It answers false when the tick is looking or the mechanic is off, and the row is then looked at again on the next pass.
// The mechanic merges nothing and moves no task of a person's other than those the rows name.
import * as state from './state.ts';
import { ciOf, lockedOf } from './autopilot-plan.ts';
import * as plan from './mechanic-plan.ts';
import * as table from './rule-table.ts';
import * as watchPlan from './pr-watch-plan.ts';
import * as prWatch from './pr-watch.ts';
import { livenessOf } from './liveness.ts';
import { claim } from './lockfile.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import * as reviews from './reviews.ts';
import * as autopilot from './autopilot.ts';
import * as setupFiles from './setup-files.ts';
import * as setupRung from './setup-rung.ts';
import * as pushHold from './push-hold.ts';
import * as delivery from './delivery.ts';
import * as jams from './jams.ts';
import * as stuck from './stuck.ts';
import * as config from './config.ts';
import * as gh from './gh.ts';
import * as wait from './wait-ladder.ts';
import { settled } from './settled.ts';
import { realClock } from './clock.ts';
import * as prComments from './pr-comments.ts';
import * as turnEnded from './turn-ended.ts';
import * as seatSteps from './seat-steps.ts';
import { oneLine } from './clean.ts';

const FILE = state.file('mechanic.json', 'RELAY_MECHANIC_FILE');
const PR_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/;
const BY = 'the relay';
const ON = () => config.get('mechanic');
const TABLE = () => config.get('ruleTable');
const WAIT = 5 * delivery.TOLD_CHECK;
const KEEP = 12 * 60 * 60 * 1000;

const ownsFile = claim(FILE);
let store: Record<string, any> = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOf((c) => files.isRecord(c) && files.isRecord(c.prs)));
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save the mechanic to ' + FILE + ': ' + e.message); }
}
const recOf = (channel, pr) => ((store[channel] || (store[channel] = { prs: {} })).prs[pr] || (store[channel].prs[pr] = { head: null, done: {} }));
const number = (pr) => '#' + pr.split('/').pop();
let ctx = null;
const log = (text) => { if (ctx) ctx.log('Mechanic: ' + text); };
const listId = (task) => 'mechanic ' + task.pr;

let looking = false;
async function tick() {
  if (looking || !ctx || !ON() || gh.paused()) return;
  looking = true;
  try {
    for (const channel of tasks.channels()) { await look(channel); await lookNoPr(channel); }
  } catch (e) { log(e.message); } finally { looking = false; settled('tick:mechanic'); }
}
const openTasks = (channel) => tasks.list(channel).filter((t) => t.state !== 'done' && PR_URL.test(t.pr || ''));
async function look(channel) {
  const list = openTasks(channel);
  for (const pr of Object.keys((store[channel] || { prs: {} }).prs)) if (!list.some((t) => t.pr === pr)) { delete store[channel].prs[pr]; stuck.clear(channel, 'mechanic ' + pr); save(); }
  for (const task of list) {
    try { await lookAt(channel, task, Date.now()); } catch (e) { log('Could not look at ' + task.pr + ': ' + e.message); }
  }
}
const BOOT = String(Date.now());
async function lookNoPr(channel) {
  for (const task of tasks.list(channel).filter((t) => !t.pr && t.state === 'waiting_on_you')) await lookNoPrTask(channel, task);
}
async function lookNoPrTask(channel, task) {
  const c = store[channel] || (store[channel] = { prs: {} });
  const noPr = c.noPr || (c.noPr = {});
  try {
    const h = autopilot.noPrHanded(channel, task);
    if (!h) return;
    const dev = terminal.find(channel, task.owner && task.owner.terminal);
    const left = await autopilot.noPrFacts(channel, task);
    const f = { task: { state: task.state, handedReason: h.reason }, dev: dev ? { state: livenessOf(dev, Date.now()).state } : null, tried: noPr[task.id], boot: BOOT, now: Date.now(), ...left };
    const move = TABLE() ? table.nextMove({ ...f, pr: null }) : plan.nextNoPr(f);
    if (!move) return;
    noPr[task.id] = { at: f.now, boot: BOOT };
    if (autopilot.backNoPr(channel, task, move.why)) {
      jams.record(channel, { kind: (TABLE() ? table : plan).jamOf(move.row), ticket: task.ticket || undefined, fix: oneLine('The relay did it: ' + move.why, 200), by: BY, worker: 'mechanic' });
      log('Task ' + task.id + ' (' + move.row + '): ' + move.why);
    }
    save();
  } catch (e) { log('Could not look at task ' + task.id + ': ' + e.message); }
}
async function lookTask(channel, task) {
  if (looking || !ctx || !ON() || gh.paused()) return false;
  looking = true;
  try {
    if (PR_URL.test(task.pr || '')) await lookAt(channel, task, Date.now());
    else if (!task.pr && task.state === 'waiting_on_you') await lookNoPrTask(channel, task);
  } catch (e) { log('Could not look at ' + task.id + ': ' + e.message); } finally { looking = false; }
  return true;
}
async function factsOf(channel, task, now) {
  const pr = await gh.pr(task.pr, task.repo);
  const head = pr.headRefOid;
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  const lv = livenessOf(dev, now);
  const verdict = autopilot.verdictOf(channel, task.pr);
  const merges = !!(verdict && verdict.kind === 'merge' && verdict.posted && verdict.commit === head);
  const ci = ciOf(pr.statusCheckRollup);
  const changed = pr.state === 'OPEN' && merges && ci === 'green' && task.state === 'changes_requested' ? await gh.files(task.pr, head, task.repo) : null;
  const move = pr.state === 'OPEN' && dev ? watchPlan.nextMove({
    pr, task: { state: task.state, autopilot: autopilot.movesIt(channel, task) }, dev: { state: lv.state, cause: lv.cause }, unpushed: null,
    review: reviews.stateOf(channel, task.pr), verdict, files: null, own: setupFiles.ownRepo(task.repo), leadMerges: false,
  }) : null;
  const answer = pr.state === 'OPEN' && dev && lv.state === 'idle' && verdict && verdict.kind === 'fix' && verdict.commit === head ? await answerOf(channel, task, pr) : null;
  const silent = task.state === 'waiting_on_you' && !!dev && lv.state === 'stuck' && lv.cause === 'silent';
  return {
    answer,
    turnEnded: silent && turnEnded.endedOf(seatSteps.fileOf(dev.cwd, dev.sessionId, process.env.CLAUDE_CONFIG_DIR), String(dev.shown || '').replace(/\s+/g, '')),
    restartsLeft: autopilot.restartsLeft(channel, task),
    task: { state: task.state, handedReason: autopilot.handedReasonFor(channel, task) },
    pr, ci, verdict,
    review: { owesFirst: reviews.owesFirst(channel, task.pr), running: !!(reviews.stateOf(channel, task.pr) || {}).running },
    dev: dev ? { state: lv.state, cause: lv.cause, since: lv.since, toldAt: dev.toldAt || 0, turnAt: dev.turnAt || 0 } : null,
    hold: pushHold.held(task), locked: changed ? lockedOf(changed, setupFiles.ownRepo(task.repo), setupRung.modeFor(task.pr, head, changed, setupFiles.ownRepo(task.repo))) : [],
    devWait: move && move.owner === 'Dev' && move.act === 'tell-dev' ? move.cause : null,
    done: recOf(channel, task.pr).done, now, wait: WAIT, redSince: null as number | null,
  };
}
const EDITED = 'query($o:String!,$n:String!,$p:Int!){repository(owner:$o,name:$n){pullRequest(number:$p){lastEditedAt}}}';
async function editedAt(link, repo) {
  const m = String(link).match(/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/);
  if (!m) return 0;
  const r = await gh.exec(['api', 'graphql', '-f', 'query=' + EDITED, '-f', 'o=' + m[1], '-f', 'n=' + m[2], '-F', 'p=' + m[3]], { cwd: repo, timeout: 20000 });
  if (r.err) { log('Could not read when ' + link + ' was edited: ' + oneLine(r.stderr || r.err.message, 200)); return 0; }
  try { return Date.parse(JSON.parse(r.stdout).data.repository.pullRequest.lastEditedAt) || 0; } catch (e) { return 0; }
}
async function answerOf(channel, task, pr) {
  const r = reviews.answerOf(channel, task.pr);
  if (!r || r.head !== pr.headRefOid) return null;
  const edited = await editedAt(task.pr, task.repo);
  let items = [];
  try {
    const got = await prComments.itemsOf(task.pr);
    if (!got.failed) items = got.items;
  } catch (e) { log('Could not read the comments of ' + task.pr + ': ' + e.message); }
  return { head: r.head, reviewedAt: r.reviewedAt, limit: r.limit, answeredAt: plan.answeredAt(edited, items, prComments.DEV_MARK) };
}
async function lookAt(channel, task, now) {
  const f = await factsOf(channel, task, now);
  const rec = recOf(channel, task.pr);
  const head = f.pr.headRefOid;
  if (rec.head !== head) { rec.head = head; rec.done = {}; rec.redAt = null; f.done = rec.done; }
  if (f.ci === 'red') rec.redAt = rec.redAt || now; else rec.redAt = null;
  f.redSince = rec.redAt;
  const move = TABLE() ? table.nextMove(f) : plan.nextFix(f);
  const id = listId(task);
  if (move && move.act === 'list') {
    const { fresh } = stuck.raise(channel, { kind: 'waits-on-state', id, text: 'PR ' + number(task.pr) + (task.ticket ? ' (' + task.ticket + ')' : '') + ': ' + move.why });
    if (fresh) log('PR ' + number(task.pr) + ' is listed, not fixed: ' + move.why);
    save();
    return;
  }
  stuck.clear(channel, id);
  if (!move) { save(); return; }
  if (await act(channel, task, move, f)) {
    rec.done[move.key] = new Date(now).toISOString();
    if (move.act !== 'restart-dev') jams.record(channel, { kind: (TABLE() ? table : plan).jamOf(move.row), ticket: task.ticket || undefined, pr: task.pr, fix: oneLine('The relay did it: ' + move.why, 200), by: BY, worker: 'mechanic' });
    log('PR ' + number(task.pr) + ' (' + move.row + '): ' + move.why);
  }
  save();
}
function tellDev(channel, task, key, text) {
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  delivery.save(channel, { key, terminal: dev ? dev.id : task.owner && task.owner.terminal, sessionId: dev ? dev.sessionId : task.owner && task.owner.sessionId, expiresAt: Date.now() + KEEP, text });
}
async function act(channel, task, move, f) {
  const pr = task.pr, head = f.pr.headRefOid;
  if (move.act === 'mark-done') { await autopilot.mergedYet(channel, task); return task.state === 'done'; }
  if (move.act === 'ask-review') {
    const dev = terminal.find(channel, task.owner && task.owner.terminal);
    const what = reviews.owe(channel, pr, { from: (dev && dev.cwd) || task.worktree || task.repo, dev, head });
    return what === 'its first review';
  }
  if (move.act === 'ask-same-review') {
    const dev = terminal.find(channel, task.owner && task.owner.terminal);
    return reviews.oweAnswer(channel, pr, { from: (dev && dev.cwd) || task.worktree || task.repo, dev, head }) === 'a follow-up review of the same commit';
  }
  if (move.act === 'to-in-review') {
    tasks.setState(channel, task, 'in_review', BY, 'The relay: ' + move.why + ' Autopilot merges it from review.');
    return true;
  }
  if (move.act === 'mark-idle') {
    const dev = terminal.find(channel, task.owner && task.owner.terminal);
    if (!dev || task.state !== 'waiting_on_you') return false;
    terminal.markIdle(dev);
    return autopilot.backFromSilent(channel, task, move.why);
  }
  if (move.act === 'restart-dev') return autopilot.restartHanded(channel, task, move.why)[0] < 400;
  if (move.act === 'bring-back') return autopilot.bringBackHanded(channel, task)[0] < 400;
  if (move.act === 'lift-hold') return autopilot.decideFix(channel, task, BY)[0] === 200;
  if (move.act === 'tell-again') {
    tellDev(channel, task, 'mechanic-again ' + pr, prWatch.TEXT[f.devWait](pr, head));
    return true;
  }
  if (move.act === 'red-idle') return true;
  if (move.act === 'hand-over') {
    stuck.raise(channel, { kind: 'handed-over', id: 'pr ' + pr, text: 'PR ' + number(pr) + (task.ticket ? ' (' + task.ticket + ')' : '') + ' waits on you: ' + move.why });
    return true;
  }
  return false;
}

function begin(relayCtx, clock = realClock) {
  ctx = relayCtx;
  config.every('prWatchSeconds', tick, 5000, 1000, clock, true);
}

function redIdleItems(channel) {
  const out = [];
  for (const [pr, rec] of Object.entries(((store[channel] || { prs: {} }).prs) as Record<string, any>)) {
    if (!rec.redAt || !rec.head || !rec.done['red-idle red idle ' + rec.head]) continue;
    out.push({ id: 'red-idle|' + pr + '|' + rec.head, pr, line: oneLine('The pipeline of PR ' + number(pr) + ' is red and its Dev has been idle for ' + Math.round(wait.LIMITS.redIdleMs / 60000) + ' minutes. Open its session and tell it to fix the PR, or take it over.', 400) });
  }
  return out;
}

export { begin, tick, lookTask, redIdleItems };
