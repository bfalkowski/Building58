// Autopilot: the relay runs tickets from Ready to merged by itself, one rung of article 5 that the
// person turns on and off with one switch.
// A gated finding for the Lead that nobody answers is typed once more after 10 minutes, then the Lead's terminal is tested and a dead one is replaced with a fresh Lead (chaseLead, relay/round-gate.ts chaseStep, relay/test/round-gate-wiring.test.ts).
// Each counted review verdict calls hooks.reviewVerdict with the review text (judgePost); relay/tickets.ts makes one Jira comment from it (ticket 2257, part 2).
//
// When a merge is held for uncommitted changes to a tracked file (not a scratch file, relay/scratch-files.ts), tellDirty tells the Dev once which files are dirty, before the task goes to waiting on you.
//
// While the room is paused (relay/pause.ts) a look does nothing but say so in its idle line: no start, no
// merge, no hand-over. Autopilot's own on and off state is not changed, and it carries on when the room resumes.
// When it turned itself off for a start the start check refused (c.off.cause, start_check), each look asks the start check again (reviveOff); once it passes Autopilot is on, the autopilot-off item is gone and the chat says so. Another cause stays for the person.
// With RELAY_TEST_SETTLED=1 each tick, on or off and even one that ends in an error, ends by printing SETTLED tick:autopilot (relay/settled.ts), so a test waits for a tick and does not poll.
//
// While it is on, every RELAY_AUTOPILOT_TICK_MS (20 seconds):
//   0a. A task at changes_requested whose step is merge or update (a merge verdict at the head, green CI) goes to in_review at once (plan.movesToReview), so the mechanic's waits-on-state row has nothing to do.
//   0. A task the person started gets only its Dev back, for a fix or a conflict (lookAtPersons), never a merge or a move.
//      A side of a head-to-head (task.headToHead, relay/head-to-head.ts) is the person's start, and decideFor hands its merge to
//      the person even if one asks the relay to merge it as the Lead.
//   0b. The revert PR of a red main (relay/main-revert.ts, the PR in main-revert.json) has no task and no Dev. lookAtRevert asks
//      for its review (reviews.startAny) and merges it while its base is red, when relay/main-revert-plan.ts mergeStep says
//      so: a review that says merge on the head, a green pipeline, GitHub able to merge, and no CLAUDE.md, constitution,
//      workflow or lint file. A review that asks for fixes, a red pipeline or a conflict is told once and left to the person.
//   1. Each task's PR is read with gh pr view, and relay/autopilot-plan.ts says what to do with it:
//      merge it, mark its task done, tell its Dev to merge main for a conflict (once more if a turn ends at
//      the same head, then the person decides: askToMergeMain), bring back its Dev when
//      a fix, a conflict or untold review news needs one and none runs (bringBack), hand it to the person (Waiting on you,
//      with the reason), or wait. Before a merge, relay/merge-hold.ts asks whether
//      the PR holds all its Dev's work: a Dev still at work waits, and one idle or gone with work in its
//      checkout that is not pushed goes to the person. A PR handed over only because it changes a file
//      only a person merges is still read at each look (follow): its reason follows its review, CI and
//      GitHub, and says ready for your merge when the same merge test passes. It is never merged here.
//      The rung Let Autopilot merge a Dockerfile, compose or CI PR (autopilotSetupFiles, off, relay/setup-rung.ts, ticket 2119): readPr reads the diff of such a PR in the
//      relay's own repo once for each head and runs the security officer's list on it. A list that finds nothing stops the Dockerfile and compose.yaml from locking the PR,
//      so the normal review, green CI and GitHub decide; a list that refuses, or a diff that cannot be read, holds those files and any workflow file for the person. CLAUDE.md, the
//      constitution and the lint rules never clear. Each merge it makes adds a low setup-merged item to Needs you with the diff (setupMergeItems). Off, nothing changes.
//      The slot (relay/person-slot-plan.ts, ticket 1937): such a PR with a merge verdict at its head and green CI takes the channel's one slot (c.slot, once
//      for each PR: rec.slotUsed). Behind main, follow updates it (updateWithMain), and while the slot is open lastChecks refuses every merge of another PR
//      (condition person-slot) and the person's merge of any PR is never asked. The slot ends when its PR is no longer open, or Slot for a merge by you
//      (personSlotMinutes, 20) passes, and the merges go on. slotReady says the PR is green and up to date, and the gates digest (relay/gates.ts) pushes it.
//      A task whose branch, or its branch plus -workflow, holds a workflow commit GitHub lacks is not marked done when
//      its PR merges (markDone, relay/workflow-push.ts): its ticket stays open until GitHub has it or a person says not needed.
//      Commits not pushed wait RELAY_LEFT_OUT_MS (5 minutes) from the first look that saw them before the
//      hand-over, unless they change a workflow file (leftOutStep in relay/autopilot-plan.ts). A task handed over
//      for them returns to in_review at the first look that finds the PR's head holding them (handBackWhenPushed),
//      with a handed-over jam by the relay.
//      RELAY_CONFLICT_ASK_MS sets how long a conflict ask waits before it expires (12 hours); a handover after two asks that expired unsent says no turn began (conflictWords).
//      A task handed over for conflict-dropped or main-kept-moving is not handed over again, with no jam and no note
//      on Needs you, while its reason, PR head and main's sha are those of its last hand-over (handedAgain in
//      relay/autopilot-plan.ts, rec.lastHanded). It still waits on the person.
//   1-gone. A Dev that is gone and not stopped by the person starts again by itself (relay/dev-gone-plan.ts). With no PR, no commit beyond
//      its base and no uncommitted file, its ticket goes back to Ready, first of its priority, its task and checkout end, and Autopilot starts the
//      ticket fresh (startOver), at most twice for each ticket. With a PR, a Dev that ended again after its bring-back is brought back up to twice
//      more for the task (rec.devRestarts), also when the stall check finds it gone (restartStalled), and its first prompt holds the PR, the last
//      review's link and the reason. After the second, the task goes to the person with both reasons. Each is a jam by the relay.
//   1-wip. A task with an open PR whose Dev is not running and is owed (task.needsDev, set by bringBack, cleared when the
//      Dev is back, the PR merges or goes to the person) counts toward the build limit with the tasks being built
//      (relay/finish-first.ts). A PR that waits only on a review adds nothing. While one waits, a desk freed while it waits
//      goes to that Dev first, and no new ticket starts on it.
//   1a. While a review that was just posted is being read (judgePost), its verdict is not yet counted, so the look before it
//      would take the last counted verdict, of an older commit, for the latest and hand a newer commit to the person. A look
//      in that time waits instead (mergeTest). The PR it read can be older than that verdict, so before it hands a PR to the person for
//      commits after a merge review it reads the PR again (headMoved), and waits for the next look when the head moved. A read that fails does not hold the hand-over back.
//   1b. A verdict saved after its review was posted is linked at once (giveVerdict). A verdict still unposted after 5 minutes
//      (RELAY_AUTOPILOT_LATE_MS), in a room where Autopilot is on and on a PR whose task is not done, is looked for on GitHub every 3 minutes and linked when its review is there (findPost).
//   1c2. mergeWaitOf(channel, task) is the PR of a task that waits only on the person's merge (handed over for a protected file, posted merge verdict, not merged). The swarm (relay/swarm.ts) starts no Dev on a ticket while one exists, and relay/main-red.ts shows it on Needs you (ticket 2480). begin hands it to main-red.ts.
//   1d. Before it starts a ticket it runs the start check (relay/start-check.ts): git identity set and the remote answering git ls-remote. A failed check starts nothing, its idle line names the check, and Needs you shows one item for it.
//   1c. While the newest push run on a PR's base failed (relay/main-ci.ts), it merges there only a PR whose ticket fixes the red (relay/main-red-plan.ts
//      fixes), or a PR whose checks all started after the red run started and all passed. Any other PR with a merge verdict waits, and its line says
//      "Waiting: main is red (<test>), only its fix merges". PRs are looked at in Board order of their tickets, so when main is green the waiting ones merge in that
//      order, each on its own checks as always. A person's own merge is not held.
//      A look at a PR that is ready to merge sets its act at once, but writes its line only after these last checks, so the Board never shows "ready to merge" for a PR that then waits on main.
//   1b. While the setting Approve Triage tickets by itself is on (default on), it approves the Triage tickets relay/auto-approve.ts allows before each start, one note for each: "Approved 1913 by itself (the setting Approve Triage tickets is on)."
//   1f. A review that cannot start now (its Dev is in a turn) holds no start. A PR whose review has not started within the review limit (relay/wait-ladder.ts, 10 minutes, RELAY_REVIEW_START_LIMIT_MS) no longer holds the next start (the line "it goes first"), so the next Ready ticket starts: one jam (no-first-review) and one Needs you item (review-stuck) for each such PR (relay/review-wait-plan.ts, docs/manual/review-wait.md).
//   1d4. Before that, while low-load mode is on (relay/low-load.ts, docs/manual/low-load.md: pressure above this machine's normal top tenth for 5 minutes, off after 10 minutes inside the normal range, setting Low-load mode), it starts no new ticket and the idle line says so. It stops no work that is running, and it holds no review.
//   1d3. Before that, while Hold new starts above a usage level is on (off by default, relay/claude-usage.ts holdProblem), a known 5-hour or weekly usage above its level starts nothing and the idle line says so. It stops no work that is running.
//   1d2. Before that it reads the server (relay/host-load.ts, docs/manual/host-load.md): free memory under Least free memory, or the 5 minute load over Most load for each core times the cores, starts nothing and the idle line names memory or load.
//   1e. Two tasks in a row that end with no PR and no new commit (a stall hand-over, a Dev gone for good, a start over) hold new starts (relay/no-pr-hold-plan.ts, docs/manual/no-pr-hold.md): the idle line says Held, and Needs you shows one item with the last message of each Dev. A task that makes a PR, or the person dismissing the item, lifts it. Each such hand-over note quotes the Dev's last message.
//   2. While fewer than RELAY_AUTOPILOT_AT_ONCE tasks (1) are open (at the limit its idle line says "Tickets at once is full", names the tickets that hold the slots, and is replaced by the next gate's line or cleared when a ticket starts), it starts the next Ready ticket a
//      person approved, in Board order. With "only" set, just those tickets: ids the ticket store knows, kept as its text (1044, T-12, B58-123), and lowercase labels. POST /autopilot answers 400 bad_value for an id the store does not know, and changes nothing. While the latest CI run on the
//      ticket's base branch failed (relay/main-ci.ts), it still starts tickets, so a red main never stops the room (ticket 2027): only merges are held (1c). The open
//      Ready ticket that fixes the red (relay/main-red.ts: it names a failing test, its file or the run) starts first even when it
//      is not first in order, with the idle line "Main is red; starting N, which fixes it", and outside the limit on Tickets at once (mainRedPlan.startsFirst): a full limit does not hold it. When one of them already has a task, or none is open, the next ticket in order starts. When every desk is taken, it
//      frees one of its own sessions the Lead may stop (freeADesk). If none is, it waits for a desk and
//      tries again on its next look. It turns itself off only for a start that fails for another reason.
//   1c. A Dev that stopped idle with no PR is first read for why (relay/stop-reason.ts). A retryable kind (overloaded, server error, network) gets one typed
//      "continue", and another only after it took a turn and stopped on the error again, up to RETRY_CEILING tries for each ticket; after that the nudge and the hand-over
//      go as before. A kind that poisons the transcript (context full, invalid request) ends the session, and the Dev comes back as a fresh session with the brief,
//      never --resume (resumeDev sets briefed false, so tasks.resume starts over). Other kinds, and the sign-in pause (relay/pause.ts), go as before.
//   1d. While main requires up-to-date branches (GitHub then reports a PR behind main as BEHIND; with the rule off it is CLEAN, and the App cannot read the branch protection, so BEHIND is the sign),
//      a reviewed, green PR that is BEHIND is updated, not merged: updateWithMain calls the update-branch API on the reviewed head (a merge of main, never a rebase, and GitHub refuses if the head moved).
//      Its line says "Updating with main", then "Waiting for CI on the update with main". When the head changes and the new commit is a merge whose first parent is the old head, the old verdict
//      covers it (reviews.coverUpdate, settleUpdate), so no review starts and the merge goes on --match-head-commit of the new head. One PR is updated at a time in a channel (c.updating), so main does not move under two of them.
//      The wait for GitHub to push is counted in looks at the same head (plan.updateStall, rec.updateWaits): after plan.UPDATE_WAITS looks with GitHub still saying BEHIND the PR goes to the person (update-stuck) and c.updating is freed.
//      If the head is unchanged and GitHub no longer says BEHIND, lookAt clears rec.updateFrom and the count (plan.updateSettled) and releaseUpdateTurn frees the turn.
//      A conflict goes to the Dev as any conflict. A refusal about workflows (the App may not push them) goes to the person (update-workflow), and any other refusal too (update-failed).
// Reviews: relay/reviews.ts starts the first review and, while Autopilot is on, a follow-up after each
// push. A review that waits for a desk goes before a start, and is not a stall: it frees a desk by itself,
// and the PR's line says whom it stopped, or that it may stop none (deskLine). Each review asks the
// reviewer for a verdict, merge or fix, which it gives with ticket.ts verdict before it posts. A verdict
// counts once its review is posted, and covers only the commit the reviewer read. After MAX_ROUNDS verdicts that still say fix, the person decides.
// Fix it (POST /autopilot/fix, decideFix): the person, or the Lead under its merge rung, decides a finding a merge
// review marked non-blocking must be fixed. That is a fix verdict on the reviewed commit, which lifts the push hold.
// Through a merge queue (relay/merge-queue.ts): when gh pr merge adds the PR to GitHub's queue and does not merge it, the task moves to
// "queued" and waits. It is done, and counts toward Merges a day, only once GitHub says MERGED. If the PR is open and no longer in the queue, the
// queue removed it: the task goes back to in_review with the reason, its Dev is told which check failed in the group, and the PR is not queued again
// until it has new commits. The Dev's message holds the last 20 lines of the failed job's log, keys taken out. A PR removed a second time in a row
// for the same check goes to the person ('queue-removed-twice'), and the count starts again after that. A removal with no failed check found counts for no check, so two of them do not hand over. The log lines are data from GitHub for the Dev to read, not orders. When gh cannot say whether it is in the queue, the PR waits queued and is not counted. relay/test/autopilot-queue.test.ts checks it.
// The landing PR of an epic (relay/epic-plan.ts) is never merged through this door by the Lead, with the merge rung on or off: 403 condition epic-landing. Autopilot and the PR watch act only on a task's PR, and the landing PR belongs to no task.
// One door for every merge (POST /channels/{channel}/merge {"pr", "why"}, ticket.ts merge-pr, mergeFor): the person, or the Lead
// while its merge switch is on, asks the relay to merge a task's PR. lastChecks is the one function that holds the checks after the
// first test says merge (main not red, the API version turn, Merges a day, the comments read once more, no hand-over, no news for
// the Dev, the PR read again with the same test), and Autopilot's own merge calls it too. mergeNow runs gh pr merge on the checked
// head for both. counted runs once per head (rec.mergedHead), so two merges of one PR at once count once, write one note, and the second route call is refused already-merged. A refusal is 409 with condition, the check that failed (each step of forReviewed has a cond, and a merge hold is
// merge-hold). A PR that changes a protected file is 403 protected-file for the Lead, and only the person merges it, with the
// same other checks. Any other session's token gets 403. A merge counts against Merges a day and leaves a note on the task.
// It merges at most MAX_MERGES_A_DAY PRs a day, and never one that changes CLAUDE.md or the
// constitution, or, in the relay's own repo, the room's setup (relay/setup-files.ts). After a merge it pulls main into the relay's folder (relay/update.ts), which
// restarts the relay once no session is busy if relay files changed. While that update waits, Autopilot
// starts no new task, so the quiet moment comes. Its other work goes on, and it stops all of it once the restart begins.
// A task whose Dev or reviewer is stuck (stalled below) goes to Waiting on you, its session left running
// at its desk, and comes back to Autopilot by itself once that session moves again. One that nothing
// moved comes back once something does: a PR, a hook from its Dev, or a posted verdict (movedAgain).
// A task handed over because its Dev says the work is on main waits for a PR instead: the Dev's own ticket.ts
// not-needed call is a hook, and must not send it back.
//
// What it keeps (the switch, the verdicts, the day's merges, and one run record for each ticket it starts,
// relay/autopilot-runs.ts) is in RELAY_AUTOPILOT_FILE, so a restart keeps it.
import * as headToHead from './head-to-head.ts';
import fs from 'fs';
import { execFile } from 'child_process';
import { mergedMain, holdsAll, withHead, headsSince } from './merged-main.ts';
import * as workflowPush from './workflow-push.ts';
import * as setupRung from './setup-rung.ts';
import * as state from './state.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import * as tickets from './tickets.ts';
import * as proposals from './proposals.ts';
import * as mainCi from './main-ci.ts';
import * as mainRed from './main-red.ts';
import * as startCheck from './start-check.ts';
import * as hostLoad from './host-load.ts';
import * as lowLoad from './low-load.ts';
import * as claudeUsage from './claude-usage.ts';
import * as mainRedPlan from './main-red-plan.ts';
import * as rollbackFirst from './rollback-first-plan.ts';
import * as rollbackTicket from './rollback-ticket.ts';
import * as mainRevert from './main-revert.ts';
import * as revertPlan from './main-revert-plan.ts';
import * as reviews from './reviews.ts';
import * as checkouts from './checkouts.ts';
import { pageScript } from './page-script.ts';
import * as selfReview from './self-review.ts';
import * as mainMerge from './main-merge.ts';
import * as owedFirst from './owed-first.ts';
import * as finishFirst from './finish-first.ts';
import * as prComments from './pr-comments.ts';
import * as update from './update.ts';
import * as pause from './pause.ts';
import * as delivery from './delivery.ts';
import { claim } from './lockfile.ts';
import * as plan from './autopilot-plan.ts';
import * as pmTrust from './pm-trust.ts';
import * as history from './ticket-history.ts';
import { boardOrder } from './ticket-order.ts';
import * as devGone from './dev-gone-plan.ts';
import * as setupFiles from './setup-files.ts';
import * as roundGate from './round-gate.ts';
import * as floor from './floor.ts';
import * as chat from './chat.ts';
import { livenessOf, stuckJobsOf } from './liveness.ts';
import * as nudge from './nudge.ts';
import { BUILDING } from './building-states.ts';
import { holdOf, unpushedIn, changesWorkflows, unsavedWork, scratchIn, dirtyIn, UNPUSHED } from './merge-hold.ts';
import * as runs from './autopilot-runs.ts';
import * as stopReason from './stop-reason.ts';
import * as seatSteps from './seat-steps.ts';
import * as pushHold from './push-hold.ts';
import * as baseRefOf from './base-ref.ts';
import * as pipeline from './pipeline.ts';
import * as noCheckRun from './no-check.ts';
import { oneLine } from './clean.ts';
import { lastSaid } from './last-said.ts';
import * as noPrHold from './no-pr-hold-plan.ts';
import * as reviewWait from './review-wait-plan.ts';
import * as dismissedItems from './needs-dismissed.ts';
import * as failing from './failing-checks.ts';
import * as conflictText from './conflict-text.ts';
import * as pmCheckModule from './pm-check.ts';
import * as failuresModule from './failures.ts';

const FILE = state.file('autopilot.json', 'RELAY_AUTOPILOT_FILE');
import * as ghDoor from './gh.ts';
import * as mergeQueue from './merge-queue.ts';
import * as epicStore from './epic-store.ts';
import * as stuckLog from './stuck.ts';
import * as config from './config.ts';
import * as slotPlan from './person-slot-plan.ts';
import * as exhibit from './exhibit.ts';
import * as pmCheck from './pm-check.ts';
import * as jams from './jams.ts';
import * as waitLadder from './wait-ladder.ts';
import { localOnly } from './local-only.ts';
import * as hooks from './hooks.ts';
import { settled } from './settled.ts';
const AT_ONCE = () => config.get('autopilotAtOnce');
const MAX_ROUNDS = () => config.get('maxAutoReviews'), MAX_MERGES_A_DAY = () => config.get('autopilotMerges'), MAIN_MERGES = () => config.get('autopilotMainMerges');
const NOTES_KEPT = 30;
const BY = 'Autopilot';

const ownsFile = claim(FILE);
type Channel = { prs: Record<string, any>, runs?: Record<string, any>, stuck?: Record<string, any>, [key: string]: any };
let store: Record<string, Channel> = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOf((c) => files.isRecord(c) && files.isRecord(c.prs)));
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save Autopilot to ' + FILE + ': ' + e.message); }
}
const chOf = (channel): Channel => store[channel] || (store[channel] = { on: false, only: null, day: null, merged: 0, prs: {}, notes: [] });
const isOn = (channel) => !!(store[channel] && store[channel].on);
const anyOn = () => Object.keys(store).some(isOn);
const STALE = 'Autopilot is off, so nothing checks this PR now, and its last reason may be old. Look at its head and its CI before you merge.';
const handedText = (channel, rec) => (rec.ready && !isOn(channel) ? STALE : rec.handedOver);
const recOf = (channel, pr) => { const c = chOf(channel); return c.prs[pr] || (c.prs[pr] = { verdicts: [], conflictAt: null, handedOver: null }); };
const today = () => new Date().toISOString().slice(0, 10);
const runsOf = (channel) => { const c = chOf(channel); return c.runs || (c.runs = {}); };
const runOf = (channel, task) => (task && runsOf(channel)[task.id]) || null;
function track(channel, task) {
  const run = runOf(channel, task);
  if (!run) return null;
  const rec = task.pr && chOf(channel).prs[task.pr];
  let changed = runs.fromTask(run, task, !!(rec && rec.mergedHead));
  for (const v of rec ? rec.verdicts : []) if (postOf(channel, v)) changed = runs.verdict(run, v) || changed;
  if (changed) save();
  return run;
}
hooks.taskRemoved((channel, task) => {
  const run = track(channel, task);
  if (run && runs.keepMoves(run, task)) save();
});
function stopOf(t) {
  if (!t) return undefined;
  const file = seatSteps.fileOf(t.cwd, t.sessionId, process.env.CLAUDE_CONFIG_DIR);
  return stopReason.classify({ output: t.tail, transcript: stopReason.transcriptText(file), exited: !!t.exited, exitCode: t.exitCode }) || undefined;
}
const CONTINUE_KEY = (task) => 'autopilot-continue ' + task.id;
const triesOf = (c, task) => (c.continued || {})[task.ticket || 'task ' + task.id] || 0;
function continueDev(channel, task, dev, stop) {
  const c = chOf(channel), key = task.ticket || 'task ' + task.id, n = triesOf(c, task) + 1;
  (c.continued || (c.continued = {}))[key] = n; (c.stoppedBy || (c.stoppedBy = {}))[task.id] = stop; (c.continuedAt || (c.continuedAt = {}))[task.id] = Date.now(); save();
  delivery.save(channel, { key: CONTINUE_KEY(task), terminal: dev.id, sessionId: dev.sessionId, text: 'continue', expiresAt: Date.now() + STALL_MS() });
  note(channel, (task.ticket || 'Task ' + task.id) + ': its Dev stopped because ' + stopReason.labelOf(stop) + ', so Autopilot typed continue (try ' + n + ' of ' + stopReason.RETRY_CEILING + ').');
}
function poisoned(task) {
  if (!task.owner || !task.owner.sessionId) return false;
  const file = seatSteps.fileOf(task.worktree, task.owner.sessionId, process.env.CLAUDE_CONFIG_DIR);
  return stopReason.needsFresh(stopReason.classify({ transcript: stopReason.transcriptText(file) }));
}
function resumeDev(channel, task, by) {
  const c = chOf(channel), refused = c.freshFor && c.freshFor[task.id];
  if (task.briefed !== false && (refused || poisoned(task))) {
    if (refused) { delete c.freshFor[task.id]; save(); }
    task.briefed = false; tasks.save();
    note(channel, (task.ticket || 'Task ' + task.id) + ': the API refused its Dev\'s transcript, so Autopilot starts a new session with the brief, not a resume.');
  }
  return tasks.resume(channel, task, {}, ctx, by);
}
function handRun(channel, task, reason, stop?) {
  const run = runOf(channel, task);
  if (run) runs.hand(run, reason, Date.now(), stop);
  nudge.forget(channel, chOf(channel), task);
  save();
}
const number = (pr) => '#' + pr.split('/').pop();
let ctx = null;
function note(channel, text) {
  const c = chOf(channel);
  c.notes.push({ at: new Date().toISOString(), text });
  c.notes = c.notes.slice(-NOTES_KEPT);
  save();
  if (ctx) ctx.log('Autopilot: ' + text);
}

const gh = (args, cwd?) => ghDoor.run(args, { cwd });
const git = (cwd, args) => new Promise((resolve, reject) => execFile('git', args, { cwd, timeout: 10000 }, (e, out) => (e ? reject(e) : resolve(out.trim()))));

const verdictAsk = () => ' Mark each finding blocking, fix now or follow-up. Blocking: a bug, or something that does not do what the PR says. ' +
  'Fix now: small and safe to fix in this PR, such as a wording fix, a missing test case, a named const or a doc line. Follow-up: real work outside this PR. ' +
  'Before you post, run bun ' + JSON.stringify(tickets.CLI) + ' verdict merge only if no finding is blocking or fix now, or verdict fix if one is, so the Dev fixes it in this PR. Run it as a line of its own: your shell already starts in your checkout, so no cd, no &&, no ; and no | on that line, and no gh call after it, because auto mode refuses a chained line. Then post. ' +
  'Post one comment that starts with the line ## Review of <the commit you read>, says what you checked, and has a line Verdict: merge or Verdict: fix that matches the command. ' +
  'Post it with gh pr comment <PR> --body-file - and the text in a quoted heredoc (<<\'EOF\'), never with --body -, which posts a dash. A comment with no verdict line or no words does not count as a review, and the room starts the review again.';
hooks.autopilotView({ owed: (channel) => !!owedFirst.canStart(tasks.list(channel).filter((t) => open(channel, t))), follows: isOn, ask: () => verdictAsk(), verdictOf: (channel, pr) => verdictOf(channel, pr),
  gateNote: (channel, pr) => gateNote(channel, pr), since: (channel, pr) => { const r = isOn(channel) && chOf(channel).prs[pr]; const v = r && postedOf(r).slice(-1)[0]; return v ? v.commit : null; },
  freed: (channel, pr, text) => {
    const task = tasks.list(channel).find((x) => x.pr === pr);
    if (!isOn(channel) || !task || !mineTask(task)) return;
    const rec = recOf(channel, pr);
    rec.why = text; rec.act = 'wait'; save();
    note(channel, (task.ticket || 'Task ' + task.id) + ': ' + text);
  } });

async function giveVerdict(channel, agent, kind) {
  const pr = agent.reviewOf || agent.pr;
  if (!pr) return [409, { ok: false, error: 'no_pr', message: 'Only a reviewer of a PR gives a verdict.' }];
  if (!['merge', 'fix'].includes(kind)) return [400, { ok: false, error: 'bad_verdict', message: 'A verdict is merge or fix.' }];
  if (agent.posted) return [409, { ok: false, error: 'posted', message: 'Your review is posted, so its verdict is kept as it was.' }];
  if (headToHead.isInfo(agent)) return [200, { ok: true, pr, kind, info: true, message: 'This review is information in a head-to-head, so its verdict is not kept and does not count. Post your review.' }];
  let commit;
  try { commit = await git(agent.cwd, ['rev-parse', 'HEAD']); } catch (e) { return [409, { ok: false, error: 'no_commit', message: 'Could not read the commit of this checkout: ' + e.message }]; }
  const rec = recOf(channel, pr);
  const mine = (v) => v.sessionId === agent.sessionId && !v.posted;
  rec.verdicts = rec.verdicts.filter((v) => !mine(v));
  const verdict: Record<string, any> = { kind, commit, sessionId: agent.sessionId, at: new Date().toISOString(), posted: (agent.posted && agent.posted.url) || null };
  const since = rec.handedOver && handedHeadOf(channel, rec);
  if (since && since !== commit) {
    const task = tasks.list(channel).find((x) => x.pr === pr);
    verdict.newWork = await baseRefOf.newWorkSince(agent.cwd, (task && task.base) || 'main', since, commit);
  }
  rec.verdicts.push(verdict);
  save();
  const posted = terminal.all(channel).find((x) => x.sessionId === agent.sessionId && x.posted && x.reviewOf === pr);
  if (posted) await judgePost(channel, posted);
  note(channel, 'The review of PR ' + number(pr) + ' at ' + commit.slice(0, 7) + ' says ' + kind + '.');
  return [200, { ok: true, pr, kind, commit, message: 'Verdict kept: ' + kind + ' for ' + commit.slice(0, 7) + '. Now post your review.' }];
}
const gateKey = (pr, id) => 'gate ' + pr + ' ' + id;
const GATE_KEEP = 12 * 60 * 60 * 1000;
function askGate(channel, pr, v, f, again?) {
  const text = (again ? 'Asked again: no answer in ' + roundGate.GATE_MINUTES + ' minutes. ' : '') + roundGate.askText(tickets.CLI, pr, f, v.gate.round);
  const to = f.tag === 'functional' ? pmCheckModule.seat(channel) : { lead: true };
  if (!to) return;
  delivery.save(channel, Object.assign({ key: gateKey(pr, f.id), text, expiresAt: Date.now() + GATE_KEEP }, to.lead ? { to: 'lead' } : { terminal: to.id, sessionId: to.sessionId }));
  v.gate.asked[f.id] = true; save();
}
async function openGate(channel, pr, v) {
  const rec = recOf(channel, pr), round = roundsOf(rec);
  if (!roundGate.gated(round) || v.kind !== 'fix' || v.gate || !COMMENT_ID.test(String(v.posted))) return;
  const m = String(v.posted).match(COMMENT_ID);
  let findings;
  try { findings = roundGate.findingsOf(JSON.parse(await gh(['api', 'repos/' + m[1] + '/issues/comments/' + m[2]])).body); } catch (e) { console.error('Could not read the review at ' + v.posted + ' for the round-' + round + ' gate: ' + e.message); return; }
  if (!findings.length || v.gate) return;
  v.gate = { round, askedAt: Date.now(), findings, answers: {}, asked: {} };
  save();
  for (const f of findings) askGate(channel, pr, v, f);
  note(channel, 'Round ' + round + ' of PR ' + number(pr) + ' is gated: ' + findings.length + (findings.length === 1 ? ' finding goes' : ' findings go') + ' to the Lead or the PM.');
}
function chaseLead(channel, pr, v, open) {
  const g = v.gate, now = Date.now(), step = roundGate.chaseStep(g, open, now);
  if (step === 'repeat') {
    for (const o of open.filter((x) => x.to === 'lead')) askGate(channel, pr, v, g.findings.find((f) => f.id === o.id), true);
    g.repeatedAt = now; save();
    note(channel, 'The Lead has not answered the gate on PR ' + number(pr) + ' in ' + roundGate.GATE_MINUTES + ' minutes, so it is asked once more.');
  }
  if (step !== 'test') return;
  const lead = terminal.leadOf(channel), problem = lead && terminal.notSafeToType(lead), head = 'The Lead has not answered the gate on PR ' + number(pr) + ' after a second ask';
  if (!lead) { g.freshAt = now; save(); note(channel, head + ', and no Lead is running.'); return; }
  if (!problem || !roundGate.DEAD.includes(problem)) {
    if (!g.liveNoted) { g.liveNoted = true; save(); note(channel, head + '. Its terminal is not dead (' + (problem || 'ready') + '), so it is tested again.'); }
    return;
  }
  if (!terminal.replaceLead(channel, ctx)) return;
  g.freshAt = now; save();
  note(channel, head + ', and its terminal did not take input (' + problem + '), so it is brought back fresh.');
}
function settleGates(channel) {
  for (const [pr, rec] of Object.entries(chOf(channel).prs)) {
    const v = rec.verdicts.filter((x) => x.posted).slice(-1)[0];
    if (!v || !v.gate || v.gate.settled || v.kind !== 'fix') continue;
    const g = gateOfVerdict(v, Date.now());
    if (g.open.length) { for (const o of g.open.filter((x) => !v.gate.asked[x.id])) askGate(channel, pr, v, v.gate.findings.find((f) => f.id === o.id)); chaseLead(channel, pr, v, g.open); continue; }
    v.gate.settled = true; save();
    for (const f of v.gate.findings) delivery.drop(channel, gateKey(pr, f.id));
    holdPushes(channel);
    const task = tasks.list(channel).find((x) => x.pr === pr);
    note(channel, (task ? task.ticket || 'Task ' + task.id : 'PR') + ': the gate on PR ' + number(pr) + ' is decided: ' + g.fix.length + ' to fix, ' + g.followUp.length + ' follow-up' + (g.mergeReady ? ', so it can merge.' : '.'));
    if (g.fix.length && task && task.owner) delivery.save(channel, { key: 'gate-fix ' + pr, terminal: task.owner.terminal, sessionId: task.owner.sessionId, expiresAt: Date.now() + GATE_KEEP, text: roundGate.fixText(pr, g.fix, v.gate.findings) });
  }
}
function decideGate(channel, agent, body) {
  const pr = String(body.pr || '').trim(), id = String(body.id || '').trim(), answer = String(body.answer || '').trim();
  const rec = chOf(channel).prs[pr], v = rec && rec.verdicts.filter((x) => x.posted).slice(-1)[0], f = v && v.gate && v.gate.findings.find((x) => x.id === id);
  if (![roundGate.FIX, roundGate.FOLLOW].includes(answer)) return [400, { ok: false, error: 'bad_answer', message: 'The answer is fix or follow-up.' }];
  if (!f) return [404, { ok: false, error: 'no_finding', message: 'PR ' + pr + ' has no open gate with a finding ' + id + '.' }];
  const by = roundGate.deciderOf(f);
  if (agent && !(by === 'lead' ? agent.lead : agent.role === 'pm')) return [403, { ok: false, error: 'forbidden', message: 'Finding ' + id + ' is ' + f.tag + ', so the ' + (by === 'lead' ? 'Lead' : 'PM') + ' decides it.' }];
  if (v.gate.settled || v.gate.answers[id]) return [409, { ok: false, error: 'decided', message: 'Finding ' + id + ' is already decided.' }];
  v.gate.answers[id] = answer;
  delivery.drop(channel, gateKey(pr, id));
  save();
  settleGates(channel);
  note(channel, 'The ' + (by === 'lead' ? 'Lead' : 'PM') + ' answered ' + id + ' of PR ' + number(pr) + ': ' + answer + '.');
  return [200, { ok: true, pr, id, answer, message: 'Kept: ' + id + ' is ' + answer + '.' }];
}
const gateNote = (channel, pr) => {
  const rec = store[channel] && store[channel].prs[pr], v = rec && postedOf(rec).slice(-1)[0];
  if (!v || !v.gate || !v.gate.settled) return '';
  const fix = gateOfVerdict(v, Date.now()).fix;
  return fix.length ? ' The last review went through the round-' + v.gate.round + ' gate. Only ' + fix.join(', ') + ' were kept for a fix, so check those. Every other finding of it is a follow-up: do not raise it again.' : '';
};
const unposted = (rec, t) => rec && rec.verdicts.find((x) => x.sessionId === t.sessionId && !x.posted);
const COMMENT_ID = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+#issuecomment-(\d+)$/;
const checking = new Map();
const faults = new Map();
const commentBody = async (url) => {
  const m = String(url).match(COMMENT_ID);
  const comment = m && JSON.parse(await gh(['api', 'repos/' + m[1] + '/issues/comments/' + m[2]]));
  return comment && typeof comment.body === 'string' ? comment.body : null;
};
async function criteriaCtx(channel, pr) {
  const ticket = await checkouts.ticketOf(channel, pr).catch(() => null);
  const count = ticket ? pageScript('reviews.js').criteriaOf(ticket.body).length : 0;
  if (!count) return null;
  const earlier = [];
  for (const v of postedOf(chOf(channel).prs[pr]).slice(-5).reverse()) earlier.push(plan.criteriaListOf(await commentBody(v.posted)));
  return { count, earlier };
}
async function bodyFault(url, kind, channel?, pr?, told?) {
  if (!COMMENT_ID.test(String(url))) return null;
  try {
    const body = await commentBody(url);
    if (body === null) return null;
    const ctx = channel ? await criteriaCtx(channel, pr) : null, fault = plan.whyNotReview(body, kind, ctx);
    if (fault && told && plan.criteriaUnreadable(body, kind, ctx)) told.unreadable = true;
    return fault;
  } catch (e) {
    console.error('Could not read the review at ' + url + ', so it counts as posted: ' + e.message);
    return null;
  }
}
function tellCriteria(channel, t) {
  const c = chOf(channel), told = c.criteriaTold || (c.criteriaTold = {}), key = t.id + ' ' + t.reviewOf;
  if (!plan.criteriaTell(!!told[key], true)) return;
  told[key] = Date.now(); save();
  terminal.keepReviewer(t);
  delivery.save(channel, { key: 'autopilot-criteria-tell ' + key, terminal: t.id, sessionId: t.sessionId, text: plan.CRITERIA_TELL, expiresAt: Date.now() + STALL_MS() });
}
async function judgePost(channel, t) {
  const v = unposted(chOf(channel).prs[t.reviewOf], t);
  if (!v) return;
  const url = t.posted.url, pr = t.reviewOf;
  const seen: Record<string, any> = {};
  const fault = await bodyFault(url, v.kind, channel, pr, seen);
  faults.delete(t.sessionId);
  if (fault && seen.unreadable) tellCriteria(channel, t);
  if (fault) { faults.set(t.sessionId, fault); console.log('The review of ' + pr + ' at ' + url + ' does not count: ' + fault + '.'); return; }
  if (v.posted) return;
  v.posted = url; save(); holdPushes(channel);
  await openGate(channel, pr, v);
  prComments.reviewPosted(channel, pr, url);
  reviews.reviewCounted(channel, pr);
  const body = await commentBody(url).catch(() => null);
  if (body !== null) for (const fn of hooks.reviewVerdict.fns) { try { fn(channel, pr, { url, kind: v.kind, commit: v.commit, body }); } catch (e) { console.error('A review verdict callback failed: ' + e.message); } }
}
hooks.reviewPosted((channel, t) => { if (headToHead.isInfo(t)) return; checking.set(t.sessionId, judgePost(channel, t).finally(() => checking.delete(t.sessionId))); });
hooks.reviewDone(async (channel, t) => {
  if (headToHead.isInfo(t)) return;
  await checking.get(t.sessionId);
  const rec = chOf(channel).prs[t.reviewOf];
  if (rec && rec.verdicts.some((x) => x.sessionId === t.sessionId && x.posted)) return;
  if (!isOn(channel) || !t.reviewOf) return;
  const fault = faults.get(t.sessionId);
  faults.delete(t.sessionId);
  const again = reviews.reviewEmpty(channel, t.reviewOf, fault);
  note(channel, plan.emptyNote(number(t.reviewOf), fault, again));
});
hooks.reviewBack((channel, t) => {
  const rec = chOf(channel).prs[t.reviewOf], v = rec && rec.verdicts.find((x) => x.sessionId === t.sessionId && x.posted);
  if (v) terminal.reviewFound(channel, t, v.posted);
});
const looking = new Set();
const CLOCK_SKEW_MS = 60 * 1000;
async function findPost(channel, pr, v, t) {
  const rec = chOf(channel).prs[pr];
  const m = String(pr).match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/);
  if (!rec || !v || v.posted || !m || looking.has(v.sessionId)) return;
  looking.add(v.sessionId);
  try {
    const login = await prComments.selfLogin() || null;
    const read = await ghDoor.pages('repos/' + m[1] + '/issues/' + m[2] + '/comments?per_page=100');
    if (read.err) throw new Error(ghDoor.said(read));
    const comments = read.pages.flat();
    const since = Math.min(Date.parse(t && t.startedAt) || Infinity, Date.parse(v.at) || Infinity) - CLOCK_SKEW_MS;
    const url = plan.reviewPostFor(comments, { login, since, commit: v.commit, kind: v.kind });
    if (!url || v.posted || rec.verdicts.some((x) => x.posted === url)) return;
    v.posted = url; save(); holdPushes(channel);
    await openGate(channel, pr, v);
    reviews.reviewCounted(channel, pr);
    if (t) terminal.reviewFound(channel, t, url);
    prComments.reviewPosted(channel, pr, url);
    note(channel, 'The review of PR ' + number(pr) + ' at ' + v.commit.slice(0, 7) + ' is on the PR, though its post was not seen, so its verdict counts: ' + url);
  } catch (e) {
    console.error('Could not look on ' + pr + ' for its review: ' + e.message);
  } finally { looking.delete(v.sessionId); }
}
hooks.reviewTurnEnd((channel, t) => findPost(channel, t.reviewOf, unposted(chOf(channel).prs[t.reviewOf], t), t));
const LATE_MS = Number(process.env.RELAY_AUTOPILOT_LATE_MS) || 5 * 60 * 1000, LATE_EVERY_MS = Math.min(LATE_MS, 3 * 60 * 1000);
let lateAt = 0;
async function findLatePosts() {
  if (Date.now() - lateAt < LATE_EVERY_MS) return;
  lateAt = Date.now();
  for (const channel of Object.keys(store).filter(isOn)) {
    const live = new Set(tasks.list(channel).filter((x) => x.pr && x.state !== 'done').map((x) => x.pr));
    for (const [pr, rec] of Object.entries(store[channel].prs || {}).filter(([k]) => live.has(k))) {
      for (const v of rec.verdicts.filter((x) => !x.posted && x.sessionId && Date.now() - Date.parse(x.at) > LATE_MS)) {
        await findPost(channel, pr, v, terminal.all(channel).find((x) => x.sessionId === v.sessionId) || null);
      }
    }
  }
}
const postedOf = (rec) => rec.verdicts.filter((v) => v.posted);
const gateOfVerdict = roundGate.gateOfVerdict;
const latest = (rec) => roundGate.gatedVerdict(postedOf(rec).slice(-1)[0] || rec.verdicts.slice(-1)[0] || null, Date.now());
const REVIEW_WINDOW = 15 * 60 * 1000;
const REVIEW_PART = /#(pullrequestreview-|discussion_r)\d+$/;
function postOf(channel, v) {
  if (v.posted) return v.posted;
  const t = terminal.all(channel).find((x) => x.sessionId === v.sessionId && x.posted);
  return t ? t.posted.url : null;
}
hooks.prVerdicts((channel, pr, items) => {
  const r = store[channel] && store[channel].prs[pr];
  if (!r || !items.length) return null;
  const covers = (v, item) => {
    const post = postOf(channel, v);
    if (!post) return false;
    if (post === item.url) return true;
    const given = Date.parse(v.at);
    return post === pr && REVIEW_PART.test(item.url) && item.at !== null && item.at >= given - 5000 && item.at - given <= REVIEW_WINDOW;
  };
  const kindOf = (item) => { const v = r.verdicts.slice().reverse().find((x) => covers(x, item)); return v ? roundGate.gatedVerdict(v, Date.now()).kind : null; };
  return items.every((item) => kindOf(item) === 'merge') ? 'merge' : null;
});
hooks.prGates((channel, pr) => {
  const r = store[channel] && store[channel].prs[pr], v = r && postedOf(r).slice(-1)[0];
  return !!(v && v.gate && v.kind === 'fix' && !v.gate.settled && gateOfVerdict(v, Date.now()).open.length);
});
hooks.prHolds((channel, task, url) => {
  if (!mineTask(task) || task.state === 'done' || !task.pr) return;
  const rec = recOf(channel, task.pr);
  if (rec.handedOver) return;
  const v = rec.verdicts.filter((x) => postOf(channel, x)).pop();
  handOver(channel, task, rec, 'Its Dev says a finding the review marked non-blocking is a bug: ' + url, 'dev-says-bug', v ? v.commit : null);
});
hooks.prNamed((channel, task, words) => {
  if (!mineTask(task) || task.state === 'done' || !task.pr || !words.length) return;
  const rec = recOf(channel, task.pr);
  rec.named = [...new Set((rec.named || []).concat(words))].slice(-40);
  save();
  liftNamed(channel, task);
});
function liftNamed(channel, task) {
  const rec = task.pr && store[channel] && store[channel].prs[task.pr];
  if (!rec || !rec.named || !rec.named.length || task.state === 'done') return;
  const v = postedOf(rec).slice(-1)[0];
  if (!v || v.kind !== 'merge' || !v.commit || !pushHold.held(task)) return;
  const got = pushHold.refusalsOf(task), last = got.list[got.list.length - 1];
  if (!last || last.allowed || !last.tip) return;
  const sha = pushHold.namedFix(task, rec.named, v.commit, last.tip);
  if (!sha) return;
  rec.named = [];
  const [status] = decideFix(channel, task, RELAY);
  if (status === 200) tasks.record(task, { type: 'note', note: 'Its Dev named ' + sha.slice(0, 7) + ' as a fix in a reply on the PR, so the push hold is lifted for it and a follow-up review reads it.' });
}
hooks.prUnlisted((channel, task, why) => {
  if (!mineTask(task) || task.state === 'done' || !task.pr) return;
  const rec = recOf(channel, task.pr);
  if (rec.handedOver) return;
  const v = rec.verdicts.filter((x) => postOf(channel, x)).pop();
  handOver(channel, task, rec, why, 'review-unlisted', v ? v.commit : null);
});
hooks.prHandOvers((channel, task) => !!deskOf(channel, task).handedOver);
hooks.ticketFiled((channel, ticket, agent, at) => {
  if (!ticket || ticket.kind !== 'bug' || !store[channel] || !store[channel].runs) return;
  const text = String(ticket.title || '') + '\n' + String(ticket.body || '');
  let changed = false;
  for (const run of Object.values(store[channel].runs)) {
    if (run.mergedAt && run.ticket !== ticket.id && !(agent && agent.task === run.task) && runs.names(text, run)) changed = runs.fixAfter(run, ticket.id, at || Date.now()) || changed;
  }
  if (changed) save();
});
const roundsOf = (rec) => Math.max(0, postedOf(rec).length - (rec.roundsFrom || 0));

const mineTask = (task) => task.by === BY;
const HAND_BACK = 'Handed back to Autopilot by the Lead.';
const fixFirst = (rec, h) => handedReasonOf(rec) === 'dev-says-bug' && h.by === 'you' && BUILDING.includes(h.to);
const handedBack = (task, rec) => (task.history || []).some((h) => h.type === 'moved' && h.at > rec.handedOverAt && !fixFirst(rec, h) && (h.by === 'you' || (h.by === 'Lead' && h.note === HAND_BACK)));
const ANSWERED_BY_REVIEW = ['dev-says-bug', 'ci-red'];
const OLD_REASONS: [RegExp, string][] = [[/^Its Dev says a finding the review marked non-blocking is a bug/, 'dev-says-bug'], [/^CI failed on the reviewed commit/, 'ci-red']];
const handedReasonOf = (rec) => rec.handedReason || (OLD_REASONS.find(([text]) => text.test(rec.handedOver || '')) || [])[1] || null;
function handedHeadOf(channel, rec) {
  if (rec.handedOverHead) return rec.handedOverHead;
  const before = rec.verdicts.filter((v) => Date.parse(v.at) <= Date.parse(rec.handedOverAt) && postOf(channel, v)).pop();
  return before ? before.commit : null;
}
function answeredByReview(channel, rec) {
  const reason = handedReasonOf(rec);
  if (!ANSWERED_BY_REVIEW.includes(reason)) return null;
  const v = rec.verdicts.filter((x) => postOf(channel, x)).pop(), head = handedHeadOf(channel, rec);
  if (!v || v.kind !== 'merge' || !v.commit || !head || v.commit === head || Date.parse(v.at) <= Date.parse(rec.handedOverAt)) return null;
  return reason === 'dev-says-bug' && !v.newWork ? null : v;
}
const dropHandOver = (rec) => { plan.clearConflictCount(rec); rec.handedOver = null; rec.handedOverAt = null; rec.handedOverHead = null; rec.handedReason = null; };
function held(channel, task) {
  const rec = task.pr && chOf(channel).prs[task.pr];
  if (!rec || !rec.handedOver) return task.state === 'waiting_on_you';
  if (handedBack(task, rec)) { dropHandOver(rec); rec.roundsFrom = postedOf(rec).length; save(); reviews.giveReview(channel, task.pr); return false; }
  const v = answeredByReview(channel, rec);
  if (!v) return true;
  dropHandOver(rec); rec.roundsFrom = postedOf(rec).length; save(); reviews.giveReview(channel, task.pr);
  const why = 'a review of ' + v.commit.slice(0, 7) + ', a newer commit than the hand-over, says merge';
  if (task.state === 'waiting_on_you') tasks.setState(channel, task, 'in_review', BY, 'Autopilot: ' + why + ', so the task is back.');
  note(channel, (task.ticket || 'Task ' + task.id) + ' is back from Waiting on you: ' + why + '.');
  return false;
}
async function handBackWhenPushed(channel, task, rec) {
  let pr;
  try { pr = await ghDoor.pr(task.pr, task.repo); } catch (e) { return; }
  if (!rec.handedOver || task.state !== 'waiting_on_you' || pr.state !== 'OPEN') return;
  const dir = task.worktree || (terminal.find(channel, task.owner && task.owner.terminal) || {}).cwd;
  if (!dir || !fs.existsSync(dir) || await unpushedIn(dir, pr.headRefOid)) return;
  const c = chOf(channel), s = c.stuck && c.stuck[task.id], since = rec.handedOverAt;
  if (s) delete c.stuck[task.id];
  dropHandOver(rec); rec.leftSeen = null; save(); reviews.giveReview(channel, task.pr);
  stuckLog.clear(channel, 'pr ' + task.pr);
  const why = 'the PR\'s head ' + String(pr.headRefOid || '').slice(0, 7) + ' now holds the commits of its Dev\'s checkout';
  tasks.setState(channel, task, (s && s.from) || 'in_review', BY, 'Autopilot: ' + why + ', so the task is back.');
  note(channel, (task.ticket || 'Task ' + task.id) + ' is back from Waiting on you: ' + why + '.');
  jams.record(channel, { kind: 'handed-over', ticket: task.ticket || undefined, pr: task.pr, since, fix: 'Handed over for commits not pushed, which the Dev pushed after: Autopilot now waits ' + Math.round(LEFT_OUT_GRACE_MS() / 60000) + ' minutes first.', by: 'the relay', worker: 'autopilot' });
}
async function handBackWhenClear(channel, task) {
  const rec = task.pr && chOf(channel).prs[task.pr];
  if (!rec || !rec.handedOver || task.state !== 'waiting_on_you') return;
  const reason = handedReasonOf(rec);
  if (reason === 'work-left-out' && UNPUSHED.test(rec.handedOver)) return handBackWhenPushed(channel, task, rec);
  if (reason === 'no-self-review') return handBackWhenReviewed(channel, task, rec);
  if (!plan.BACK_REASONS.includes(reason)) return;
  let pr;
  try { pr = await ghDoor.pr(task.pr, task.repo); } catch (e) { return; }
  if (!rec.handedOver || task.state !== 'waiting_on_you') return;
  if (!rec.handedOverHead && pr.headRefOid) { rec.handedOverHead = pr.headRefOid; save(); }
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  const since = rec.verdicts.find((x) => Date.parse(x.at) > Date.parse(rec.handedOverAt) && postOf(channel, x));
  const dir = task.worktree || (dev && dev.cwd);
  const main = reason === 'stalled' && plan.waitsOnRedMain(String(rec.handedOver).replace(/^.*?\((?=Waiting: main is red)/, '')) ? await mainCi.check(channel, task.repo, task.base || 'main').catch(() => null) : null;
  const checkout = reason === 'work-left-out' && dir && fs.existsSync(dir) ? (unsavedWork(dir, pr.headRefOid) === null ? 'clean' : 'dirty') : null;
  const ex = reason === 'exhibit' && config.get('autopilotExhibit') ? await exhibit.read(task.pr, task.repo, pr.headRefOid).catch(() => null) : null;
  if (!rec.handedOver || task.state !== 'waiting_on_you') return;
  const why = plan.handedStillHolds({ reason, exhibit: ex, head: rec.handedOverHead, pr: { ...pr, url: task.pr }, devRunning: !!dev && !dev.exited, review: since ? since.kind : null, why: rec.handedOver, main: main && main.state, checkout, stopped: (task.history || []).some((h) => h.type === 'stopped' && h.by === 'you' && h.at > rec.handedOverAt) });
  if (!why) return;
  giveBack(channel, task, rec, why);
}
function giveBack(channel, task, rec, why) {
  const c = chOf(channel), s = c.stuck && c.stuck[task.id];
  if (s) delete c.stuck[task.id];
  dropHandOver(rec); save(); reviews.giveReview(channel, task.pr);
  stuckLog.clear(channel, 'pr ' + task.pr);
  tasks.setState(channel, task, (s && s.from) || 'in_review', BY, 'Autopilot: ' + why + ', so the task is back.');
  note(channel, (task.ticket || 'Task ' + task.id) + ' is back from Waiting on you: ' + why + '.');
}
async function handBackWhenReviewed(channel, task, rec) {
  let pr;
  try { pr = await ghDoor.pr(task.pr, task.repo); } catch (e) { return; }
  if (!rec.handedOver || task.state !== 'waiting_on_you' || pr.state !== 'OPEN') return;
  if (!reviews.selfReviewCalledSince(channel, task.pr, Date.parse(rec.handedOverAt))) return;
  giveBack(channel, task, rec, 'its Dev ran the code-review after the hand-over');
}
const open = (channel, task) => mineTask(task) && task.state !== 'done' && !held(channel, task);
let ticking = false, starting = false;
async function tick() {
  if (ticking || !ctx) return;
  ticking = true;
  try {
    logRefusals();
    for (const channel of Object.keys(store)) settleGates(channel);
    await findLatePosts();
    for (const channel of proposals.channels()) await tickets.sweepProposals(channel).catch((e) => { if (ctx) ctx.log('Could not sweep the proposals: ' + e.message); });
    for (const channel of Object.keys(store)) await tickets.startByAssignee(channel).catch((e) => { if (ctx) ctx.log('Could not start by assignee: ' + e.message); });
    for (const channel of Object.keys(store)) await reviveOff(channel).catch((e) => { if (ctx) ctx.log('Could not check why Autopilot is off: ' + e.message); });
    for (const channel of Object.keys(store)) if (isOn(channel)) await look(channel);
  } catch (e) { if (ctx) ctx.log('Autopilot: ' + e.message); } finally { ticking = false; settled('tick:autopilot'); }
}
async function look(channel) {
  const c = chOf(channel);
  if (c.day !== today()) { c.day = today(); c.merged = 0; runs.prune(runsOf(channel), Date.now()); save(); }
  if (pause.isPaused()) { const why = pause.idleLine(); if (c.idle !== why) { c.idle = why; save(); } return; }
  if (/^Paused /.test(c.idle || '')) { c.idle = null; save(); }
  if (update.restarting()) return;
  movedAgain(channel);
  endStaleSlot(channel);
  holdPushes(channel);
  for (const task of tasks.list(channel).filter(mineTask)) track(channel, task);
  const owedFirst = (t) => (t.bringBack ? t.bringBack.at : Infinity);
  for (const task of tasks.list(channel).filter((t) => t.pr && !mineTask(t) && t.state !== 'done' && t.state !== 'waiting_on_you' && !held(channel, t))) await lookAtPersons(channel, task);
  for (const r of mainRevert.opened(channel)) await lookAtRevert(channel, r);
  await workflowPush.sweep(channel).catch((e) => console.error('Could not sweep for workflow commits GitHub lacks: ' + e.message));
  const withPr = tasks.list(channel).filter((t) => t.pr && mineTask(t) && t.state !== 'done');
  for (const task of plan.lookOrder(withPr, await tickets.listAll(channel).catch(() => []), owedFirst)) {
    if (task.state === 'waiting_on_you') await handBackWhenClear(channel, task);
    if (!held(channel, task)) await lookAt(channel, task);
    else if (handedReasonOf(recOf(channel, task.pr)) === 'protected-file') await follow(channel, task);
    else await mergedYet(channel, task);
  }
  for (const task of withPr) streak(channel, { kind: 'pr', task: task.id });
  liftHold(channel);
  if (!isOn(channel)) return;
  stalled(channel);
  if (config.get('autopilotApproveTriage')) for (const id of await tickets.approveByItself(channel, c.only).catch((e) => { note(channel, 'Could not approve Triage tickets by itself: ' + e.message); return []; })) note(channel, 'Approved ' + id + ' by itself (the setting Approve Triage tickets is on).');
  await Promise.all(ends);
  if (config.get('autopilotApproveTriage')) await renewOld(channel).catch((e) => note(channel, 'Could not renew an old approval: ' + e.message));
  await maybeStart(channel);
}
async function renewOld(channel) {
  const c = chOf(channel);
  const all = await tickets.listAll(channel);
  const hasTask = (t) => !!tasks.ofTicket(channel, t);
  if (plan.nextTicket(all, hasTask, c.only)) return;
  const stale = boardOrder(all.filter((t) => plan.approvalOld(t) && plan.allowed(t, c.only) && !hasTask(t)))[0];
  if (!stale || pmTrust.level() < pmTrust.ADVISE) return;
  const check = pmCheck.consult(channel, stale, all);
  if (check.hold) {
    const held = await tickets.holdByRelay(channel, stale, check.hold);
    if (!held.ok) { pmCheck.holdFailed(channel, stale.id); return; }
    pmCheck.heldByCode(channel, stale.id);
    note(channel, stale.id + ' is held and keeps its old approval: ' + check.hold.why);
    return;
  }
  if (check.wait || check.first) { if (check.first) pmCheck.clearPrefer(channel); return; }
  const verdict = plan.renewal({ ticket: stale, advice: history.advice(channel, stale), on: !!config.get('autopilotApproveTriage') });
  if (verdict.renew && await tickets.renewApproval(channel, stale.id)) note(channel, 'Renewed the approval of ' + stale.id + ' by itself: the PM says it is still needed.');
}
async function readPr(task, rec) {
  let pr = null, files = null;
  try { pr = await ghDoor.pr(task.pr, task.repo); } catch (e) { rec.why = 'gh pr view failed: ' + e.message; return null; }
  if (pr.state === 'OPEN') {
    try { files = await ghDoor.files(task.pr, pr.headRefOid, task.repo); } catch (e) { rec.why = 'Could not list the PR\'s files: ' + e.message; return null; }
  }
  if (pr.state === 'OPEN') await setupRung.look(task.pr, pr.headRefOid, files, ownRepo(task), () => ghDoor.diff(task.pr, task.repo));
  return { pr, files };
}
async function headMoved(task, seen) {
  const now = await ghDoor.pr(task.pr, task.repo, { fresh: true }).catch(() => null);
  return !!now && now.headRefOid !== seen.headRefOid;
}
const JUDGING = 'Checking the review that was just posted.';
const judging = (rec) => rec.verdicts.some((x) => !x.posted && checking.has(x.sessionId));
const LEFT_OUT_GRACE_MS = () => Number(process.env.RELAY_LEFT_OUT_MS) || plan.LEFT_OUT_MS;
function graceFor(channel, task, rec, hold, head) {
  const workflow = workflowPush.waits(channel, task.id) || (UNPUSHED.test(hold.why) && changesWorkflows(task.worktree, head));
  const step = plan.leftOutStep({ hold, workflow, seen: rec.leftSeen, now: Date.now(), graceMs: LEFT_OUT_GRACE_MS() });
  if (JSON.stringify(step.seen) !== JSON.stringify(rec.leftSeen || null)) { rec.leftSeen = step.seen; save(); }
  return step.act === 'wait' ? { act: 'wait', why: step.why } : hold;
}
function tellScratch(channel, task, dev) {
  if (!dev || dev.exited || !task.worktree) return;
  const files = scratchIn(task.worktree);
  if (!files.length) return;
  const rec = recOf(channel, task.pr), told = files.slice(0, 5).map((f) => oneLine(f, 80)).join(', ');
  if (rec.scratchTold === told) return;
  rec.scratchTold = told; save();
  const text = 'Your checkout has untracked files that are not part of the PR: ' + told + '. Delete the ones that are scratch. They do not hold the merge, so if one is work, git add it and push it now.';
  delivery.save(channel, { key: 'autopilot-scratch ' + task.id, terminal: dev.id, sessionId: dev.sessionId, text, beforeTurn: true, expiresAt: Date.now() + 60 * 60 * 1000 });
}
function tellDirty(channel, task, dev) {
  if (!dev || dev.exited || !task.worktree) return;
  const files = dirtyIn(task.worktree), rec = recOf(channel, task.pr);
  if (!files.length) { if (rec.dirtyTold) { rec.dirtyTold = null; save(); } return; }
  const told = files.slice(0, 5).map((f) => oneLine(f, 80)).join(', ');
  if (rec.dirtyTold === told) return;
  rec.dirtyTold = told; save();
  const text = 'Your checkout has uncommitted changes that hold the merge: ' + told + '. Commit and push them, or restore them with git checkout, so the PR holds all your work.';
  delivery.save(channel, { key: 'autopilot-dirty ' + task.id, terminal: dev.id, sessionId: dev.sessionId, text, beforeTurn: true, expiresAt: Date.now() + 60 * 60 * 1000 });
}
function mergeTest(channel, task, rec, decide, head, dev = terminal.find(channel, task.owner && task.owner.terminal)) {
  if (judging(rec)) return { act: 'wait', cond: 'review-not-posted', why: JUDGING };
  const v = latest(rec), d = decide(v && task.pr ? mainMerge.coveredVerdict(v, reviews.coveredHead(channel, task.pr, v.commit)) : v, !dev || dev.exited);
  const hold = d.act === 'merge' && holdOf(task, dev, Date.now(), undefined, head);
  if (hold && hold.reason === 'news-untold') return { act: 'bring-back', for: 'news', cond: 'merge-hold', why: 'There is review news its Dev was never told, and its session has ended, so Autopilot brings it back to tell it.' };
  if (hold && hold.reason === 'work-left-out') { tellDirty(channel, task, dev); return { ...graceFor(channel, task, rec, hold, head), cond: 'merge-hold' }; }
  if (rec.leftSeen && d.act === 'merge') { rec.leftSeen = null; save(); }
  if (d.act === 'merge' && !hold) tellScratch(channel, task, dev);
  return hold ? { ...hold, cond: 'merge-hold' } : d;
}
function forPersonMerge(channel, task, rec, pr, locked, refusals: any[] = []) {
  const v = latest(rec);
  const d = mergeTest(channel, task, rec, (x, gone) => plan.forReviewed(pr, x, roundsOf(rec), MAX_ROUNDS(), gone, undefined, reviews.noReview(channel, task.pr), plan.baseOf(task)), pr.headRefOid);
  return { ...plan.forPersonMerge(pr, locked, v, d, refusals), d };
}
async function follow(channel, task) {
  const rec = recOf(channel, task.pr), got = await readPr(task, rec);
  if (!got) return;
  if (!isOn(channel)) return;
  if (got.pr.state === 'MERGED') { markDone(channel, task); return; }
  if (got.pr.state !== 'OPEN') { endStaleSlot(channel, task.pr); return; }
  const locked = lockedFor(task, got.pr, got.files);
  if (!locked.length) { giveBackUnlocked(channel, task, rec); return; }
  await settleUpdate(channel, task, rec, got.pr);
  const f = forPersonMerge(channel, task, rec, got.pr, locked, setupRung.refusalsFor(task.pr, got.pr.headRefOid));
  if (plan.updateSettled({ from: rec.updateFrom, head: got.pr.headRefOid, status: got.pr.mergeStateStatus })) { rec.updateFrom = null; rec.updateWaits = 0; save(); }
  releaseUpdateTurn(channel, task, f.d);
  if (f.why !== rec.handedOver) {
    rec.handedOver = f.why; save();
    if (f.main && f.why !== rec.notedWhy) { rec.notedWhy = f.why; save(); tasks.record(task, { type: 'note', note: 'Autopilot: ' + f.why }); tasks.save(); }
  }
  readyNow(channel, task, rec, f);
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  if (await slotFor(channel, task, rec, got.pr, f, dev)) return;
  if (f.d.act === 'conflict') await askToMergeMain(channel, task, rec, got.pr, dev);
  else if (f.d.act === 'bring-back' && ['fix', 'conflict'].includes(f.d.for)) await bringBack(channel, task, rec, f.d, f.d.for === 'fix' ? latest(rec).commit : got.pr.headRefOid, got.pr);
}
const slotMs = () => Number(config.get('personSlotMinutes')) * 60000;
async function slotFor(channel, task, rec, pr, f, dev) {
  const c = chOf(channel), now = Date.now();
  const s = slotPlan.stepOf({ slot: c.slot || null, me: task.pr, now, limitMs: slotMs(), used: !!rec.slotUsed, act: f.d.act });
  if (s.act === 'end') { c.slot = null; save(); note(channel, (task.ticket || 'Task ' + task.id) + ': ' + s.why); }
  if (s.act === 'open') {
    takeSlot(channel, task.pr, now); rec.slotUsed = true;
    note(channel, (task.ticket || 'Task ' + task.id) + ': ' + s.why + ' The room merges nothing else for up to ' + Math.round(slotMs() / 60000) + ' minutes.');
  }
  if (!['open', 'keep'].includes(s.act)) { if (c.updating === task.pr) { c.updating = null; save(); } return false; }
  markSlotReady(channel, s.ready);
  if (!s.update) return false;
  await updateWithMain(channel, task, rec, pr, dev);
  return true;
}
function markSlotReady(channel, ready) { const slot = chOf(channel).slot; if (slot && slot.ready !== ready) { slot.ready = ready; save(); } }
function takeSlot(channel, pr, now) { chOf(channel).slot = { pr, since: now, ready: false }; save(); }
const slotHoldFor = (channel, pr, byPerson, now = Date.now()) => (byPerson ? null : slotPlan.holdOf({ slot: chOf(channel).slot || null, me: pr, now, limitMs: slotMs() }));
function slotReady(channel, pr, now = Date.now()) {
  const slot = store[channel] && store[channel].slot;
  return !!slot && slot.pr === pr && slot.ready && slotPlan.openOf({ slot, now, limitMs: slotMs() });
}
function endStaleSlot(channel, closed?) {
  const c = chOf(channel);
  if (!c.slot || (closed && c.slot.pr !== closed)) return;
  const open = !closed && tasks.list(channel).some((t) => t.pr === c.slot.pr && t.state !== 'done');
  if (open && slotPlan.openOf({ slot: c.slot, now: Date.now(), limitMs: slotMs() })) return;
  if (c.updating === c.slot.pr) c.updating = null;
  c.slot = null; save();
}
function giveBackUnlocked(channel, task, rec) {
  rec.ready = null;
  const c = chOf(channel), s = c.stuck && c.stuck[task.id];
  if (s) delete c.stuck[task.id];
  dropHandOver(rec); save(); reviews.giveReview(channel, task.pr);
  stuckLog.clear(channel, 'pr ' + task.pr);
  const why = 'the PR no longer changes a file only a person merges';
  if (task.state === 'waiting_on_you') tasks.setState(channel, task, (s && s.from) || 'in_review', BY, 'Autopilot: ' + why + ', so the task is back.');
  note(channel, (task.ticket || 'Task ' + task.id) + ': PR ' + number(task.pr) + ' no longer changes a file only a person merges, so Autopilot looks at it like any other PR.');
}
function readyNow(channel, task, rec, f) {
  if (rec.ready === f.ready) return;
  rec.ready = f.ready; save();
  if (!f.ready || rec.readyTold === f.ready) return;
  rec.readyTold = f.ready; save();
  note(channel, (task.ticket || 'Task ' + task.id) + ', PR ' + number(task.pr) + ': ' + f.why);
}
async function exhibitOf(task, pr, channel?, rec?) {
  if (!config.get('autopilotExhibit') || pr.state !== 'OPEN') return undefined;
  const got = await exhibit.read(task.pr, task.repo, pr.headRefOid);
  if (!channel || !rec) return got;
  const { exhibit: counted, fresh } = plan.inconclusiveNights(rec, got, today());
  if (!fresh) return counted;
  const run = runOf(channel, task);
  if (run) runs.exhibitWait(run);
  save();
  return counted;
}
function noCheck(channel, task, rec, pr) {
  const who = (task.ticket || 'Task ' + task.id) + ', PR ' + number(task.pr);
  return noCheckRun.run(plan.noCheckStep({ pr, rec, now: Date.now() }), rec, noCheckRun.deps({
    gh, repo: task.repo, pr: task.pr, who, save, number: number(task.pr), stamp: () => new Date().toISOString(),
    note: (text) => note(channel, text), head: pr.headRefOid,
    handOver: (why, reason, head) => handOver(channel, task, rec, why, reason, head),
  }));
}
async function lookAtPersons(channel, task) {
  const rec = recOf(channel, task.pr);
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  const got = await readPr(task, rec);
  if (!got || !isOn(channel) || got.pr.state !== 'OPEN') return;
  const { pr, files } = got;
  const v = latest(rec);
  const d = mergeTest(channel, task, rec, (x, gone) => plan.forPr(pr, files, x, roundsOf(rec), MAX_ROUNDS(), gone, undefined, reviews.noReview(channel, task.pr), plan.baseOf(task), ownRepo(task)), pr.headRefOid, dev);
  if (task.needsDev && d.act !== 'bring-back') { delete task.needsDev; tasks.save(); }
  if (task.bringBack && !(d.act === 'bring-back' && d.for === 'fix')) { delete task.bringBack; tasks.save(); }
  if (d.act === 'bring-back' && ['fix', 'conflict'].includes(d.for)) await bringBack(channel, task, rec, d, d.for === 'fix' ? v.commit : pr.headRefOid, pr);
}
async function redMainGate(channel, task, pr) {
  const main = await mainCi.check(channel, task.repo, task.base || await tasks.git(task.repo, ['symbolic-ref', '--short', 'HEAD']).catch(() => 'main'));
  if (!main || main.state !== 'red') return null;
  const red = await mainRed.look(channel, main) || { url: main.run.url, workflow: main.run.workflow, at: main.run.at, tests: { names: [], files: [] } };
  const mine = (await tickets.listAll(channel).catch(() => [])).find((t) => t.id === task.ticket);
  return mainRedPlan.mergeGate(red, !!mine && mainRedPlan.fixes(mine, red), pr.statusCheckRollup);
}
async function lookAtRevert(channel, r) {
  const pr = r.pr, rec = recOf(channel, pr);
  if (rec.act === 'done' || tasks.list(channel).some((t) => t.pr === pr)) return;
  let view, files;
  try { view = await ghDoor.pr(pr, r.top); if (view.state === 'OPEN') files = await ghDoor.files(pr, view.headRefOid, r.top); } catch (e) { rec.why = 'gh could not read the revert PR: ' + e.message; return; }
  if (view.state !== 'OPEN') { rec.act = 'done'; rec.why = 'The revert PR is ' + view.state.toLowerCase() + '.'; save(); return; }
  if (!rec.verdicts.length) {
    const [status, out] = await reviews.startAny(channel, { pr });
    if (status >= 400 && out.error === 'reviewed' && !judging(rec)) { const why = 'Its review gave no verdict, so a person decides.'; rec.act = 'person'; rec.why = why; if (rec.told !== why) { rec.told = why; note(channel, 'The revert PR ' + number(pr) + ': ' + why); } save(); return; }
  }
  if (judging(rec)) { rec.act = 'wait'; rec.why = JUDGING; return; }
  const own = setupFiles.ownRepo(r.top), ask = (p, ex?) => revertPlan.mergeStep({ pr: p, files, verdict: latest(rec), rounds: roundsOf(rec), maxRounds: MAX_ROUNDS(), own, exhibit: ex });
  let d = ask(view);
  if (d.act === 'merge') { const ex = await exhibitOf({ pr, repo: r.top }, view); if (ex !== undefined) d = ask(view, ex); }
  rec.act = d.act; rec.why = d.why;
  if (d.act === 'person') { if (rec.told !== d.why) { rec.told = d.why; note(channel, 'The revert PR ' + number(pr) + ': ' + d.why); } save(); return; }
  if (d.act !== 'merge') { save(); return; }
  const main = await mainCi.check(channel, r.top, r.base);
  if (!main || main.state !== 'red') { rec.act = 'wait'; rec.why = 'Main is not red, so the revert PR waits for a person.'; save(); return; }
  const c = chOf(channel);
  if (c.merged >= MAX_MERGES_A_DAY()) { rec.act = 'wait'; rec.why = 'Ready to merge, but Autopilot has merged ' + MAX_MERGES_A_DAY() + ' PRs today, its limit.'; save(); return; }
  const again = await ghDoor.pr(pr, r.top, { fresh: true, reserve: true }).catch(() => null);
  if (!again || again.headRefOid !== view.headRefOid || ask(again, await exhibitOf({ pr, repo: r.top }, again)).act !== 'merge') { rec.act = 'wait'; rec.why = 'The revert PR changed as it was about to merge, so it gets a look first.'; save(); return; }
  try { await gh(['pr', 'merge', pr, '--merge', '--match-head-commit', view.headRefOid], r.top); } catch (e) {
    const now = await ghDoor.pr(pr, r.top, { fresh: true, reserve: true }).catch(() => null);
    if (!now || now.state !== 'MERGED') { rec.act = 'wait'; rec.why = 'gh pr merge failed: ' + e.message; save(); return; }
  }
  rec.act = 'done'; rec.why = 'Autopilot merged the revert PR.'; rec.mergedHead = view.headRefOid; c.merged++; save();
  note(channel, 'Merged the revert PR ' + number(pr) + ' of a red main: ' + d.why);
}
async function lookAt(channel, task) {
  const rec = recOf(channel, task.pr);
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  const got = await readPr(task, rec);
  if (!got || !isOn(channel)) return;
  const { pr, files } = got;
  if (task.state === 'queued' && await whileQueued(channel, task, rec, pr)) return;
  trackApi(channel, rec, files);
  if (pr.state === 'OPEN' && rec.mergedHead === pr.headRefOid) { rec.why = 'Merged, but GitHub still shows the PR open.'; rec.act = 'wait'; return; }
  if (plan.bodyBack(rec, pr)) { rec.emptyBodyTold = false; save(); }
  if (await noCheck(channel, task, rec, pr)) return;
  await settleUpdate(channel, task, rec, pr);
  const v = latest(rec);
  let d = mergeTest(channel, task, rec, (x, gone) => plan.forPr(pr, files, x, roundsOf(rec), MAX_ROUNDS(), gone, undefined, reviews.noReview(channel, task.pr), plan.baseOf(task), ownRepo(task)), pr.headRefOid, dev);
  if (d.act === 'merge' || d.act === 'update') {
    const ex = await exhibitOf(task, pr, channel, rec);
    if (ex !== undefined) d = mergeTest(channel, task, rec, (x, gone) => plan.forPr(pr, files, x, roundsOf(rec), MAX_ROUNDS(), gone, ex, reviews.noReview(channel, task.pr), plan.baseOf(task), ownRepo(task)), pr.headRefOid, dev);
  }
  if (d.cond === 'ci-pending' && rec.updatedHead === pr.headRefOid) d = { ...d, why: 'Waiting for CI on the update with ' + plan.baseOf(task) + '.' };
  if (plan.updateSettled({ from: rec.updateFrom, head: pr.headRefOid, status: pr.mergeStateStatus })) { rec.updateFrom = null; rec.updateWaits = 0; save(); }
  releaseUpdateTurn(channel, task, d);
  if (plan.movesToReview(task, d)) {
    tasks.setState(channel, task, 'in_review', BY, 'Autopilot: the review of ' + pr.headRefOid.slice(0, 7) + ' says merge, CI is green and GitHub can merge it, so the task is back in review.');
    note(channel, (task.ticket || 'Task ' + task.id) + ' is back in review: the review of PR ' + number(task.pr) + ' says merge.');
  }
  if (d.act === 'wait' && reviews.selfReviewOverdue(channel, task.pr, pr.headRefOid)) {
    handOver(channel, task, rec, 'Its Dev has not run the code-review on its own diff in ' + Math.round(selfReview.HAND_OVER_MS / 60000) + ' minutes since the PR\'s head ' + pr.headRefOid.slice(0, 7) + ', so no review of PR ' + number(task.pr) + ' starts. Ask it to run mattpocock-skills:code-review. The task comes back by itself once it does.', 'no-self-review', pr.headRefOid);
    return;
  }
  if (d.act === 'person' && d.cond === 'review-not-on-head' && await headMoved(task, pr)) { rec.act = 'wait'; rec.why = 'The PR\'s head moved while Autopilot looked, so it looks again.'; save(); return; }
  d = plan.newsBack(d, { devGone: !dev || dev.exited, news: !!(task.reviews && task.reviews.pending) });
  rec.act = d.act;
  if (d.act !== 'merge') rec.why = d.why;
  if (task.needsDev && d.act !== 'bring-back') { delete task.needsDev; tasks.save(); }
  if (task.bringBack && !(d.act === 'bring-back' && ['fix', 'news'].includes(d.for))) { delete task.bringBack; tasks.save(); }
  if (d.act === 'wait') rec.why = reviews.deskLine(channel, task.pr) || rec.why;
  rec.why = workflowPush.reasonFor(channel, task.id, rec.why);
  if (d.act === 'done') markDone(channel, task);
  else if (d.act === 'merge') {
    const r = await lastChecks(channel, task, rec, pr, files, false);
    if (!r || !r.why || r.quiet) rec.why = workflowPush.reasonFor(channel, task.id, d.why);
    if (r) {
      if (r.askMain) await askApiMain(channel, task, rec, pr);
      if (r.why && !r.quiet) rec.why = r.why;
      if (r.act) rec.act = r.act;
      return;
    }
    const done = await mergeNow(channel, task, rec, pr.headRefOid, BY);
    if (done.state === 'failed') { handOver(channel, task, rec, done.why, 'merge-failed', pr.headRefOid); return; }
    if (done.state === 'moved') { rec.why = done.why; return; }
    if (done.state === 'merged' && !done.said && !done.again) note(channel, 'Merged PR ' + number(task.pr) + ' (' + (task.ticket || task.title) + '): ' + d.why);
  } else if (d.cond === 'body-empty') tellEmptyBody(channel, task, rec, pr);
  else if (d.act === 'update') await updateWithMain(channel, task, rec, pr, dev);
  else if (d.act === 'conflict') await askToMergeMain(channel, task, rec, pr, dev);
  else if (d.act === 'bring-back') await bringBack(channel, task, rec, d, d.for === 'fix' ? v.commit : pr.headRefOid, pr);
  else if (d.act === 'person' && d.reason === 'protected-file') {
    const f = forPersonMerge(channel, task, rec, pr, lockedFor(task, pr, files), setupRung.refusalsFor(task.pr, pr.headRefOid));
    handOver(channel, task, rec, f.why, d.reason, pr.headRefOid);
    readyNow(channel, task, rec, f);
  } else if (d.act === 'person') handOver(channel, task, rec, d.why, d.reason, (v && v.commit) || pr.headRefOid);
}
async function lastChecks(channel, task, rec, pr, files, byPerson): Promise<{ condition: string; why: string; act?: string; askMain?: boolean; quiet?: boolean } | null> {
  const c = chOf(channel), no = (condition, why, extra = {}) => ({ condition, why, ...extra });
  if (rec.removedHead === pr.headRefOid) return no('queue-removed', 'The merge queue removed it at this commit, so it waits for new commits.', { act: 'wait' });
  const waitsOnRed = await redMainGate(channel, task, pr);
  if (waitsOnRed) return no('main-red', waitsOnRed, { act: 'wait' });
  const turn = c.apiTurn && tasks.list(channel).some((x) => x.pr === c.apiTurn && x.pr !== task.pr && open(channel, x)) ? c.apiTurn : null;
  const seq = c.apiSeq || 0;
  if (plan.touchesApi(files) && task.worktree && rec.apiSeq !== seq && await holdsAll((args) => git(task.worktree, args), headsSince(c.apiHeads, rec.apiSeq || 0, seq), pr.headRefOid)) { rec.apiSeq = seq; save(); }
  const order = plan.apiTurn({ touches: plan.touchesApi(files), seen: rec.apiSeq, seq: c.apiSeq || 0, asked: rec.apiAsked, head: pr.headRefOid, turn: turn && number(turn), me: number(task.pr), base: plan.baseOf(task) });
  if (order.act === 'wait') return no('api-version-turn', order.why, { act: 'wait' });
  if (order.act === 'ask-main') return no('api-version-turn', 'Its Dev was asked to merge ' + plan.baseOf(task) + ' before it merges.', { act: 'wait', askMain: true });
  if (c.merged >= MAX_MERGES_A_DAY()) return no('merges-a-day', 'Ready to merge, but Autopilot has merged ' + MAX_MERGES_A_DAY() + ' PRs today, its limit. Merge it yourself, or wait for tomorrow.');
  const slotHold = slotHoldFor(channel, task.pr, byPerson);
  if (slotHold) return no('person-slot', slotHold.why, { act: 'wait' });
  if (!(await prComments.checkNow(channel, task))) return no('comments-unread', 'Ready to merge, but its comments could not be read, so it waits for the next look.');
  if (rec.handedOver && !byPerson) return no('handed-over', 'Autopilot handed it to the person: ' + rec.handedOver, { quiet: true });
  if (task.reviews && task.reviews.pending) return no('review-news', 'New review news came in as it was about to merge, so its Dev hears it first.', { act: 'wait' });
  const again = await ghDoor.pr(task.pr, task.repo, { fresh: true, reserve: true }).catch((e) => ({ failed: e.message }));
  if (again.failed) return no('gh-unreadable', 'Ready to merge, but gh could not read the PR again just before: ' + again.failed, { act: 'wait' });
  const lastEx = await exhibitOf(task, again, channel, rec);
  const updating = updateTurn(channel, task);
  if (updating) return no('update-turn', 'PR ' + number(updating) + ' is updating with ' + plan.baseOf(task) + ' first, so ' + plan.baseOf(task) + ' holds still for each of them and this PR merges after it.', { act: 'wait' });
  const last = mergeTest(channel, task, rec, (x, gone) => decideFor(byPerson, again, files, x, gone, lastEx, channel, task, rec), again.headRefOid);
  if (last.act !== 'merge') return no(last.cond || 'not-ready', last.why, { act: last.act === 'update' ? 'wait' : last.act });
  return null;
}
const decideFor = (byPerson, pr, files, v, gone, exhibit, channel, task, rec) => (!byPerson && headToHead.step(task)) || (byPerson
  ? plan.forReviewed(pr, v, roundsOf(rec), MAX_ROUNDS(), gone, exhibit, reviews.noReview(channel, task.pr), plan.baseOf(task))
  : plan.forPr(pr, files, v, roundsOf(rec), MAX_ROUNDS(), gone, exhibit, reviews.noReview(channel, task.pr), plan.baseOf(task), ownRepo(task), setupMode(task, pr, files)));
const updateTurn = (channel, task) => plan.updateTurnOf({ updating: chOf(channel).updating, me: task.pr, open: tasks.list(channel).filter((x) => open(channel, x)).map((x) => x.pr) });
function releaseUpdateTurn(channel, task, d) {
  const c = chOf(channel);
  if (c.updating === task.pr && !['merge', 'update'].includes(d.act) && !(d.act === 'wait' && d.cond === 'ci-pending')) { c.updating = null; save(); }
}
async function settleUpdate(channel, task, rec, pr) {
  if (!rec.updateFrom || pr.headRefOid === rec.updateFrom) return;
  const from = rec.updateFrom, m = task.pr.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\//);
  rec.updateFrom = null;
  let parents = [];
  try { parents = JSON.parse(await gh(['api', 'repos/' + m[1] + '/commits/' + pr.headRefOid, '--jq', '[.parents[].sha]'], task.repo)); } catch (e) { parents = []; }
  if (parents.length === 2 && parents[0] === from && reviews.coverUpdate(channel, task.pr, from, pr.headRefOid)) rec.updatedHead = pr.headRefOid;
  save();
}
async function updateWithMain(channel, task, rec, pr, dev) {
  const c = chOf(channel), turn = updateTurn(channel, task), base = plan.baseOf(task);
  rec.act = 'wait';
  if (turn) { rec.why = 'Updating with ' + base + ': PR ' + number(turn) + ' is updating first, so ' + base + ' holds still for each of them.'; return; }
  if (rec.updateFrom === pr.headRefOid) {
    const s = plan.updateStall({ waits: rec.updateWaits || 0 });
    rec.updateWaits = s.waits;
    if (s.act === 'person') { rec.updateFrom = null; rec.updateWaits = 0; if (c.updating === task.pr) c.updating = null; handOver(channel, task, rec, 'GitHub answered the update of PR ' + number(task.pr) + ' with ' + base + ' but the PR head ' + pr.headRefOid.slice(0, 7) + ' did not change in ' + s.waits + ' looks, and GitHub still says it is behind. Update it yourself, then move the card back to Autopilot.', 'update-stuck', pr.headRefOid); return; }
    rec.why = 'Updating with ' + base + ': waiting for GitHub to push the merge of ' + base + '.'; save(); return;
  }
  rec.updateWaits = 0;
  const m = task.pr.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\//);
  c.updating = task.pr; rec.updateFrom = pr.headRefOid; rec.why = 'Updating with ' + base + '.'; save();
  try { await gh(['api', 'repos/' + m[1] + '/pulls/' + number(task.pr).slice(1) + '/update-branch', '-X', 'PUT', '-f', 'expected_head_sha=' + pr.headRefOid], task.repo); } catch (e) {
    rec.updateFrom = null; c.updating = null; save();
    const why = mainMerge.refusal(e.message);
    if (why.kind === 'conflict') { await askToMergeMain(channel, task, rec, { ...pr, mergeStateStatus: 'DIRTY' }, dev); return; }
    if (why.kind === 'moved') { rec.why = 'The PR changed as it was about to update with ' + base + ', so it gets a look first.'; return; }
    if (why.kind === 'workflow') { handOver(channel, task, rec, 'GitHub refused to update PR ' + number(task.pr) + ' with ' + base + ': ' + base + '\'s new commits change a workflow file, which the App may not push (' + oneLine(e.message, 200) + '). Merge ' + base + ' into it yourself.', 'update-workflow', pr.headRefOid); return; }
    handOver(channel, task, rec, 'gh could not update PR ' + number(task.pr) + ' with ' + base + ': ' + oneLine(e.message, 200), 'update-failed', pr.headRefOid);
  }
}
async function mergeNow(channel, task, rec, head, by) {
  try { await gh(['pr', 'merge', task.pr, '--merge', '--match-head-commit', head], task.repo); } catch (e) {
    const now = await ghDoor.pr(task.pr, task.repo, { fresh: true, reserve: true }).catch(() => null);
    if (now && now.state === 'MERGED') { const first = counted(channel, task, rec, head, by); if (first) note(channel, 'Merged PR ' + number(task.pr) + ', though gh said: ' + e.message); return { state: 'merged', said: e.message, again: !first }; }
    if (now && now.headRefOid !== head) return { state: 'moved', why: 'New commits arrived as it was about to merge, so they get a review first.' };
    return { state: 'failed', why: 'gh pr merge failed: ' + e.message };
  }
  if (await mergeQueue.inQueue(task.pr, task.repo) !== false) { enqueued(channel, task, rec, head); return { state: 'queued' }; }
  return { state: 'merged', again: !counted(channel, task, rec, head, by) };
}
const trackApi = (channel, rec, files) => { if (files) { rec.apiFiles = plan.touchesApi(files); if (rec.apiSeq === undefined) rec.apiSeq = chOf(channel).apiSeq || 0; } };
const MERGE_NOT_YOURS = 'Only the person, and the Lead while Let the Lead merge is on, merge through the relay. Every merge passes the same checks as Autopilot\'s.';
async function mergeFor(channel, agent, body): Promise<[number, any]> {
  if (agent && !(agent.lead && agent.merge)) return [403, { ok: false, error: 'forbidden', message: MERGE_NOT_YOURS }];
  const byPerson = !agent, ref = String(body.pr || '').trim().replace(/^#/, ''), why = oneLine(String(body.why || ''), 200);
  if (!ref) return [400, { ok: false, error: 'bad_param', message: '"pr" is a PR number or link.' }];
  if (!why) return [400, { ok: false, error: 'bad_param', message: '"why" is one line on why this PR merges now.' }];
  if (agent && epicStore.landingRefused(channel, ref)) return [403, { ok: false, error: 'refused', condition: 'epic-landing', message: 'Not merged, epic-landing: PR ' + ref + ' brings a whole epic to main, and only a person merges it. The Lead\'s merge rung does not cover it.' }];
  const task = tasks.list(channel).find((x) => x.pr && x.state !== 'done' && (x.pr === ref || x.pr.split('/').pop() === ref));
  if (!task) return [404, { ok: false, error: 'not_a_task', message: 'No open task has that PR.' }];
  const rec = recOf(channel, task.pr), name = number(task.pr), scratch: any = {}, got = await readPr(task, scratch);
  const refuse = (condition, message, status = 409): [number, any] => [status, { ok: false, error: 'refused', condition, message: 'Not merged, ' + condition + ': ' + message }];
  if (!got) return refuse('gh-unreadable', scratch.why, 502);
  const { pr, files } = got;
  if (pr.state === 'MERGED') return refuse('already-merged', 'PR ' + name + ' is merged already.');
  if (pr.state !== 'OPEN') return refuse('pr-closed', 'PR ' + name + ' was closed without merging.');
  const locked = lockedFor(task, pr, files);
  if (locked.length && !byPerson) return refuse('protected-file', 'It changes ' + locked.join(' and ') + ', which only a person merges.', 403);
  const c = chOf(channel);
  if (c.day !== today()) { c.day = today(); c.merged = 0; save(); }
  trackApi(channel, rec, files);
  if (!(await prComments.checkNow(channel, task))) return refuse('comments-unread', 'its comments could not be read, so try again in a moment.');
  const ex = await exhibitOf(task, pr, channel, rec);
  const first = mergeTest(channel, task, rec, (x, gone) => decideFor(byPerson, pr, files, x, gone, ex, channel, task, rec), pr.headRefOid);
  if (first.act !== 'merge') return refuse(first.cond || 'not-ready', first.act === 'bring-back' && first.cond === 'merge-hold' ? 'There is review news its Dev was never told, and its session has ended. Bring the Dev back to tell it, then ask again.' : first.why);
  const checked = await lastChecks(channel, task, rec, pr, files, byPerson);
  if (checked) {
    if (checked.askMain) await askApiMain(channel, task, rec, pr);
    return refuse(checked.condition, checked.condition === 'merges-a-day' ? MAX_MERGES_A_DAY() + ' PRs merged today through the relay, its limit (Merges a day). Merge it on GitHub, or wait for tomorrow.' : checked.why);
  }
  if (task.state === 'queued' || rec.mergedHead === pr.headRefOid) return refuse('already-merged', 'PR ' + name + ' is merged or in the merge queue already.');
  const by = byPerson ? 'you' : 'Lead', who = byPerson ? 'the person' : 'the Lead';
  const done = await mergeNow(channel, task, rec, pr.headRefOid, by);
  if (done.state === 'moved') return refuse('head-moved', done.why);
  if (done.state === 'failed') return refuse('merge-failed', done.why, 502);
  if (done.again) return refuse('already-merged', 'PR ' + name + ' was merged by another call at the same time.');
  const text = 'PR ' + name + ' ' + (done.state === 'queued' ? 'went into the merge queue' : 'merged') + ' at the request of ' + who + ': ' + why;
  note(channel, text + ' (' + (task.ticket || task.title) + ').');
  tasks.record(task, { type: 'note', note: text + '.' }); tasks.save();
  return [200, { ok: true, merged: done.state === 'merged', queued: done.state === 'queued', pr: task.pr, head: pr.headRefOid, message: text + '.' }];
}
const ownRepo = (task) => setupFiles.ownRepo(task.repo);
const setupMode = (task, pr, files) => setupRung.modeFor(task.pr, pr.headRefOid, files, ownRepo(task));
const lockedFor = (task, pr, files) => plan.lockedOf(files, ownRepo(task), setupMode(task, pr, files));
const CONFLICT_KEY = (task) => 'autopilot-conflict ' + task.pr;
const CONFLICT_ASK_MS = Number(process.env.RELAY_CONFLICT_ASK_MS) > 0 ? Number(process.env.RELAY_CONFLICT_ASK_MS) : 12 * 60 * 60 * 1000;
const mergeBase = (task, short = false) => ' ' + conflictText.STEPS(plan.baseOf(task), short) + ' A follow-up review checks how you resolved it.';
async function conflictAsk(channel, task, rec, pr, dev?) {
  const again = rec.conflictAsks > 1, base = plan.baseOf(task);
  const jobs = again && dev ? stuckJobsOf(dev).map((j) => ({ command: oneLine(j.command, 120), minutes: Math.floor((Date.now() - j.since) / 60000) })) : [];
  const files = again ? (task.worktree ? await conflictText.filesOnce(channel + ' ' + task.pr, pr.headRefOid, () => conflictText.readFiles(task.worktree, base)).catch(() => []) : []) : [];
  const text = again ? conflictText.retry(task.pr, pr.headRefOid, task.branch, files, jobs, base) : 'Your PR ' + task.pr + ' was reviewed, but it conflicts with ' + base + '.' + mergeBase(task);
  delivery.save(channel, { key: CONFLICT_KEY(task), terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + CONFLICT_ASK_MS, text,
    on: (what, typedAt) => {
      if (rec.conflictAt !== pr.headRefOid) return;
      if (what === 'delivered') { rec.conflictTypedAt = typedAt || Date.now(); rec.conflictTurnAt = null; save(); }
      else if (what === 'expired') { rec.conflictExpired = true; save(); }
    } });
}
async function askToMergeMain(channel, task, rec, pr, dev) {
  const pending = delivery.pending(channel).some((d) => d.key === CONFLICT_KEY(task));
  const same = rec.conflictAt === pr.headRefOid;
  if (same && pending) { await conflictAsk(channel, task, rec, pr, dev); return false; }
  if (same && plan.ownTurn(rec, dev)) { rec.conflictTurnAt = dev.turnAt; save(); }
  const dropped = same && plan.droppedAsk(rec, dev);
  if (same && dropped) {
    const fresh = await ghDoor.pr(task.pr, task.repo, { fresh: true }).catch(() => null);
    if (!fresh || fresh.headRefOid !== pr.headRefOid || fresh.mergeStateStatus !== 'DIRTY') return false;
  }
  const merged = !same && !!rec.conflictAt && !!task.worktree && await mergedMain((args) => git(task.worktree, args), rec.conflictAt, pr.headRefOid);
  const step = plan.conflictStep({ known: !!rec.conflictAt, sameHead: same, dropped, mergedMain: merged, mainMerges: rec.mainMerges || 0, asks: rec.conflictAsks || 1, cap: MAIN_MERGES() });
  if (step.act === 'wait') return false;
  const at = pr.headRefOid.slice(0, 7), base = plan.baseOf(task);
  if (step.act === 'person' && step.reason === 'main-kept-moving') {
    rec.mainMerges = step.merges;
    handOver(channel, task, rec, 'Main kept moving. Its Dev merged ' + base + ' into PR ' + number(task.pr) + ' ' + step.merges + ' times in a row as asked, and the PR conflicted again each time, now at ' + at + '. Merge ' + base + ' yourself when other PRs stop merging, then move the card back to Autopilot.', 'main-kept-moving', pr.headRefOid, await baseRefOf.baseRefLater(task.worktree || update.DIR, base));
    return true;
  }
  if (step.act === 'person') {
    handOver(channel, task, rec, plan.conflictWords(!!rec.conflictExpired, base, number(task.pr), at).handover, 'conflict-dropped', pr.headRefOid, await baseRefOf.baseRefLater(task.worktree || update.DIR, base));
    return true;
  }
  rec.mainMerges = step.merges; rec.conflictAsks = step.asks;
  if (step.moved) note(channel, 'PR ' + number(task.pr) + ' conflicts again at ' + at + ' after its Dev merged ' + base + ', since ' + base + ' moved. That is not counted against the Dev, so it was asked again.');
  else if (!step.first) note(channel, plan.conflictWords(!!rec.conflictExpired, base, number(task.pr), at).again);
  else note(channel, 'PR ' + number(task.pr) + ' conflicts with ' + base + ', so its Dev was asked to merge ' + base + '.');
  rec.conflictAt = pr.headRefOid; rec.conflictTypedAt = null; rec.conflictTurnAt = null; rec.conflictExpired = false; rec.apiSeq = chOf(channel).apiSeq || 0; save();
  await failuresModule.askedMain(channel, task, pr.headRefOid);
  await conflictAsk(channel, task, rec, pr, dev);
  return false;
}
const APIMAIN_KEY = (task) => 'autopilot-api-main ' + task.pr;
async function askApiMain(channel, task, rec, pr) {
  const c = chOf(channel);
  const short = await conflictText.isShortRun(task.worktree, plan.baseOf(task));
  await failuresModule.askedMain(channel, task, pr.headRefOid);
  c.apiTurn = task.pr; rec.apiAsked = { seq: c.apiSeq || 0, head: pr.headRefOid }; save();
  delivery.save(channel, { key: APIMAIN_KEY(task), terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    text: 'Your PR ' + task.pr + ' is ready to merge, but another PR that changes the API version merged first.' + mergeBase(task, short) });
  note(channel, 'PR ' + number(task.pr) + ' changes the API version, and another PR that does merged first, so its Dev was asked to merge ' + plan.baseOf(task) + ' before it merges.');
}
const EMPTY_BODY_TEXT = 'Your PR\'s description is empty. Write it again with the evidence, and run gh pr edit from your checkout.';
function tellEmptyBody(channel, task, rec, pr) {
  if (!plan.emptyBodyTell(rec, pr)) return;
  save();
  delivery.save(channel, { key: 'autopilot-empty-body ' + task.pr, terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000, text: EMPTY_BODY_TEXT });
  note(channel, (task.ticket || 'Task ' + task.id) + ': PR ' + number(task.pr) + ' has an empty description, so Autopilot does not merge it and its Dev was told.');
}
const WAITS_FOR_ROOM = ['wip_limit', 'full', 'running'];
const REDBACK_KEY = (task) => 'autopilot-red-back ' + task.pr;
const FIXBACK_KEY = (task) => 'autopilot-fix-back ' + task.pr;
function tellAgain(channel, task, rec, d) {
  const waiting = (key) => delivery.pending(channel).some((x) => x.key === key);
  if (d.for === 'red') {
    if (waiting(REDBACK_KEY(task))) return;
    const after = ' Start each reply you post with ' + prComments.DEV_MARK + ' so the room does not send it back to you.';
    const send = (what) => delivery.save(channel, { key: REDBACK_KEY(task), terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000, text: pushHold.RED_CI_TEXT + ' PR: ' + task.pr + what + after });
    const nobody = ' Run gh pr checks ' + task.pr + ' to see which check failed.';
    ghDoor.pr(task.pr, task.repo).then((p) => pipeline.failedOf(p.statusCheckRollup)).catch(() => [])
      .then((checks) => (checks.length ? failing.textOf(checks, task.repo).then((lines) => send(' The failing checks:\n' + lines + '\n')) : send(nobody)));
    return;
  }
  const v = latest(rec), url = v && postOf(channel, v);
  if (d.for !== 'fix' || !url || waiting(FIXBACK_KEY(task))) return;
  delivery.save(channel, { key: FIXBACK_KEY(task), terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    text: 'Your PR ' + task.pr + ' was reviewed at ' + v.commit.slice(0, 7) + ', and the review says fix: ' + url + '. ' + prComments.FIX + ' Start each reply you post with ' + prComments.DEV_MARK + ' so the room does not send it back to you.' });
}
const RELAY = 'the relay';
const RESTART_KEY = (task) => 'autopilot-dev-restart ' + task.pr;
function restarted(channel, task, rec, reason) {
  rec.devRestarts = (rec.devRestarts || []).concat({ reason: oneLine(reason, 300), at: new Date().toISOString() }); save();
  const v = latest(rec), w = task.owner && terminal.find(channel, task.owner.terminal);
  if (w) delivery.save(channel, { key: RESTART_KEY(task), terminal: w.id, sessionId: w.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000, text: devGone.restartText({ pr: task.pr, review: v && postOf(channel, v) || null, reason, n: rec.devRestarts.length }) + ' Start each reply you post with ' + prComments.DEV_MARK + ' so the room does not send it back to you.' });
  jams.record(channel, { kind: 'dev-idle', ticket: task.ticket || undefined, pr: task.pr, fix: oneLine('Brought the Dev back for the ' + (rec.devRestarts.length === 1 ? 'first' : 'second') + ' restart: ' + reason, 200), by: 'the relay', worker: 'autopilot' });
}
function restartStalled(channel, task, rec, reason) {
  if (devGone.step({ pr: true, commits: null, dirty: null, restarts: rec.devRestarts || [] }).act !== 'bring-back') return false;
  const [status, out] = resumeDev(channel, task, BY);
  if (status < 400) { restarted(channel, task, rec, reason); note(channel, (task.ticket || 'Task ' + task.id) + ': its Dev was gone and nothing moved, so Autopilot brought it back.'); return true; }
  if (!WAITS_FOR_ROOM.includes(out.error)) return false;
  task.bringBack = Object.assign(task.bringBack || { at: Date.now() }, { why: out.message, error: out.error }); tasks.save();
  return true;
}
const restartsLeft = (channel, task) => { const rec = task.pr && chOf(channel).prs[task.pr]; return !!rec && devGone.step({ pr: true, commits: null, dirty: null, restarts: rec.devRestarts || [] }).act === 'bring-back'; };
function restartHanded(channel, task, why) {
  const rec = task.pr && chOf(channel).prs[task.pr];
  if (!rec || task.state !== 'waiting_on_you' || handedReasonFor(channel, task) !== 'stalled' || !restartsLeft(channel, task)) return [409, { ok: false, error: 'not_handed', message: 'This task was not handed over as stalled with its Dev gone and restarts left.' }];
  const out = tasks.resume(channel, task, {}, ctx, RELAY);
  if (out[0] >= 400) return out;
  restarted(channel, task, rec, why);
  giveBack(channel, task, rec, 'its Dev was gone and nothing moved, so its Dev was brought back');
  return [200, { ok: true }];
}
const NEWS_BACKS = 3;
function bringBackHanded(channel, task) {
  const rec = task.pr && chOf(channel).prs[task.pr];
  if (!rec || task.state !== 'waiting_on_you' || handedReasonFor(channel, task) !== 'news-untold') return [409, { ok: false, error: 'not_handed', message: 'This task was not handed over for review news its Dev never heard.' }];
  const out = resumeDev(channel, task, RELAY);
  if (out[0] >= 400) return out;
  giveBack(channel, task, rec, 'its Dev was brought back for the review news it was never told');
  return [200, { ok: true }];
}
async function bringBack(channel, task, rec, d, commit, pr) {
  const giveUp = (c, t, r, why, reason, head) => { delete t.needsDev; return mineTask(t) ? handOver(c, t, r, why, reason, head) : (r.act = 'wait', r.why = why, save()); };
  const name = task.ticket || 'Task ' + task.id, what = { fix: 'the fixes the last review asks for', news: 'review news it was never told', red: 'the failed check' }[d.for] || 'a merge of ' + plan.baseOf(task);
  const step = ' Press Bring back on its task, then move its card back to Autopilot.';
  if (!task.needsDev) { task.needsDev = { at: Date.now(), for: d.for }; tasks.save(); }
  const key = d.for + ' ' + commit + (d.for === 'news' && task.reviews && task.reviews.newest ? ' ' + task.reviews.newest : '');
  const perHead = rec.newsBacks && rec.newsBacks.head === commit ? rec.newsBacks.n : 0;
  if (d.for === 'news' && perHead >= NEWS_BACKS && rec.broughtBack !== key) { giveUp(channel, task, rec, 'Its Dev was brought back ' + NEWS_BACKS + ' times for ' + what + ' at ' + commit.slice(0, 7) + ', and is not running again.' + step, 'dev-gone', commit); return; }
  const again = rec.broughtBack === key ? 'Its Dev was brought back for ' + what + ' at ' + commit.slice(0, 7) + ', and ended again' : null;
  if (again && !mineTask(task)) { giveUp(channel, task, rec, 'Its Dev was brought back once for ' + what + ' at ' + commit.slice(0, 7) + ', and is not running again.' + step, 'dev-gone', commit); return; }
  if (again && devGone.step({ pr: true, commits: null, dirty: null, restarts: rec.devRestarts || [] }).act === 'hand-over') { giveUp(channel, task, rec, devGone.handOverWhy(rec.devRestarts, again) + step, 'dev-gone', commit); return; }
  if (d.for === 'conflict' && await askToMergeMain(channel, task, rec, pr, terminal.find(channel, task.owner && task.owner.terminal))) return;
  const [status, out] = resumeDev(channel, task, BY);
  if (status < 400) {
    rec.broughtBack = key;
    if (d.for === 'news') rec.newsBacks = { head: commit, n: perHead + 1 };
    rec.act = 'wait'; rec.why = 'Autopilot brought its Dev back for ' + what + '.'; save();
    tellAgain(channel, task, rec, d);
    if (again) restarted(channel, task, rec, again);
    note(channel, name + ': its Dev was not running, so Autopilot brought it back for ' + what + '.');
    return;
  }
  if (WAITS_FOR_ROOM.includes(out.error)) {
    rec.act = 'wait'; rec.why = 'Its Dev is not running, and Autopilot brings it back for ' + what + ' once it can: ' + out.message;
    if (['fix', 'news'].includes(d.for)) { task.bringBack = Object.assign(task.bringBack || { at: Date.now() }, { why: out.message, error: out.error }); tasks.save(); }
    return;
  }
  giveUp(channel, task, rec, 'Its Dev is not running, and Autopilot could not bring it back for ' + what + ': ' + out.message + step, 'dev-gone', commit);
}
function counted(channel, task, rec, head, by = BY) {
  if (rec.mergedHead === head) return false;
  const c = chOf(channel), run = runOf(channel, task);
  rec.mergedHead = head; c.merged++;
  if (c.apiTurn === task.pr) c.apiTurn = null;
  if (c.updating === task.pr) c.updating = null;
  if (rec.apiFiles) { c.apiHeads = withHead(c.apiHeads, c.apiSeq || 0, head); c.apiSeq = (c.apiSeq || 0) + 1; }
  if (run) runs.merged(run, Date.now(), by);
  c.setupMerges = setupRung.record(c.setupMerges, task.pr, task.ticket, head, by);
  for (const fn of hooks.roomMerged.fns) { try { fn(channel, task, by); } catch (e) { console.error('A room merge callback failed: ' + e.message); } }
  save();
  return true;
}
const QUEUE_KEY = (task) => 'autopilot-queue-out ' + task.pr;
function enqueued(channel, task, rec, head) {
  rec.queuedHead = head; rec.act = 'wait'; rec.why = 'In the merge queue. It counts as merged once GitHub says MERGED.'; save();
  tasks.setState(channel, task, 'queued', BY, 'Autopilot: PR ' + number(task.pr) + ' is in the merge queue.');
  note(channel, 'PR ' + number(task.pr) + ' (' + (task.ticket || task.title) + ') is in the merge queue.');
}
async function failedInGroup(task) {
  const n = task.pr.split('/').pop();
  try {
    const list = JSON.parse(await ghDoor.run(['run', 'list', '--event', 'merge_group', '--limit', '30', '--json', 'databaseId,workflowName,conclusion,url,headBranch'], { cwd: task.repo }));
    const run = list.find((r) => new RegExp('/pr-' + n + '-').test(r.headBranch || '') && ['failure', 'timed_out', 'startup_failure'].includes(String(r.conclusion || '').toLowerCase()));
    if (!run) return null;
    const tail = await failing.tailOf(task.repo, run.databaseId);
    let jobs = [];
    try { jobs = JSON.parse(await ghDoor.run(['run', 'view', String(run.databaseId), '--json', 'jobs'], { cwd: task.repo })).jobs.filter((j) => String(j.conclusion).toLowerCase() === 'failure').map((j) => j.name); } catch (e) { jobs = []; }
    return { line: oneLine(run.workflowName + (jobs.length ? ', ' + jobs.join(', ') : '') + ' (' + run.url + ')'), check: oneLine(run.workflowName + (jobs.length ? ', ' + jobs.join(', ') : '')), tail };
  } catch (e) { return null; }
}
async function whileQueued(channel, task, rec, pr) {
  if (pr.state === 'MERGED') { counted(channel, task, rec, rec.queuedHead || pr.headRefOid); markDone(channel, task); return true; }
  const queued = pr.state === 'OPEN' ? await mergeQueue.inQueue(task.pr, task.repo) : false;
  if (queued !== false) { rec.act = 'wait'; rec.why = queued ? 'In the merge queue. It counts as merged once GitHub says MERGED.' : 'In the merge queue, but gh could not say whether it still is.'; return true; }
  const found = pr.state === 'OPEN' ? await failedInGroup(task) : null;
  const failed = found && found.line;
  const why = pr.state === 'OPEN' ? 'The merge queue removed PR ' + number(task.pr) + (failed ? ': its group failed at ' + failed : ', and no failed check was found for its group') + '.' : 'PR ' + number(task.pr) + ' was closed while in the merge queue.';
  rec.removedHead = rec.queuedHead || pr.headRefOid; rec.queuedHead = null; rec.act = 'wait'; rec.why = why;
  const again = pr.state === 'OPEN' && found && rec.removedFor === found.check;
  rec.removedFor = pr.state === 'OPEN' && found ? found.check : null; save();
  if (again) { rec.removedFor = null; handOver(channel, task, rec, why + ' It was removed twice in a row for the same check, so it waits on you.', 'queue-removed-twice', rec.removedHead); return true; }
  tasks.setState(channel, task, 'in_review', BY, 'Autopilot: ' + why);
  note(channel, (task.ticket || 'Task ' + task.id) + ' is back in review: ' + why);
  if (pr.state === 'OPEN') delivery.save(channel, { key: QUEUE_KEY(task), terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    text: 'The merge queue removed your PR ' + task.pr + ': its group, tested with the PRs ahead of it, failed' + (failed ? ' at ' + failed : '') + '.' + (found && found.tail ? ' The last lines of its log:\n' + found.tail + '\n' : '') + ' Run gh pr checks ' + task.pr + ' and the failed run to see why, fix it in this PR, and push. Start each reply you post with ' + prComments.DEV_MARK + ' so the room does not send it back to you.' });
  return pr.state !== 'CLOSED';
}
function markDone(channel, task) {
  if (workflowPush.waits(channel, task.id)) return;
  tasks.noteMerged(task);
  const run = track(channel, task), rec = task.pr && chOf(channel).prs[task.pr];
  if (run && runs.merged(run, Date.now(), rec && rec.mergedHead ? BY : 'you')) save();
  tasks.setState(channel, task, 'done', BY, 'PR ' + number(task.pr) + ' merged.');
  const w = terminal.find(channel, task.owner && task.owner.terminal);
  if (w && !w.exited && w.state !== 'working' && w.state !== 'waiting') terminal.stop(w);
  note(channel, (task.ticket || 'Task ' + task.id) + ' is done: PR ' + number(task.pr) + ' merged.');
  if (plan.pullsRelay(task.repo, update.DIR, task.base, update.BRANCH)) pullMain(channel);
}
async function mergedYet(channel, task) {
  let pr;
  try { pr = await ghDoor.pr(task.pr, task.repo); } catch (e) { return; }
  if (pr.state === 'MERGED') markDone(channel, task);
}
function handOver(channel, task, rec, why, reason, head?, main?, stop?) {
  if (task.bringBack || task.needsDev) { delete task.bringBack; delete task.needsDev; tasks.save(); }
  const again = plan.handedAgain(rec.lastHanded, { reason, head: head || null, main: main || null });
  rec.lastHanded = { reason, head: head || null, main: main || null };
  if (again) {
    rec.handedOver = why; rec.handedOverAt = new Date().toISOString(); rec.handedReason = reason; rec.handedOverHead = head || null; save();
    handRun(channel, task, reason, stop);
    tasks.setState(channel, task, 'waiting_on_you', BY, 'Autopilot: ' + why, undefined, { code: reason, why });
    return;
  }
  rec.handedOver = why; rec.handedOverAt = new Date().toISOString(); rec.handedReason = reason; rec.handedOverHead = head || null; save();
  handRun(channel, task, reason, stop);
  if (reason === 'main-kept-moving' || reason === 'conflict-dropped') {
    const fix = reason === 'main-kept-moving' ? 'Main kept moving: the Dev merged ' + plan.baseOf(task) + ' as asked and the PR conflicted again.' : plan.conflictWords(!!rec.conflictExpired, plan.baseOf(task), '', '').jam;
    jams.record(channel, { kind: 'handed-over', fix: fix + ' Reason ' + reason + '.', ticket: task.ticket, pr: task.pr, by: 'autopilot' });
  }
  stuckLog.raise(channel, { kind: 'handed-over', id: task.pr ? 'pr ' + task.pr : 'task ' + task.id, text: (task.ticket || 'Task ' + task.id) + ' waits on you: ' + why });
  tasks.setState(channel, task, 'waiting_on_you', BY, 'Autopilot: ' + why, undefined, { code: reason, why });
  note(channel, (task.ticket || 'Task ' + task.id) + ' waits on you: ' + why);
}
function pullMain(channel) {
  update.run(ctx).then(([status, out]) => { if (status >= 400 || out.restart === false) note(channel, (status >= 400 ? 'Could not pull main into the relay\'s folder: ' : '') + out.message); })
    .catch((e) => note(channel, 'Could not pull main into the relay\'s folder: ' + e.message));
}
async function redFixOf(channel, only) {
  const hasTask = (t) => !!tasks.ofTicket(channel, t);
  for (const main of mainCi.redOf(channel)) {
    const rec = await mainRed.look(channel, Object.assign({ state: 'red' }, main));
    const fix = rec && plan.fixTicket(await tickets.listAll(channel), hasTask, only, (t) => mainRedPlan.fixes(t, rec));
    if (fix) return { fix, rec };
  }
  return null;
}
const REVIEW_LIMIT = () => Number(process.env.RELAY_REVIEW_START_LIMIT_MS) > 0 ? Number(process.env.RELAY_REVIEW_START_LIMIT_MS) : undefined;
function waitingReviews(channel) {
  const c = chOf(channel), starting = reviews.startingOf(channel), queued = [...new Set(reviews.waiting(channel).concat(starting))];
  const limits = REVIEW_LIMIT() ? { reviewMs: REVIEW_LIMIT() } : undefined;
  const r = reviewWait.holdsOf(c.reviewWait, queued.map((pr) => ({ pr, canStart: starting.includes(pr) || reviews.canStartNow(channel, pr) })), Date.now(), limits);
  const changed = JSON.stringify(r.state) !== JSON.stringify(c.reviewWait);
  c.reviewWait = r.state;
  const minutes = reviewWait.minutesOf(limits ? limits.reviewMs : waitLadder.LIMITS.reviewMs);
  for (const pr of r.fresh) {
    const task = tasks.list(channel).find((t) => t.pr === pr);
    jams.record(channel, Object.assign(reviewWait.jamOf(pr, minutes), { ticket: task && task.ticket || undefined, since: new Date(r.state.since[pr]).toISOString() }));
    note(channel, 'The review of ' + pr + ' did not start in ' + minutes + ' minutes, so Autopilot starts the next ticket without waiting for it.');
  }
  if (changed) save();
  return r.holds;
}
const reviewStuckItems = (channel) => {
  const w = store[channel] && store[channel].reviewWait;
  if (!w) return [];
  const minutes = reviewWait.minutesOf(REVIEW_LIMIT() || waitLadder.LIMITS.reviewMs);
  return Object.keys(w.jammed).map((pr) => reviewWait.itemOf(pr, w.since[pr], minutes));
};
const loadOf = (channel) => finishFirst.load(tasks.building(channel), tasks.list(channel).filter((t) => !tasks.counted(channel, t)));
async function maybeStart(channel) {
  const skip = new Set<string>();
  for (let seen = -1; seen !== skip.size;) { seen = skip.size; await maybeStartOnce(channel, skip); }
}
async function maybeStartOnce(channel, skip: Set<string>) {
  const c = chOf(channel);
  for (const said of pmCheck.takeHeld(channel)) note(channel, said);
  if (starting || tasks.busy() || update.restarting()) return;
  if (update.waiting()) {
    const why = 'An update waits for a quiet moment, so Autopilot starts no new task until the relay has restarted.';
    if (c.idle !== why) { c.idle = why; note(channel, why); }
    return;
  }
  if (c.idle === 'An update waits for a quiet moment, so Autopilot starts no new task until the relay has restarted.') { c.idle = null; save(); }
  const limit = MAX_MERGES_A_DAY();
  if (c.merged >= limit) {
    const why = 'Autopilot merged ' + c.merged + ' PR' + (c.merged === 1 ? '' : 's') + ' today, its limit. It starts again tomorrow, or raise Merges a day in Settings.';
    if (c.idle !== why) { c.idle = why; note(channel, why); }
    return;
  }
  if (/^Autopilot merged \d+ PRs? today, its limit\./.test(c.idle || '')) { c.idle = null; save(); }
  const owed = owedFirst.oldest(tasks.list(channel).filter((t) => open(channel, t)));
  if (owed) { c.idle = 'Waiting to bring back the Dev of ' + (owed.ticket || 'task ' + owed.id) + ' for fixes first: ' + owed.bringBack.why; return; }
  if (/^Held: /.test(c.idle || '')) { c.idle = null; save(); }
  if (noPrHold.holdsStarts(c.noPrHold)) { c.idle = noPrHold.idleOf(c.noPrHold.hold); return; }
  const openTasks = tasks.list(channel).filter((t) => open(channel, t));
  const redFix = await redFixOf(channel, c.only);
  const rollbackFix = redFix ? null : rollbackFirst.fixOf(await tickets.listAll(channel), (t) => skip.has(t.id) || !!tasks.ofTicket(channel, t), rollbackTicket.idsOf(channel));
  if (!rollbackFirst.startsFirst(openTasks.length, AT_ONCE(), redFix || rollbackFix)) {
    const name = (t) => (t.ticket || 'task ' + t.id) + (workflowPush.waits(channel, t.id) ? ' (waits for the person to push)' : '');
    const why = 'Tickets at once is full: ' + openTasks.length + ' open ' + (openTasks.length === 1 ? 'task holds' : 'tasks hold') + ' the ' + AT_ONCE() + ' ' + (AT_ONCE() === 1 ? 'slot' : 'slots') + ' (' + openTasks.map(name).join(', ') + '). A task that waits for the person or is done frees one.';
    if (c.idle !== why) { c.idle = why; note(channel, why); }
    return;
  }
  const held = tickets.heldWhy(channel);
  if (held) { c.idle = held; return; }
  starting = true;
  try {
    const all = await tickets.listAll(channel);
    const asked = pmCheck.prefer(channel);
    let next = (redFix && redFix.fix && !skip.has(redFix.fix.id) && redFix.fix) || rollbackFix || plan.nextTicket(all, (t) => skip.has(t.id) || !!tasks.ofTicket(channel, t), c.only, asked);
    if (!redFix && asked && (!next || next.id !== asked)) pmCheck.clearPrefer(channel);
    if (!next) {
      const skipped = c.only ? '' : plan.skippedWhy(all, (t) => !!tasks.ofTicket(channel, t), c.only);
      const none = c.only ? plan.whyNoneAllowed(all, (t) => !!tasks.ofTicket(channel, t), c.only) : 'Nothing in Ready that a person approved and that is not blocked, on hold, replaced or waiting on a design ticket.' + (skipped ? ' Not startable: ' + skipped : '');
      const left = config.get('autopilotApproveTriage') ? await tickets.leftOutByItself(channel, c.only).catch(() => []) : [];
      c.idle = left.length ? none + ' Left in Triage, not approved by itself: ' + left.slice(0, 3).map(([id, why]) => why.startsWith(id + ' ') ? why : id + ': ' + why).join(' ') + (left.length > 3 ? ' And ' + (left.length - 3) + ' more.' : '') : none;
      return;
    }
    const usageHeld = claudeUsage.holdProblem({ on: config.get('usageHold'), level: config.get('usageHoldPercent'), view: claudeUsage.view(Date.now()) });
    if (usageHeld) { c.idle = 'Not starting: ' + usageHeld; return; }
    const lowLoaded = lowLoad.hold();
    if (lowLoaded) { c.idle = lowLoaded; return; }
    const strained = hostLoad.gate();
    if (!strained.ok) { c.idle = strained.idle; return; }
    const started = await startCheck.gate(channel, next.repo);
    if (!started.ok) { c.idle = started.idle; return; }
    if (redFix) c.idle = 'Main is red; starting ' + next.id + ', which fixes it';
    else {
      const main = await mainCi.check(channel, next.repo, next.base || await tasks.git(next.repo, ['symbolic-ref', '--short', 'HEAD']).catch(() => 'main'));
      if (main && main.state === 'red') {
        const rec = await mainRed.look(channel, main);
        const hasTask = (t) => !!tasks.ofTicket(channel, t);
        const fix = rec && plan.fixTicket(await tickets.listAll(channel), (t) => skip.has(t.id) || hasTask(t), c.only, (t) => mainRedPlan.fixes(t, rec));
        if (fix) { next = fix; c.idle = 'Main is red; starting ' + next.id + ', which fixes it'; }
      }
    }
    const waitWip = (message) => { c.idle = 'Waiting for room under the WIP limit: ' + message; };
    const building = loadOf(channel);
    if (building >= tasks.wipLimit()) { waitWip(building + (building === 1 ? ' task is' : ' tasks are') + ' being built' + (building > tasks.building(channel) ? ' or waiting for a Dev' : '') + ', and the limit is ' + tasks.wipLimit() + '.'); return; }
    const queued = waitingReviews(channel);
    if (queued.length) { c.idle = 'Waiting for the review of PR ' + number(queued[0]) + ' to start: it goes first.'; return; }
    const check = pmCheck.consult(channel, next, all);
    if (check.wait) { c.idle = check.wait; return; }
    if (check.hold) {
      const held = await tickets.holdByRelay(channel, next, check.hold);
      if (!held.ok) { pmCheck.holdFailed(channel, next.id); c.idle = 'The relay could not hold ' + next.id + ' (' + check.hold.answer + '), so the PM checks it.'; return; }
      pmCheck.heldByCode(channel, next.id);
      c.idle = null;
      note(channel, next.id + ' is held and does not start: ' + check.hold.why + (held.did === 'carried out' ? ' PM trust is Close and merge, so the relay carried it out.' : ' A proposal waits for the person.'));
      return;
    }
    if (check.first) { c.idle = null; note(channel, check.said); return; }
    if (check.said) note(channel, check.said);
    const wasWaiting = /^Waiting for a free desk/.test(c.idle || '');
    c.idle = null;
    let [status, out] = await tickets.startBy(channel, next, BY, ctx);
    let why = null;
    if (out.error === 'full') {
      const step = await finishFirst.atFullFloor(tasks.list(channel), next.id, () => freeADesk(channel), () => tasks.save());
      if (step.idle) { c.idle = step.idle; return; }
      why = step.why;
      if (!why) { [status, out] = await tickets.startBy(channel, next, BY, ctx); why = 'a desk was freed, but another session took it first'; }
    }
    if (out.error === 'wip_limit') { waitWip(out.message); return; }
    if (out.error === 'full') {
      const taken = terminal.workersOf(channel);
      c.idle = 'Waiting for a free desk: ' + taken + ' of ' + terminal.workerDesks() + ' taken, ' + why + '.';
      if (!wasWaiting) note(channel, c.idle + ' ' + next.id + ' starts once one is free.');
      return;
    }
    if (out.task) runsOf(channel)[out.task.id] = runs.start({ task: out.task.id, ticket: next.id, kind: next.kind, at: out.task.createdAt || Date.now() });
    const refusal = plan.startRefusal(status, out);
    if (refusal.act === 'skip') {
      skip.add(next.id);
      const said = next.id + ': ' + out.message;
      if (c.skipped !== said) { c.skipped = said; note(channel, 'Did not start ' + said + ' Autopilot takes the next ticket.'); }
      return;
    }
    if (refusal.act === 'off') {
      note(channel, 'Could not start ' + next.id + ': ' + out.message);
      c.on = false; c.off = plan.offItem(next.id, out, Date.now(), next.repo); save(); terminal.rebriefLead(channel);
      note(channel, 'Autopilot turned itself off. Turn it on again once that is fixed.');
      return;
    }
    note(channel, 'Started ' + next.id + ': ' + next.title);
  } finally { starting = false; }
}

async function reviveOff(channel) {
  const c = chOf(channel), off = c.off, cause = !c.on && off && off.cause;
  if (!cause) return;
  const answer = await startCheck.gate(channel, cause.repo);
  if (!answer.ok || c.on || c.off !== off) return;
  c.on = true; c.off = null; c.idle = null; save(); terminal.rebriefLead(channel);
  note(channel, 'Autopilot turned on again by itself: the start check that stopped it passes now.');
}

const STOP_WAIT = 5000;
function itsOwn(channel, t, task) {
  if (t.reviewOf) return tasks.list(channel).some((x) => mineTask(x) && x.pr === t.reviewOf);
  return !!task && mineTask(task);
}
async function ended(list) {
  for (const until = Date.now() + STOP_WAIT; !list.some((t) => t.exited) && Date.now() < until;) await new Promise((r) => setTimeout(r, 100));
  return list.some((t) => t.exited);
}
async function freeADesk(channel) {
  const ending = terminal.all(channel).filter((t) => !t.exited && t.stopped);
  if (ending.length && await ended(ending)) return null;
  const stopped = floor.freeDesks(channel, 1, Date.now(), BY, (t, task) => itsOwn(channel, t, task));
  for (const s of stopped) note(channel, 'Stopped ' + s.name + ' (' + s.role + (s.task ? ', task ' + s.task : '') + ') to free a desk: ' + s.why + '.');
  if (!stopped.length) return ending.length ? 'a session that was ending did not end within ' + STOP_WAIT / 1000 + ' seconds, and none safe to stop' : 'none safe to stop';
  if (await ended(stopped.map((s) => s.t))) return null;
  return 'Autopilot stopped ' + stopped[0].name + ' to free a desk, but it did not end within ' + STOP_WAIT / 1000 + ' seconds';
}

const STALL_MS = () => config.get('autopilotStallMinutes') * 60 * 1000;
function stuckOn(channel, task, dev) {
  const found = [], now = Date.now();
  const asked = (t) => 'at a question' + (t.message ? ' (' + String(t.message).slice(0, 120) + ')' : '');
  const held = (t, role) => {
    const lv = livenessOf(t, now);
    if (lv.state === 'waiting') return { t, role, since: lv.since || now, why: asked(t) };
    if (lv.state === 'stuck' && lv.cause === 'silent') return { t, role, since: lv.since, why: 'has sent no hook and printed nothing', silent: true };
    return null;
  };
  const devHeld = dev && held(dev, 'Dev');
  if (devHeld) found.push(devHeld);
  for (const r of task.pr ? terminal.all(channel).filter((x) => x.reviewOf === task.pr && !x.exited && !x.stopped) : []) {
    const h = held(r, 'reviewer');
    if (h) found.push(h);
    else if (!r.talked && !(r.spoke && !r.hooked) && !update.restarting()) found.push({ t: r, role: 'reviewer', since: Date.parse(r.startedAt) || Date.now(), why: 'has not started on its brief', brief: true });
  }
  return found.filter((x) => Date.now() - x.since >= STALL_MS()).sort((a, b) => a.since - b.since)[0] || null;
}
function reviewersOf(channel, task) {
  const now = Date.now();
  return task.pr ? terminal.all(channel).filter((t) => t.reviewOf === task.pr).map((t) => ({ id: t.id, sessionId: t.sessionId, posted: !!t.posted, ...livenessOf(t, now) })).filter((r) => r.state !== 'gone') : [];
}
const idleOnly = (reviewers) => reviewers.length > 0 && reviewers.every((r) => plan.reviewerIdle(r, Date.now(), STALL_MS()));
function tellIdleReviewers(channel, task, reviewers) {
  const c = chOf(channel), told = c.reviewTold || (c.reviewTold = {});
  for (const r of reviewers) {
    const key = r.id + ' ' + task.pr;
    if (r.posted) { if (told[key]) { delete told[key]; save(); } continue; }
    if (!plan.idleTell(r, Date.now(), !!told[key])) continue;
    told[key] = Date.now(); save();
    delivery.save(channel, { key: 'autopilot-review-tell ' + key, terminal: r.id, sessionId: r.sessionId, text: plan.IDLE_TELL, expiresAt: Date.now() + STALL_MS() });
    jams.record(channel, { kind: 'no-first-review', ticket: task.ticket || undefined, pr: task.pr, since: new Date(r.since).toISOString(), fix: 'Told its idle reviewer, once, to post the review or say why it cannot.', by: 'the relay', worker: 'autopilot' });
  }
}
function stalled(channel) {
  nudge.watch(channel, chOf(channel), save);
  for (const task of tasks.list(channel).filter((t) => open(channel, t))) {
    const rec = task.pr ? recOf(channel, task.pr) : null;
    const dev = terminal.find(channel, task.owner && task.owner.terminal);
    const on = stuckOn(channel, task, dev);
    if (on) { stuckSince.delete(channel + ' ' + task.id); park(channel, task, rec, on); continue; }
    if (reviveDev(channel, task, dev)) { stuckSince.delete(channel + ' ' + task.id); continue; }
    const devBusy = dev && ['working', 'quiet', 'waiting', 'job'].includes(livenessOf(dev, Date.now()).state);
    const reviewers = reviewersOf(channel, task), idleReviewer = idleOnly(reviewers);
    tellIdleReviewers(channel, task, reviewers);
    const reviewing = reviewers.length > 0 && !idleReviewer;
    const waitsOnCi = rec && (/CI|GitHub says|PRs today/.test(rec.why || '') || plan.waitsForExhibit(rec.why) || (!!task.pr && reviews.selfReviewWaits(channel, task.pr)));
    const waitsOnMain = plan.waitsOnRedMain(rec && rec.why);
    const waitsForDesk = !!task.pr && !idleReviewer && reviews.owes(channel, task.pr);
    const stuck = plan.stalls({ devBusy, reviewing, waitsOnCi, waitsOnMain, waitsForDesk, waitsOnPerson: workflowPush.waits(channel, task.id), bringBack: !!task.bringBack });
    const key = channel + ' ' + task.id;
    if (!stuck) { stuckSince.delete(key); continue; }
    if (!stuckSince.has(key)) { stuckSince.set(key, Date.now()); continue; }
    if (Date.now() - stuckSince.get(key) < STALL_MS()) continue;
    const stop = stopOf(dev), todo = stopReason.act(stop, triesOf(chOf(channel), task));
    if (todo === 'continue' && dev && !dev.exited && livenessOf(dev, Date.now()).state === 'idle' && (dev.turnAt || 0) >= ((chOf(channel).continuedAt || {})[task.id] || 0)) { continueDev(channel, task, dev, stop); stuckSince.set(key, Date.now()); continue; }
    if (todo === 'fresh' && dev && !dev.exited && !dev.stopped) { (chOf(channel).freshFor || (chOf(channel).freshFor = {}))[task.id] = true; save(); terminal.stop(dev); note(channel, (task.ticket || 'Task ' + task.id) + ': its Dev stopped because ' + stopReason.labelOf(stop) + ', so Autopilot ended the session and starts a new one with the brief.'); stuckSince.set(key, Date.now()); continue; }
    const stopNow = stop || (dev && (dev.turnAt || 0) < ((chOf(channel).continuedAt || {})[task.id] || 0) ? (chOf(channel).stoppedBy || {})[task.id] : undefined);
    const onMain = nudge.claimsMain(task, dev);
    if (!onMain && nudge.first(channel, chOf(channel), task, dev, STALL_MS(), save)) { stuckSince.set(key, Date.now()); note(channel, (task.ticket || 'Task ' + task.id) + ': Autopilot nudged its Dev, which stopped without a PR.'); continue; }
    stuckSince.delete(key);
    const idleWhy = idleReviewer ? ' Its reviewer is idle and has posted no review: open its session to see why.' : '';
    const why = onMain ? nudge.noPrWhy(channel, chOf(channel), task, dev, Date.now()).replace(/^./, (x) => x.toUpperCase()) + '.' : (rec || task.pr ? plan.nothingMoved(Math.round(STALL_MS() / 60000), rec && rec.why) : 'Nothing moved it for ' + Math.round(STALL_MS() / 60000) + ' minutes: ' + nudge.noPrWhy(channel, chOf(channel), task, dev, Date.now()) + '.') + idleWhy;
    const c = chOf(channel);
    (c.stuck || (c.stuck = {}))[task.id] = { stall: true, onMain, forReview: !!task.pr && why.includes('(' + plan.WAITS_FOR_REVIEW + ')'), sessionId: dev ? dev.sessionId : null, from: task.state, pr: task.pr || null, at: new Date().toISOString() };
    if (rec && task.pr && !dev && restartStalled(channel, task, rec, 'Its Dev was gone and ' + why.charAt(0).toLowerCase() + why.slice(1))) continue;
    if (rec) handOver(channel, task, rec, rec.devRestarts && rec.devRestarts.length && task.pr && !dev ? devGone.handOverWhy(rec.devRestarts, why) : why, 'stalled', undefined, undefined, stopNow);
    else {
      const last = !task.pr ? lastOf(task, dev) : '';
      const told = withLast(why, last);
      handRun(channel, task, 'stalled', stopNow);
      if (!task.pr) (c.noPr || (c.noPr = {}))[task.id] = { reason: 'stalled', at: new Date().toISOString(), last };
      tasks.setState(channel, task, 'waiting_on_you', BY, 'Autopilot: ' + told, undefined, { code: 'stalled', why: told }); save(); note(channel, (task.ticket || 'Task ' + task.id) + ' waits on you: ' + told);
      if (!task.pr) countEnd(channel, task, last);
    }
  }
}
const LAST_SAID_CUT = 300;
const lastOf = (task, dev) => {
  const file = dev ? seatSteps.fileOf(dev.cwd, dev.sessionId, process.env.CLAUDE_CONFIG_DIR) : task.worktree && task.owner && task.owner.sessionId ? seatSteps.fileOf(task.worktree, task.owner.sessionId, process.env.CLAUDE_CONFIG_DIR) : '';
  return lastSaid(file, LAST_SAID_CUT);
};
const withLast = (why, last) => why + (last ? ' Its Dev\'s last message: "' + last + '"' : '');
function streak(channel, event) {
  const c = chOf(channel), r = noPrHold.stepOf(c.noPrHold, event);
  if (!r.changed) return;
  const was = noPrHold.holdsStarts(c.noPrHold);
  c.noPrHold = r.state; save();
  if (!was && noPrHold.holdsStarts(r.state)) note(channel, noPrHold.idleOf(r.state.hold));
}
const ends = new Set<Promise<void>>();
function countEnd(channel, task, last) {
  const p: Promise<void> = endedNoPr(channel, task, last).catch((e) => console.error('Could not count a task that ended with no PR: ' + e.message)).finally(() => ends.delete(p));
  ends.add(p);
}
async function endedNoPr(channel, task, last, facts?) {
  const done = facts || (task.ticket ? await tasks.workDone(task) : { commits: null });
  streak(channel, { kind: 'ended', task: task.id, ticket: task.ticket || null, at: Date.now(), last, commits: done.commits });
}
function liftHold(channel) {
  const c = chOf(channel), hold = c.noPrHold && c.noPrHold.hold;
  if (!hold) return;
  const item = noPrHold.itemOf(hold);
  if (dismissedItems.has(channel, item.id, dismissedItems.causeOf(item))) streak(channel, { kind: 'answered' });
}
const offItems = (channel) => { const c = store[channel]; return c && !c.on && c.off ? [c.off] : []; };
const noPrHoldItems = (channel) => { const h = store[channel] && store[channel].noPrHold; return h && h.hold ? [noPrHold.itemOf(h.hold)] : []; };
const noPrHanded = (channel, task) => {
  const c = chOf(channel), h = c.noPr && c.noPr[task.id];
  if (!h) return null;
  if (task.pr || task.state !== 'waiting_on_you') { delete c.noPr[task.id]; save(); return null; }
  return h;
};
async function noPrFacts(channel, task) {
  const c = chOf(channel);
  const revivesLeft = ((c.revived || {})[task.id] || 0) < MAX_REVIVES;
  if (revivesLeft) return { revivesLeft, startsOver: false };
  const facts = task.ticket ? await tasks.workDone(task) : { commits: null, dirty: null };
  return { revivesLeft, startsOver: devGone.step({ pr: false, ...facts, restarts: [], fresh: (c.freshStarts || {})[task.ticket] || 0 }).act === 'ready' };
}
function backNoPr(channel, task, why) {
  const c = chOf(channel), h = noPrHanded(channel, task);
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  if (!h || (dev && !dev.exited && livenessOf(dev, Date.now()).state !== 'gone')) return false;
  delete c.noPr[task.id];
  const s = c.stuck && c.stuck[task.id];
  if (s) delete c.stuck[task.id];
  worked.delete(channel + ' ' + task.id); lookedAt.delete(channel + ' ' + task.id);
  stuckLog.clear(channel, 'task ' + task.id);
  tasks.setState(channel, task, (s && BUILDING.includes(s.from) && s.from) || 'building', BY, 'The relay: ' + why);
  save();
  note(channel, (task.ticket || 'Task ' + task.id) + ' is back from Waiting on you: ' + why);
  return true;
}
const stuckSince = new Map();
const MAX_REVIVES = 2;
const REVIVE_EXPIRES_MS = 12 * 60 * 60 * 1000;
const REVIVE_KEY = (task) => 'autopilot-revive ' + task.id;
const REVIVE_TEXT = 'Your session ended before you opened a PR, and Autopilot brought you back. Go on with your task from where you stopped. If the work is already on main, do not open a PR: run ticket.ts not-needed with the commit that did it.';
const worked = new Map();
const lookedAt = new Set();
async function startOver(channel, task, own) {
  if (lookedAt.has(own)) return;
  lookedAt.add(own);
  try {
    const c = chOf(channel), fresh = (c.freshStarts || (c.freshStarts = {}))[task.ticket] || 0;
    const facts = task.ticket ? await tasks.workDone(task) : { commits: null, dirty: null };
    if (devGone.step({ pr: false, ...facts, restarts: [], fresh }).act !== 'ready') { worked.set(own, 'work'); return; }
    const last = lastOf(task, null);
    worked.set(own, 'ready');
    const [status, out]: any = await tasks.discard(channel, task);
    if (status >= 400) { worked.set(own, 'work'); note(channel, (task.ticket || 'Task ' + task.id) + ': could not start over: ' + out.message); return; }
    c.freshStarts[task.ticket] = fresh + 1; worked.delete(own);
    streak(channel, { kind: 'ended', task: task.id, ticket: task.ticket, at: Date.now(), last, commits: 0 });
    jams.record(channel, { kind: 'dev-idle', ticket: task.ticket, fix: 'Its Dev ended with no commit and no PR, so the ticket went back to Ready, first of its priority, and the task ended.', by: 'the relay', worker: 'autopilot' });
    note(channel, task.ticket + ': its Dev ended with no work, so Autopilot put the ticket back in Ready to start again.');
  } catch (e) { worked.set(own, 'work'); } finally { lookedAt.delete(own); }
}
function reviveDev(channel, task, dev) {
  const c = chOf(channel), revived = c.revived || (c.revived = {});
  if (task.pr) { if (revived[task.id]) { delete revived[task.id]; save(); } return false; }
  if (dev || task.bringBack || task.devStopped || task.spendHold || !BUILDING.includes(task.state)) return false;
  const name = task.ticket || 'Task ' + task.id;
  const own = channel + ' ' + task.id;
  if (!worked.has(own)) { startOver(channel, task, own); return true; }
  if (worked.get(own) === 'ready') return true;
  const give = (said) => {
    const last = lastOf(task, null), why = withLast(said, last);
    countEnd(channel, task, last);
    delete revived[task.id];
    handRun(channel, task, 'dev-gone');
    tasks.setState(channel, task, 'waiting_on_you', BY, 'Autopilot: ' + why, undefined, { code: 'dev-gone', why }); save();
    stuckLog.raise(channel, { kind: 'handed-over', id: 'task ' + task.id, text: name + ' waits on you: ' + why });
    note(channel, name + ' waits on you: ' + why);
    return true;
  };
  if ((revived[task.id] || 0) >= MAX_REVIVES) return give('Its Dev ended ' + MAX_REVIVES + ' times with no PR after Autopilot brought it back, so its slot is free. Press Bring back on its task, or move its card.');
  const [status, out] = resumeDev(channel, task, BY);
  if (status < 400) {
    revived[task.id] = (revived[task.id] || 0) + 1; save();
    const w = task.owner && terminal.find(channel, task.owner.terminal);
    if (w) delivery.save(channel, { key: REVIVE_KEY(task), terminal: w.id, sessionId: w.sessionId, text: REVIVE_TEXT, beforeTurn: true, untilTurn: true, expiresAt: Date.now() + REVIVE_EXPIRES_MS });
    note(channel, name + ': its Dev ended with no PR, so Autopilot brought it back.');
    return true;
  }
  if (WAITS_FOR_ROOM.includes(out.error)) return false;
  return give('Its Dev ended with no PR, and Autopilot could not bring it back: ' + out.message + ' Press Bring back on its task, or move its card.');
}
function park(channel, task, rec, on) {
  const name = chat.nameOf(on.t), mins = Math.round((Date.now() - on.since) / 60000);
  const why = 'Its ' + on.role + ' ' + name + ' ' + on.why + ' for ' + mins + ' minutes. The session is still open at its desk' +
    (on.brief ? ': look at it there.' : on.silent ? ': look at it there, and the task goes back to ' + (task.state === 'building' ? 'Building' : 'where it was') + ' once it moves again.' : ': answer it there, and the task goes back to ' + (task.state === 'building' ? 'Building' : 'where it was') + ' once it moves again.' +
      ' A relay restart keeps it at its question, but if the relay is stopped first, its question is gone: tell it to go on, or move the card.');
  const c = chOf(channel);
  (c.stuck || (c.stuck = {}))[task.id] = { sessionId: on.t.sessionId, from: task.state, brief: !!on.brief, at: new Date().toISOString() };
  const reason = on.brief ? 'reviewer-not-started' : on.silent ? 'silent' : 'question';
  const stop = on.silent ? stopOf(on.t) : undefined;
  if (rec) handOver(channel, task, rec, why, reason, undefined, undefined, stop);
  else { handRun(channel, task, reason, stop); tasks.setState(channel, task, 'waiting_on_you', BY, 'Autopilot: ' + why, undefined, { code: reason, why }); save(); note(channel, (task.ticket || 'Task ' + task.id) + ' waits on you: ' + why); }
}
function backFromSilent(channel, task, why) {
  const c = chOf(channel), s = c.stuck && c.stuck[task.id];
  if (task.state !== 'waiting_on_you') return false;
  if (s) delete c.stuck[task.id];
  const rec = task.pr && c.prs[task.pr];
  if (rec) dropHandOver(rec);
  save();
  tasks.setState(channel, task, (s && s.from) || 'in_review', BY, 'Autopilot: ' + why);
  note(channel, (task.ticket || 'Task ' + task.id) + ' is back from Waiting on you: ' + why);
  return true;
}
function movedAgain(channel) {
  const c = chOf(channel);
  for (const [id, s] of Object.entries(c.stuck || {})) {
    const task = tasks.list(channel).find((x) => x.id === id);
    const theirs = task && (task.history || []).some((h) => h.type === 'moved' && h.by === 'you' && h.at > s.at);
    if (!task || task.state !== 'waiting_on_you' || theirs) { delete c.stuck[id]; save(); continue; }
    const why = s.stall ? movedSinceStall(channel, task, s) : stuckMoved(channel, s);
    if (!why) continue;
    delete c.stuck[id];
    const rec = task.pr && c.prs[task.pr];
    if (rec) dropHandOver(rec);
    save();
    tasks.setState(channel, task, s.from, BY, 'Autopilot: ' + why + ', so the task is back.');
    note(channel, (task.ticket || 'Task ' + task.id) + ' is back from Waiting on you: ' + why + '.');
  }
}
const hookedSince = (t, at) => !!t && !t.exited && t.state !== 'waiting' && (t.movedAt || 0) > Date.parse(at);
function stuckMoved(channel, s) {
  const t = terminal.all(channel).find((x) => x.sessionId === s.sessionId && !x.exited);
  return hookedSince(t, s.at) ? chat.nameOf(t) + ' moved again' : null;
}
function movedSinceStall(channel, task, s) {
  if (task.pr && !s.pr) return 'its Dev opened PR ' + number(task.pr);
  if (s.forReview && task.pr && !idleOnly(reviewersOf(channel, task)) && reviews.owes(channel, task.pr)) return 'a review of PR ' + number(task.pr) + ' started';
  if (tasks.linking(channel, task)) return null;
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  if (!s.onMain && hookedSince(dev, s.at)) return 'its Dev ' + chat.nameOf(dev) + ' moved again';
  const rec = task.pr && chOf(channel).prs[task.pr];
  const v = rec && rec.verdicts.find((x) => Date.parse(x.at) > Date.parse(s.at) && postOf(channel, x));
  return v ? 'a review of PR ' + number(task.pr) + ' was posted with the verdict ' + v.kind : null;
}

function view(channel) {
  const c = chOf(channel);
  const prs = tasks.list(channel).filter((t) => mineTask(t) && t.pr && c.prs[t.pr]).map((t) => {
    const r = c.prs[t.pr];
    return { pr: t.pr, ticket: t.ticket, task: t.id, state: t.state, rounds: roundsOf(r), verdict: (latest(r) || {}).kind || null, act: r.act || null, why: handedText(channel, r) || r.why || null, ready: (r.handedOver && r.ready && isOn(channel) && r.ready) || null };
  });
  const all = Object.values(c.runs || {}).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
  const record = { today: runs.dayOf(all, today()), keptDays: runs.KEEP_DAYS, recent: all.slice(-10).map(runs.viewOf) };
  return { ok: true, on: !!c.on, only: c.only, atOnce: AT_ONCE(), maxRounds: MAX_ROUNDS(), maxMerges: MAX_MERGES_A_DAY(), approveTriage: !!config.get('autopilotApproveTriage'), mergedToday: c.day === today() ? c.merged : 0, idle: (pause.isPaused() ? pause.idleLine() : c.idle) || null, paused: update.restarting(), pause: pause.view(), prs, notes: c.notes.slice(-10), runs: record };
}
async function handle(req, res, channel, rest, rctx) {
  if (!/^\/(autopilot(\/|$)|merge$)/.test(rest)) return false;
  const deny = localOnly(req, rctx.port);
  if (deny) { rctx.problem(res, 403, 'local_only', deny); return true; }
  if (!terminal.ENABLED) { rctx.problem(res, 404, 'terminal_off', 'Autopilot needs the terminal. Start the relay with bun run office.'); return true; }
  if (rest === '/merge' && req.method === 'POST') {
    const [status, out] = await mergeFor(channel, rctx.agent, await rctx.readJson(req));
    rctx.send(res, status, out); return true;
  }
  if (rest === '/autopilot/verdict' && req.method === 'POST') {
    if (!rctx.agent) { rctx.problem(res, 403, 'reviewers_only', 'A verdict comes from a reviewer session.'); return true; }
    const body = await rctx.readJson(req);
    const [status, out] = await giveVerdict(channel, rctx.agent, String(body.kind || ''));
    rctx.send(res, status, out); return true;
  }
  if (rest === '/autopilot/gate' && req.method === 'POST') {
    const [status, out] = decideGate(channel, rctx.agent, await rctx.readJson(req));
    rctx.send(res, status, out); return true;
  }
  if (rest === '/autopilot/fix' && req.method === 'POST') {
    const agent = rctx.agent;
    if (agent && !agent.lead) { rctx.problem(res, 401, 'unauthorized', 'Only the person, and the Lead under its merge rung, decide that a finding must be fixed.'); return true; }
    if (agent && !agent.merge) { rctx.problem(res, 403, 'forbidden', 'The person has not let the Lead merge. Fix it lifts a push hold, so the Lead may use it only while Let the Lead merge is on. Tell the person instead.'); return true; }
    const body = await rctx.readJson(req), task = findTask(channel, String(body.task || '').trim());
    if (!task) { rctx.problem(res, 404, 'not_a_task', 'No task has that id, ticket or PR.'); return true; }
    const [status, out] = decideFix(channel, task, agent ? 'Lead' : 'you');
    rctx.send(res, status, out); return true;
  }
  if (rest !== '/autopilot' || !['GET', 'POST'].includes(req.method)) { rctx.problem(res, 404, 'not_found', 'Unknown Autopilot route.'); return true; }
  if (rctx.agent) { rctx.problem(res, 401, 'unauthorized', 'Only the person turns Autopilot on or off.'); return true; }
  if (req.method === 'POST') {
    const body = await rctx.readJson(req), c = chOf(channel);
    if (body.on !== undefined && typeof body.on !== 'boolean') { rctx.problem(res, 400, 'bad_param', '"on" is true or false.'); return true; }
    if (body.only !== undefined) {
      const only = Array.isArray(body.only) ? body.only : String(body.only || '').split(/[\s,]+/);
      const { items, unknown } = plan.onlyItems(only, await tickets.listAll(channel));
      if (unknown.length) { rctx.problem(res, 400, 'bad_value', 'The ticket store has no ticket ' + unknown.map((x) => oneLine(x)).join(', ') + '. "only" lists ticket ids the store knows and lowercase labels like flaky.'); return true; }
      c.only = items.length ? items : null;
    }
    if (body.on !== undefined && body.on !== c.on) {
      c.on = body.on;
      c.idle = null;
      c.off = null;
      terminal.rebriefLead(channel);
      note(channel, 'Turned ' + (c.on ? 'on' : 'off') + ' by the person' + (c.on && c.only ? ', for ' + c.only.join(', ') + ' only' : '') + '.');
    }
    if (!c.on) c.only = null;
    save();
    if (c.on) setImmediate(tick);
  }
  rctx.send(res, 200, view(channel));
  return true;
}

const HELD_URL = /https:\/\/github\.com\/\S+#issuecomment-\d+$/;
function decideFix(channel, task, by) {
  const rec = task && task.pr && store[channel] && store[channel].prs[task.pr];
  const v = rec && postedOf(rec).slice(-1)[0];
  if (!task || !task.pr || task.state === 'done') return [409, { ok: false, error: 'no_pr', message: 'Only a task with an open PR has a push hold to lift.' }];
  if (!v || v.kind !== 'merge' || !v.commit) return [409, { ok: false, error: 'no_merge_verdict', message: 'The latest posted verdict on PR ' + number(task.pr) + ' does not say merge, so there is no push hold to lift.' }];
  const keep = handedReasonOf(rec) === 'protected-file';
  const who = by === 'you' ? 'You' : by === RELAY ? 'The relay' : 'The Lead', held = handedReasonOf(rec) === 'dev-says-bug' ? (String(rec.handedOver || '').match(HELD_URL) || [])[0] : null;
  rec.verdicts.push({ kind: 'fix', commit: v.commit, by, sessionId: null, at: new Date().toISOString(), posted: 'decided by ' + by });
  if (!keep) dropHandOver(rec);
  rec.roundsFrom = postedOf(rec).length; rec.act = 'wait'; rec.why = null;
  reviews.giveReview(channel, task.pr);
  const none = reviews.noReview(channel, task.pr), after = none ? ' No follow-up review will start, since ' + none + '. Start one with Get a review.' : ' A follow-up review checks the fix.';
  if (chOf(channel).stuck) delete chOf(channel).stuck[task.id];
  save();
  holdPushes(channel, task);
  const why = who + ' decided a finding on PR ' + number(task.pr) + ' must be fixed, so the review of ' + v.commit.slice(0, 7) + ' counts as fix.';
  if (keep || task.state === 'changes_requested') tasks.record(task, { type: 'note', note: why }); else tasks.setState(channel, task, 'changes_requested', by, why);
  tasks.save();
  delivery.save(channel, { key: 'autopilot-fix ' + task.pr, terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    text: (by === 'you' ? 'The person' : by === RELAY ? 'The relay' : 'The Lead') + ' decided that a finding on your PR ' + task.pr + ' must be fixed in this PR' + (held ? ', as you said in ' + oneLine(held, 200) : '') + '. Fix it, run the tests, and push. The push hold is lifted.' + after });
  note(channel, (task.ticket || 'Task ' + task.id) + ': ' + why + ' The push hold is lifted.');
  return [200, { ok: true, pr: task.pr, task: task.id, commit: v.commit, message: why + ' The push hold is lifted, and its Dev is told to fix it.' + after }];
}
const findTask = (channel, what) => tasks.list(channel).find((x) => what && (x.id === what || x.ticket === what || x.pr === what)) || null;

function holdPushes(channel, only?) {
  for (const task of tasks.list(channel)) {
    if (!task.pr || !task.worktree || (only && task !== only)) continue;
    try { pushHold.sync(task, verdictOf(channel, task.pr), pipeline.of(task.pr)); } catch (e) { if (ctx) ctx.log('Could not mark the push hold of ' + task.worktree + ': ' + e.message); }
    try { tellRedCi(channel, task); } catch (e) { if (ctx) ctx.log('Could not tell the Dev of ' + task.worktree + ' that CI is red: ' + e.message); }
  }
}
function tellRedCi(channel, task) {
  const lift = pushHold.untoldLift(task);
  if (!lift) return;
  delivery.save(channel, { key: 'red-ci-lift ' + task.pr, terminal: task.owner && task.owner.terminal, sessionId: task.owner && task.owner.sessionId, expiresAt: Date.now() + 12 * 60 * 60 * 1000, text: pushHold.RED_CI_TEXT + ' PR: ' + task.pr });
  if (!jams.record(channel, { kind: 'push-hold-red-ci', ticket: task.ticket || undefined, pr: task.pr, since: lift.at, fix: 'CI went red after a merge verdict, so the push hold was lifted for the fix.', by: 'the relay', worker: 'autopilot' })) return;
  pushHold.markLiftTold(task);
}
function logRefusals() {
  for (const channel of tasks.channels()) {
    for (const task of tasks.list(channel)) {
      if (!task.pr || !task.worktree || task.state === 'done') continue;
      try { liftNamed(channel, task); } catch (e) { if (ctx) ctx.log('Could not lift the push hold of ' + task.worktree + ': ' + e.message); }
      let got;
      try { got = pushHold.refusalsOf(task); } catch (e) { continue; }
      if (got.list.length <= got.seen) continue;
      const logged = got.list.slice(got.seen).filter((x) => !x.allowed).every((r) => jams.record(channel, { kind: 'push-refused', ticket: task.ticket || undefined, pr: task.pr, since: r.at, fix: oneLine('Push refused: ' + r.why, 200), by: 'the relay', worker: 'autopilot' }));
      if (!logged) continue;
      try {
        const again = pushHold.repeated(got.list);
        if (again && got.list.slice(got.seen).some((x) => !x.allowed)) failuresModule.pushRefused(channel, task.pr, oneLine('Refused twice: ' + again.why + ' Tip ' + String(again.tip).slice(0, 7) + '.', 300));
      } catch (e) { if (ctx) ctx.log('Could not open the push channel of ' + task.worktree + ': ' + e.message); }
      try { pushHold.markSeen(task, got.list.length); } catch (e) { if (ctx) ctx.log('Could not note the refused pushes of ' + task.worktree + ': ' + e.message); }
    }
  }
}
hooks.taskEvents.on('state', (channel, task) => holdPushes(channel, task));
hooks.taskEvents.on('pr', (channel, task) => holdPushes(channel, task));
pipeline.onClosed((pr) => { for (const channel of tasks.channels()) for (const task of tasks.list(channel)) if (task.pr === pr) holdPushes(channel, task); });

function begin(relayCtx) {
  ctx = relayCtx;
  mainRed.useMergeWait(mergeWaitOf);
  for (const channel of tasks.channels()) holdPushes(channel);
  config.every('autopilotTickSeconds', tick);
}

function deskOf(channel, task) {
  const r = task && task.pr && store[channel] && store[channel].prs[task.pr];
  const v = r ? latest(r) : null;
  const handed = r && r.handedOver && !handedBack(task, r) ? handedText(channel, r) : null;
  const since = handed && handedReasonOf(r) === 'stalled' && r.verdicts.filter((x) => Date.parse(x.at) > Date.parse(r.handedOverAt) && postOf(channel, x)).pop();
  const reviewedSince = since ? { kind: since.kind, commit: since.commit, url: postOf(channel, since) } : null;
  return { on: isOn(channel), mine: !!task && mineTask(task), act: (r && r.act) || null, why: handed || (r && r.why) || null, verdict: v && v.posted ? v.kind : null, verdictAt: v && v.posted ? v.commit || null : null, handedOver: handed, devSaysBug: !!handed && handedReasonOf(r) === 'dev-says-bug', outOfReviews: !!handed && handedReasonOf(r) === 'rounds', reviewedSince, pushRefused: refusedOf(task, v) };
}

function refusedOf(task, v) {
  if (!task || !task.pr || !v || !v.posted || v.kind !== 'merge') return null;
  let got;
  try { got = pushHold.refusalsOf(task); } catch (e) { return null; }
  const last = got.list[got.list.length - 1];
  if (!last || last.allowed) return null;
  const since = last.tip ? pushHold.statOf(task, v.commit, last.tip) : null;
  return { at: last.at, why: last.why, commits: since ? since.commits : [], stat: since ? since.stat : '' };
}

function handedReasonFor(channel, task) {
  const rec = task.pr && chOf(channel).prs[task.pr];
  if (!rec || !rec.handedOver || handedBack(task, rec)) return null;
  return handedReasonOf(rec) || 'unknown';
}

function waitReasonOf(channel, task) {
  const rec = task.pr && chOf(channel).prs[task.pr];
  return plan.waitFrom(rec, rec && rec.handedOver ? handedReasonFor(channel, task) : null, runOf(channel, task));
}

const LEAD_KEEPS = 'stop a session the Floor calls safe to stop, move a task to Done once its PR has merged, and ask the relay to review a task\'s PR';
function leadRefusal(channel, to, merged, command?) {
  if (command) return config.get('leadUnstick') ? null : [403, { ok: false, error: 'forbidden', message: failuresModule.NOT_ON + ' Until then ' + command + ' is the person\'s.' }];
  if (!isOn(channel) || (to === 'done' && merged)) return null;
  return [403, { ok: false, error: 'autopilot', message: 'Autopilot is on, so only the relay starts and merges work. The Lead keeps three rights: ' + LEAD_KEEPS + '. ' +
    (to === 'done' ? 'The relay has not seen this PR merge, so it stays where it is.' : 'Leave this to Autopilot, or tell the person.') }];
}

function mergeWaitOf(channel, task) {
  if (!task || !task.pr || task.state !== 'waiting_on_you' || tasks.prMerged(channel, task)) return null;
  if (handedReasonFor(channel, task) !== 'protected-file') return null;
  const v = verdictOf(channel, task.pr);
  return v && v.posted && v.kind === 'merge' ? task.pr : null;
}

function verdictOf(channel, pr) {
  const r = store[channel] && store[channel].prs[pr], v = r && latest(r);
  return v ? { kind: v.kind, commit: v.commit, posted: postOf(channel, v), open: v.gateOpen || null } : null;
}
const verdictsOf = (channel, pr) => { const r = store[channel] && store[channel].prs[pr]; return r ? postedOf(r).map((v) => ({ kind: v.kind, commit: v.commit, at: v.at })) : []; };
const movesIt = (channel, task) => isOn(channel) && mineTask(task);
function endedRuns(channel) {
  const end = (r) => (r.mergedAt ? { at: r.mergedAt, outcome: 'merged' } : r.handed && r.handed.reason !== 'merged-by-person' ? { at: r.handed.at, outcome: 'handed' } : r.blocked ? { at: r.blocked.at, outcome: 'handed' } : null);
  return Object.values(runsOf(channel)).map((r) => ({ r, e: end(r) })).filter((x) => x.e)
    .map(({ r, e }) => ({ task: r.task, ticket: r.ticket, at: Date.parse(e.at), outcome: e.outcome })).sort((a, b) => a.at - b.at);
}

const runsKept = (channel) => (store[channel] && store[channel].runs) || {};

function turnOff(channel, by) {
  const c = chOf(channel);
  if (!c.on) return false;
  c.on = false; c.only = null; c.idle = null;
  terminal.rebriefLead(channel);
  note(channel, 'Turned off by ' + by + '.');
  return true;
}

async function wouldStart(channel) {
  const c = store[channel];
  if (pause.isPaused() || update.restarting() || update.waiting() || tasks.busy()) return null;
  if (c && c.day === today() && c.merged >= MAX_MERGES_A_DAY()) return null;
  if (tickets.heldWhy(channel) || loadOf(channel) >= tasks.wipLimit()) return null;
  const all = await tickets.listAll(channel);
  const hasTask = (t) => !!tasks.ofTicket(channel, t);
  let next = plan.nextTicket(all, hasTask, null, null);
  if (!next) return null;
  const main = await mainCi.check(channel, next.repo, next.base || await tasks.git(next.repo, ['symbolic-ref', '--short', 'HEAD']).catch(() => 'main'));
  if (main && main.state === 'red') {
    const rec = await mainRed.look(channel, main);
    next = (rec && plan.fixTicket(all, hasTask, null, (t) => mainRedPlan.fixes(t, rec))) || next;
  }
  return next ? { id: next.id, kind: next.kind || null } : null;
}
async function wouldMerge(channel) {
  const merge = [], closed = [], c = store[channel];
  if (pause.isPaused() || update.restarting()) return { merge, closed };
  const full = !!c && c.day === today() && c.merged >= MAX_MERGES_A_DAY();
  for (const task of tasks.list(channel).filter((t) => t.pr && !mineTask(t) && t.state !== 'done')) {
    let pr = null, files = null;
    try {
      pr = await ghDoor.pr(task.pr, task.repo);
      if (pr.state === 'OPEN') files = await ghDoor.files(task.pr, pr.headRefOid, task.repo);
    } catch (e) { continue; }
    if (pr.state === 'CLOSED') { closed.push({ pr: task.pr, kind: task.kind || null }); continue; }
    const rec = c && c.prs[task.pr];
    if (pr.state !== 'OPEN' || full || !rec) continue;
    const v = latest(rec), dev = terminal.find(channel, task.owner && task.owner.terminal);
    const seen = v && mainMerge.coveredVerdict(v, reviews.coveredHead(channel, task.pr, v.commit));
    const d = plan.forPr(pr, files, seen, roundsOf(rec), MAX_ROUNDS(), !dev || dev.exited, undefined, reviews.noReview(channel, task.pr), plan.baseOf(task), ownRepo(task));
    if (d.act === 'merge') merge.push({ pr: task.pr, kind: task.kind || null });
  }
  return { merge, closed };
}

const bringBackLate = (task) => (task.bringBack && Date.now() - task.bringBack.at >= STALL_MS() ? task.bringBack.why : null);
const startingExport = () => starting;
const setupMergeItems = (channel) => (chOf(channel).setupMerges || []).map((m) => ({ id: m.id, pr: m.pr, ticket: m.ticket, head: m.head, files: m.files }));
export { mergeWaitOf, tellDirty, setupMergeItems, markSlotReady, lastChecks, slotReady, slotHoldFor, takeSlot, view, noPrHoldItems, offItems, reviewStuckItems, noPrHanded, noPrFacts, backNoPr, decideFor, restartHanded, restartsLeft, backFromSilent, look, reviveDev, decideFix, mergedYet, bringBackHanded, bringBackLate, HAND_BACK, handedReasonFor, waitReasonOf, tellRedCi, turnOff, runsKept, verdictsOf, startingExport as starting, handle, begin, isOn, anyOn, deskOf, leadRefusal, LEAD_KEEPS, verdictOf, movesIt, endedRuns, wouldStart, wouldMerge };
