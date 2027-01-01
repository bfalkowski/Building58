// skippedWhy names each Ready, approved, unblocked ticket with no repo, which nextTicket skips, so Autopilot's idle reason never says nothing is there while one waits.
// What a start the room answered means (startRefusal, offItem). Only a refusal about the ticket alone is skipped: it waits for another ticket (blocked: the PM set a blocker between the pick and the start), it is no longer Ready or has a task (not_ready, started), is a container, or has no repo, a gone base or an unsafe id. Autopilot takes the next ticket and stays on. Anything else is a refusal from the room (git, the session could not be made): going on would fail again and again, so Autopilot turns off, with one Needs you item (offItem, high, pushed at once) and the person fixes the cause. Each cause that turns Autopilot off: that refusal, the only one the room does by itself and the only one that makes the Needs you item and the push; the person, and the trust brake of the manager (relay/trust-brake.ts), are acts of a person or a session that knows, and make neither. Nothing else does. This keeps rung 1 of article 5 untouched: no setting is raised, and only the person turns Autopilot on again.
// Every 5 minutes Autopilot looks again at each task in waiting_on_you (handBackWhenClear in relay/autopilot.ts) and handedStillHolds says if its reason still holds (2116). red CI clears when a newer head is green or in CI, or when the same head is green now after a rerun (a same head that is running or without checks stays), or when the head is red and its Dev is not running, which the next look turns into bring-back for the failed check (2361): a red head with the Dev running stays, and so does one whose Dev the person stopped after the hand-over (a stopped entry in the task's history newer than the hand-over); stalled clears on a push, a review, or when the stall waited on a red main and main is green; work-left-out clears when the checkout has no change to a tracked file (an untracked scratch file is no work) and holds nothing unpushed; update-stuck and update-failed clear when GitHub no longer says the PR is behind main; update-workflow clears when a person pushed and it is no longer behind. Each task goes back to where it was with a note that says what changed. BACK_REASONS and ALSO_CHECKED have a check, PERSON_REASONS need the person, UNCHECKED_REASONS is empty now. no-ci clears when the PR's head has any check (2188). review-unlisted clears when a review is posted after the hand-over; exhibit clears when Exhibit stores meets_policy for the PR's current head (2131 part 3).
// A wait for a PR whose Dev is not running, with review news the Dev was never told, becomes a bring-back for the news (newsBack): a Dev stopped to free a desk
// is not a decision for the person, so the task waits for a desk and the Dev is told the news on resume. A hand-over (round limit, protected file) is never changed.
// conflictWords words the conflict handover, its note and its jam: expired asks (no turn began) differ from asks that a turn ended on.
// Autopilot does not start a low-priority Ready ticket approved over 14 days ago (approvedAt, else createdAt); heldBack says "approval is old" and a fresh approval clears it. While Autopilot is on and the setting Approve Triage tickets by itself is on, renewal() lets Autopilot give that fresh approval (approvedVia auto) once the PM check has answered start for it. Normal and high are not affected.
// A reviewer idle past IDLE_TELL_MS with no review posted is told once (idleTell) to post it or say why it cannot; a relay jam, no-first-review, logs the tell.
// A reviewed PR whose newest commit has a red pipeline and a Dev that runs waits with a line that names the red pipeline, not a wait for a follow-up review (redWait).
// What Autopilot does next (relay/autopilot.ts). Plain functions with no side effects, so the tests
// can load them without starting a relay.
// A review counts only if its comment has a verdict line and words on what was checked. The verdict is
// read from the last line that starts with Verdict (up to three spaces and * _ # - may come first; a line
// that starts with > or sits in a fenced block is not one), else from the last match in the comment, so a
// finding that quotes "verdict fix" earlier does not change it. It must be the one the reviewer kept. When
// a review does not count, the log line and the channel note say which part failed: no verdict line, a
// verdict that differs from the one kept, or too few words.
// Criteria (ticket 2162): when the PR's ticket has acceptance criteria, a merge verdict counts only if the review's "Criteria:" list answers each one
// (the reviewer reads the ask in office/reviews.js, and this function is the relay's check). A line is "N. met: <test, line or run>", "N. not met: <what is missing>",
// "N. not proven: <why a review cannot show it>" or "N. later part: <ticket>". A merge verdict does not count when a criterion has no line, a line has no words after
// its colon, a later part names no ticket, or a criterion is not met (not met is a blocking finding, so the verdict is fix). Not proven does not stop a merge. A fix verdict
// needs no list. A follow-up review (ctx.earlier, the lists of the earlier reviews that counted, newest first) lists only what was not met or what the new commits touch,
// and each criterion it leaves out takes its line from the last earlier list that has one; so one the last list marked not met, and this one leaves out, still stops the merge.
// A PR with no ticket, or a ticket with no criteria (ctx missing or count 0), is checked as before. The fault names the criterion, and takes the path of an empty review.
//   Heading (ticket 2222): the list opens on any line that starts with Criteria (heading marks, bold marks, words and a colon after it are fine). A merge verdict whose ticket has criteria and whose review has no such line gets one tell to the reviewer, CRITERIA_TELL, sent by autopilot.ts (tellCriteria). tellCriteria also keeps the reviewer's session open (terminal.keepReviewer), so it can take the tell and post a corrected comment; a second unreadable post is not told again and ends as an empty review does.
// A reviewed, green PR that is BEHIND gets act update: Autopilot merges main into it, never a rebase. GitHub reports BEHIND only when the branch
// requires up-to-date branches (with the rule off a PR behind main is CLEAN), so BEHIND is the sign and nothing reads the branch protection. The update's merge commit takes the verdict of the old head (relay/main-merge.ts), so the PR waits only for CI on the new head.
// While one PR updates with main (updateTurnOf), no other PR in the channel is updated or merged, so main holds still for it and its CI run is not wasted.
// A task at changes_requested whose PR now has a posted merge verdict at its head, green CI and a PR GitHub can merge or update (step act merge or update, so no protected file) moves to in_review at once (movesToReview),
// so nothing waits for the relay mechanic's waits-on-state row. A fix verdict leaves it at changes_requested.
// A PR that changes CLAUDE.md, the constitution or the lint rules (PROTECTED) goes to the person to merge. So does one in
// the relay's own repo (own) that changes the room's setup (relay/setup-files.ts), unless SETUP_GATE=off.
// Autopilot does not merge a PR whose description (pr.body, when gh gave it) is shorter than MIN_BODY characters: it waits with cond body-empty,
// and the stall check hands the task over with that reason if the Dev does not fix it. A person's merge is not held.
// At level 6 an Exhibit verdict of inconclusive (a run that could not tell) is a wait for the next nightly run, not a hand-over: inconclusiveNights counts the distinct run times the stored exhibit carries (ranAt), or the days it was seen when the file has none, for the same head (rec.exhibitNights), and at INCONCLUSIVE_NIGHTS (2) the PR goes to the person. A count that is not known (a revert PR) goes to the person too.
// A PR with a merge verdict that waits only on a red main (waitsOnRedMain, the mergeGate line) is not stalled: it merges by itself when main is green, so the stall check leaves it. A PR that waits on anything else still is.
// A ticket the relay filed for a red main (its body starts "Filed by the red-main rule.") is never held back (heldBack), and canStart(t, all) tells whether a ticket can start at all (ticket 2060).
// waitsOnMerge({ state, merged, reason, verdict }): whether a task's PR waits only on the person's merge: the task waits on you, its PR is not merged, it was handed over for a protected file, and its newest posted verdict is merge (ticket 2480).
// A fix ticket of a red main starts whatever the only filter says (fixTicket): the relay filed it, so it is allowed. Another ticket still obeys only.
// At level 6 a PR that waits only for the nightly Exhibit verdict (waitsForExhibit) is not stalled: the Dev is idle and
// no reviewer runs by design, so the stall check leaves it, and the verdict, when it comes, lets the merge go on.
// A head whose newest runs GitHub only cancelled (pipeline.cancelledOf) is pending in ciOf, not red: Autopilot does not bring its Dev back for it and waits for the rerun (relay/ci-cancelled.ts), which hands it to the person as "CI did not run" if it fails again.

import { stateOf, failedOf, cancelledOf } from './pipeline.ts';
import { UNPUSHED } from './merge-hold.ts';
import * as githubRepoModule from './github-repo.ts';
import * as setupFiles from './setup-files.ts';
import * as securityReview from './security-review.ts';
const PROTECTED = ['CLAUDE.md', 'docs/constitution.md', 'eslint.config.js', 'eslint-local.js'];
const WORDING_TICKET = 'CLAUDE.md and constitution updates';
import fs from 'fs';
import path from 'path';
import { heldBy } from './held-words.ts';
import { oneLine } from './clean.ts';
import { boardOrder } from './ticket-order.ts';
import { unsettled } from './blockers.ts';
import { containerWhy } from './ticket-hold.ts';

function ciOf(rollup) {
  const state = stateOf(rollup);
  if (state === 'red' && cancelledOf(rollup).length > 0) return 'pending';
  return state === 'none' ? 'pending' : state;
}

function lookOrder(list, tickets, owedAt) {
  const place = new Map(boardOrder(tickets || []).map((t, i) => [t.id, i]));
  const at = (t) => (place.has(t.ticket) ? place.get(t.ticket) : Infinity);
  const before = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  return [...list].sort((a, b) => before(owedAt(a), owedAt(b)) || before(at(a), at(b)));
}

const baseOf = (task) => (task && task.base) || 'main';
type Step = { act: string; why?: string; for?: string; reason?: string; [more: string]: any };
function forPr(pr, files, verdict, rounds, maxRounds, devGone?, exhibit?, noReview?, base?, own?, setup?): Step {
  if (!pr) return { act: 'wait', why: 'GitHub has not answered about the PR yet.' };
  if (pr.state === 'MERGED') return { act: 'done', why: 'The PR merged.' };
  if (pr.state === 'CLOSED') return { act: 'person', reason: 'pr-closed', cond: 'pr-closed', why: 'The PR was closed without merging.' };
  if (!files) return { act: 'wait', why: 'Waiting for the list of files the PR changes.' };
  const locked = lockedOf(files, own, setup);
  if (locked.length) return { act: 'person', reason: 'protected-file', cond: 'protected-file', why: onlyAPerson(locked) };
  const step = forReviewed(pr, verdict, rounds, maxRounds, devGone, exhibit, noReview, base);
  return step.act === 'merge' && emptyBody(pr) ? { act: 'wait', cond: 'body-empty', why: EMPTY_BODY_WHY } : step;
}
const MIN_BODY = 100;
const movesToReview = (task, step) => !!task && task.state === 'changes_requested' && !!step && (step.act === 'merge' || step.act === 'update');
const EMPTY_BODY_WHY = 'The PR\'s description is empty, so Autopilot does not merge it.';
const emptyBody = (pr) => typeof pr.body === 'string' && pr.body.trim().length < MIN_BODY;
const emptyBodyTell = (rec, pr) => {
  if (!emptyBody(pr)) return false;
  if (rec.emptyBodyTold) return false;
  rec.emptyBodyTold = true;
  return true;
};
const bodyBack = (rec, pr) => !!rec.emptyBodyTold && typeof pr.body === 'string' && !emptyBody(pr);
const nothingMoved = (minutes, why) => 'Nothing moved it for ' + minutes + ' minutes' + (why ? ' (' + why + ')' : '') + '.';
const lockedOf = (files, own?, setup?) => {
  const base = [...new Set((files || []).filter((f) => PROTECTED.includes(f)).concat(own && setupFiles.gated() ? setupFiles.touches(files) : []))];
  if (setup === 'cleared') return base.filter((f) => !securityReview.gated(files).includes(f));
  if (setup === 'held') return [...new Set(base.concat(securityReview.gated(files)))];
  return base;
};
const onlyAPerson = (locked) => 'It changes ' + (locked.length <= 2 ? locked.join(' and ') : setupFiles.listed(locked) + ' files') + ', which only a person merges' +
  (setupFiles.touches(locked).length ? ', since it changes what the room installs or trusts.' : '.');
const NEXT = ': start one with Get a review, or merge or close it.';
const WAITS_FOR_REVIEW = 'Waiting for the review.';
const EXHIBIT_WAITS = /^(Level 6 waits for the nightly Exhibit run|Exhibit's verdict is for |Exhibit says inconclusive)/;
const INCONCLUSIVE_NIGHTS = 2;
function inconclusiveNights(rec, exhibit, day) {
  if (!rec || !exhibit || exhibit.verdict !== 'inconclusive') return { exhibit, fresh: false };
  const seen = rec.exhibitNights && rec.exhibitNights.commit === exhibit.commit ? rec.exhibitNights.days : [];
  const key = exhibit.ranAt || day;
  const fresh = !seen.includes(key);
  const days = fresh ? [...seen, key] : seen;
  if (fresh) rec.exhibitNights = { commit: exhibit.commit, days };
  return { exhibit: { ...exhibit, nights: days.length }, fresh: fresh && days.length < INCONCLUSIVE_NIGHTS };
}
const waitsForExhibit = (why) => EXHIBIT_WAITS.test(why || '');
function exhibitStep(pr, exhibit) {
  if (exhibit === undefined) return null;
  if (exhibit && exhibit.failed) return { act: 'wait', cond: 'exhibit', why: 'Level 6 needs Exhibit\'s verdict, and ' + exhibit.failed + '.' };
  if (!exhibit) return { act: 'wait', cond: 'exhibit', why: 'Level 6 waits for the nightly Exhibit run to store a verdict for this head.' };
  const head = String(pr.headRefOid || '');
  if (!head.startsWith(exhibit.commit)) return { act: 'wait', cond: 'exhibit', why: 'Exhibit\'s verdict is for ' + exhibit.commit.slice(0, 7) + ', not the head ' + head.slice(0, 7) + ', so Autopilot waits for its next run.' };
  if (exhibit.verdict === 'meets_policy') return null;
  if (exhibit.verdict === 'inconclusive') {
    const sc = exhibit.commit.slice(0, 7);
    if (Number.isInteger(exhibit.nights) && exhibit.nights < INCONCLUSIVE_NIGHTS) return { act: 'wait', cond: 'exhibit', why: 'Exhibit says inconclusive at ' + sc + ', so Autopilot waits for its next nightly run (night ' + exhibit.nights + ' of ' + INCONCLUSIVE_NIGHTS + ').' };
    return { act: 'person', reason: 'exhibit', cond: 'exhibit', why: 'Exhibit stayed inconclusive at ' + sc + ' for ' + INCONCLUSIVE_NIGHTS + ' nights, so Level 6 leaves the merge to a person.' };
  }
  return { act: 'person', reason: 'exhibit', cond: 'exhibit', why: 'Exhibit says ' + exhibit.verdict + ' at ' + exhibit.commit.slice(0, 7) + ', so its evidence does not pass. Level 6 leaves the merge to a person.' };
}
function heldWhy(pr) {
  if (ciOf(pr.statusCheckRollup) !== 'red') return null;
  const names = failedOf(pr.statusCheckRollup).map((f) => f.name);
  return heldBy(names.length ? names : ['pipeline']) + '.';
}
const redFor = (pr, devGone) => (devGone && ciOf(pr.statusCheckRollup) === 'red'
  ? { act: 'bring-back', for: 'red', cond: 'ci-red', why: 'A check failed on the PR (' + heldWhy(pr).replace(/^held: /, '').replace(/\.$/, '') + '), but its Dev is not running, so Autopilot brings it back to fix it.' }
  : null);
const redWait = (pr) => (ciOf(pr.statusCheckRollup) === 'red'
  ? { act: 'wait', cond: 'review-not-on-head', why: 'The pipeline is red on the newest commit (' + heldWhy(pr).replace(/^held: /, '').replace(/\.$/, '') + '). The PR waits on the pipeline, not on a review.' }
  : null);
const conflictFor = (base, devGone, owed) => devGone
  ? { act: 'bring-back', for: 'conflict', cond: 'conflict', why: 'It conflicts with ' + base + owed + ', but its Dev is not running, so Autopilot brings it back to merge ' + base + '.' }
  : { act: 'conflict', cond: 'conflict', why: 'It conflicts with ' + base + owed + '.' };
function forReviewed(pr, verdict, rounds, maxRounds, devGone, exhibit?, noReview?, base?): Step {
  if (!verdict) return pr.mergeStateStatus === 'DIRTY' ? conflictFor(base || 'main', devGone, ', so no review starts until it is merged') : redFor(pr, devGone) || { act: 'wait', cond: 'no-review', why: heldWhy(pr) || WAITS_FOR_REVIEW };
  if (!verdict.posted) return { act: 'wait', cond: 'review-not-posted', why: 'Waiting for the reviewer to post the review.' };
  if (verdict.gateOpen) return { act: 'wait', cond: 'gate-open', why: 'Waiting for the Lead and the PM to decide each finding of review ' + rounds + ' (the round-3 gate).' };
  if (verdict.kind === 'fix') {
    if (rounds >= maxRounds) return { act: 'person', reason: 'rounds', cond: 'review-says-fix', why: 'Review ' + rounds + ' still asks for fixes, and Autopilot stops at ' + maxRounds + ' rounds.' };
    if (verdict.commit !== pr.headRefOid && pr.mergeStateStatus === 'DIRTY') return conflictFor(base || 'main', devGone, ', so no follow-up review starts until it is merged');
    if (noReview && (!devGone || verdict.commit !== pr.headRefOid)) return { act: 'person', reason: 'rounds', cond: 'review-says-fix', why: 'The last review asks for fixes, but ' + noReview + NEXT };
    if (devGone && verdict.commit !== pr.headRefOid) return redFor(pr, devGone) || { act: 'wait', cond: 'review-says-fix', why: 'There are commits after the review asked for fixes, so a follow-up review checks them.' };
    if (devGone) return { act: 'bring-back', for: 'fix', cond: 'review-says-fix', why: 'The last review asks for fixes, but its Dev is not running, so Autopilot brings it back to fix them.' };
    return { act: 'wait', cond: 'review-says-fix', why: 'The Dev is fixing what the last review found. A follow-up review checks the fixes after the push.' };
  }
  if (verdict.commit !== pr.headRefOid && pr.mergeStateStatus === 'DIRTY') return conflictFor(base || 'main', devGone, ', so no follow-up review starts until it is merged');
  if (verdict.commit !== pr.headRefOid && noReview) return { act: 'person', reason: 'rounds', cond: 'review-not-on-head', why: 'There are commits after the review said merge, but ' + noReview + NEXT };
  if (verdict.commit !== pr.headRefOid) return redFor(pr, devGone) || redWait(pr) || { act: 'wait', cond: 'review-not-on-head', why: 'There are commits after the review said merge, so a follow-up review checks them first.' };
  if (pr.mergeStateStatus === 'DIRTY') return conflictFor(base || 'main', devGone, '');
  const ci = ciOf(pr.statusCheckRollup);
  if (ci === 'red') return redFor(pr, devGone) || { act: 'person', reason: 'ci-red', cond: 'ci-red', why: 'CI failed on the reviewed commit.' };
  if (ci === 'pending') return { act: 'wait', cond: 'ci-pending', why: 'Waiting for CI.' };
  if (!['CLEAN', 'BEHIND', 'HAS_HOOKS'].includes(pr.mergeStateStatus)) return { act: 'wait', cond: 'github-cannot-merge', why: 'GitHub says the PR is ' + String(pr.mergeStateStatus || 'not ready').toLowerCase() + '.' };
  const held = exhibitStep(pr, exhibit);
  if (held) return held;
  if (pr.mergeStateStatus === 'BEHIND') return { act: 'update', cond: 'behind', why: 'Reviewed with no blocking findings and CI is green, but ' + (base || 'main') + ' requires an up-to-date branch, so Autopilot is updating with ' + (base || 'main') + ' first.' };
  return { act: 'merge', why: 'Reviewed with no blocking findings, CI is green, and GitHub can merge it' + (exhibit ? ', and Exhibit says meets_policy.' : '.') };
}

function updateTurnOf({ updating, me, open }) {
  return updating && updating !== me && (open || []).includes(updating) ? updating : null;
}

const NEWS_WHY = 'There is review news its Dev was never told, and its Dev is not running, so Autopilot brings it back to tell it.';
function newsBack(step: Step, { devGone, news }): Step {
  if (!devGone || !news || step.act !== 'wait' || step.cond === 'body-empty') return step;
  return { act: 'bring-back', for: 'news', cond: step.cond, why: NEWS_WHY };
}

const NO_CHECK_MS = 15 * 60 * 1000;
function noCheckStep({ pr, rec, now }) {
  const clear = { noCheckHead: null, noCheckSince: null, reopenedHead: null };
  if (!pr || pr.state !== 'OPEN' || pr.isDraft || stateOf(pr.statusCheckRollup) !== 'none') return { act: 'wait', track: clear };
  const head = pr.headRefOid, same = rec && rec.noCheckHead === head && rec.noCheckSince;
  const since = same ? rec.noCheckSince : now, reopened = same && rec.reopenedHead === head;
  const track = { noCheckHead: head, noCheckSince: since, reopenedHead: reopened ? head : null };
  if (now - since <= NO_CHECK_MS) return { act: 'wait', track };
  const mins = Math.floor((now - since) / 60000), at = String(head || '').slice(0, 7);
  if (!reopened) return { act: 'reopen', track: { ...track, noCheckSince: now, reopenedHead: head }, why: 'The head ' + at + ' has had no check for ' + mins + ' min, so Autopilot closes and reopens the PR once to start CI.' };
  return { act: 'person', track, reason: 'no-ci', why: 'The head ' + at + ' still has no check ' + mins + ' min after a close and reopen, so CI did not start.' };
}

const LEFT_OUT_MS = 5 * 60 * 1000;
function leftOutStep({ hold, workflow = undefined, seen = undefined, now, graceMs = LEFT_OUT_MS }) {
  const unpushed = UNPUSHED.test(hold.why || '');
  if (!unpushed || workflow) return { act: 'person', seen: null };
  const first = seen && seen.why === hold.why ? seen : { why: hold.why, at: now };
  if (now - first.at >= graceMs) return { act: 'person', seen: first };
  const left = Math.max(1, Math.ceil((graceMs - (now - first.at)) / 60000));
  return { act: 'wait', seen: first, why: 'Its Dev stopped, but ' + hold.why.replace(/^Its Dev (?:stopped|has ended), but /, '').replace(/, so the PR does not hold all its work\.$/, '') + ' yet, so Autopilot gives it ' + left + ' more minute' + (left === 1 ? '' : 's') + ' to push before it hands the task over.' };
}

const BACK_REASONS = ['stalled', 'review-unlisted', 'exhibit', 'ci-red', 'conflict-dropped', 'dev-gone', 'work-left-out', 'update-stuck', 'update-failed', 'update-workflow', 'main-kept-moving', 'queue-removed-twice', 'merge-failed', 'no-ci'];
const ALSO_CHECKED = ['no-self-review', 'dev-says-bug'];
const PERSON_REASONS = ['protected-file', 'pr-closed', 'rounds', 'question', 'silent', 'reviewer-not-started'];
const UNCHECKED_REASONS: string[] = [];
const updateDone = (pr) => !!pr.mergeStateStatus && !['BEHIND', 'UNKNOWN'].includes(pr.mergeStateStatus);
function handedStillHolds({ reason, head, pr, devRunning, review, why = '', main = null, checkout = null, exhibit = null, stopped = false }: { reason: string, head: string | null, pr: any, devRunning: boolean, review?: string | null, why?: string, main?: string | null, checkout?: string | null, exhibit?: any, stopped?: boolean }) {
  if (!BACK_REASONS.includes(reason) || !pr || pr.state !== 'OPEN') return null;
  const now = String(pr.headRefOid || ''), at = now.slice(0, 7), pushed = !!head && now !== head;
  if (reason === 'stalled' && review) return 'a review of PR ' + String(pr.url || '').split('/').pop() + ' was posted with the verdict ' + review;
  if (reason === 'review-unlisted') return review ? 'a review of PR ' + String(pr.url || '').split('/').pop() + ' was posted with the verdict ' + review + ' after the one that was not listed' : null;
  if (reason === 'exhibit') return exhibit && exhibit.verdict === 'meets_policy' && now.startsWith(String(exhibit.commit || '\0')) ? 'Exhibit says meets_policy at ' + at : null;
  if (reason === 'stalled' && pushed) return 'its Dev pushed ' + at;
  if (reason === 'stalled') return waitsOnRedMain(String(why).replace(/^.*?\((?=Waiting: main is red)/, '')) && main === 'green' ? 'main is green again' : null;
  if (reason === 'ci-red' && ciOf(pr.statusCheckRollup) === 'red' && !devRunning && !stopped) return 'CI is red on ' + at + ' and its Dev is not running, so its Dev is brought back to fix it';
  if (reason === 'ci-red' && !pushed) return head && ciOf(pr.statusCheckRollup) === 'green' ? 'CI is green on ' + at + ', the same commit that failed: it is green now' : null;
  if (reason === 'ci-red') return ciOf(pr.statusCheckRollup) !== 'red' ? 'CI is ' + (ciOf(pr.statusCheckRollup) === 'green' ? 'green' : 'running') + ' on ' + at + ', a newer commit than the one that failed' : null;
  if (reason === 'no-ci') return stateOf(pr.statusCheckRollup) !== 'none' ? 'CI has started on ' + at + ' (' + ciOf(pr.statusCheckRollup) + ')' : null;
  if (reason === 'work-left-out') return checkout === 'clean' ? 'its Dev\'s checkout has no uncommitted change to a tracked file now' : null;
  if (reason === 'update-stuck' || reason === 'update-failed') return updateDone(pr) ? 'PR ' + String(pr.url || '').split('/').pop() + ' is no longer behind main' : null;
  if (reason === 'update-workflow') return pushed && updateDone(pr) ? 'a person updated PR ' + String(pr.url || '').split('/').pop() + ' with main (head ' + at + ') and it is no longer behind' : null;
  if (reason === 'queue-removed-twice' || reason === 'merge-failed') return pushed && ciOf(pr.statusCheckRollup) !== 'red' && !['DIRTY', 'UNKNOWN'].includes(pr.mergeStateStatus || 'UNKNOWN') ? 'its Dev pushed ' + at + ', a newer commit than the one that ' + (reason === 'merge-failed' ? 'failed to merge' : 'the merge queue removed') + ', and CI is ' + (ciOf(pr.statusCheckRollup) === 'green' ? 'green' : 'running') + ' on it' : null;
  if (reason === 'conflict-dropped' || reason === 'main-kept-moving') return pr.mergeStateStatus && !['DIRTY', 'UNKNOWN'].includes(pr.mergeStateStatus) ? 'PR ' + String(pr.url || '').split('/').pop() + ' no longer conflicts with main' : null;
  return devRunning ? 'its Dev is running again' : null;
}

function forPersonMerge(pr, locked, verdict, d, refusals: any[] = []) {
  const short = verdict && verdict.commit ? String(verdict.commit).slice(0, 7) : '';
  if (d.act === 'merge') return { ready: pr.headRefOid, main: true, why: 'Ready for your merge: the review of ' + short + ' says merge, CI is green, and GitHub can merge it.' };
  let now;
  if (!verdict || !verdict.posted) now = 'Waiting for its review.';
  else if (verdict.commit !== pr.headRefOid) now = 'Waiting for a review of the new commits.';
  else if (verdict.kind === 'fix') now = 'The review of ' + short + ' says fix, so its Dev fixes it first.';
  else if (d.act === 'conflict' || (d.act === 'bring-back' && d.for === 'conflict')) now = 'The review of ' + short + ' says merge, but it conflicts with main.';
  else now = d.why;
  return { ready: null, main: now !== d.why || /^(Waiting for CI|CI failed)/.test(now), why: onlyAPerson(locked) + (refusals.length ? ' The security list refused: ' + refusals.slice(0, 3).map((r) => r.rule + (r.file ? ' ' + r.file + ':' + r.line : '')).join('; ') + (refusals.length > 3 ? ' and ' + (refusals.length - 3) + ' more' : '') + '.' : '') + ' ' + now };
}

const API_FILES = ['relay/api-routes.json', 'docs/openapi.json', 'relay/api-schemas.ts'];
const touchesApi = (files) => (files || []).some((f) => API_FILES.includes(f));
const CONFLICT_ASKS = 2;
const UPDATE_WAITS = 20;
function updateStall({ waits, cap = UPDATE_WAITS }) {
  if (waits + 1 >= cap) return { act: 'person', reason: 'update-stuck', waits: waits + 1 };
  return { act: 'wait', waits: waits + 1 };
}
function updateSettled({ from, head, status }) { return !!from && from === head && status !== 'BEHIND'; }
function conflictStep({ known, sameHead, dropped, mergedMain, mainMerges, asks, cap }) {
  if (!known) return { act: 'ask', merges: 0, asks: 1, first: true };
  if (sameHead) {
    if (!dropped) return { act: 'wait' };
    if (asks >= CONFLICT_ASKS) return { act: 'person', reason: 'conflict-dropped' };
    return { act: 'ask', merges: mainMerges, asks: asks + 1 };
  }
  if (!mergedMain) return { act: 'ask', merges: 0, asks: 1, first: true };
  if (mainMerges + 1 >= cap) return { act: 'person', reason: 'main-kept-moving', merges: mainMerges + 1 };
  return { act: 'ask', merges: mainMerges + 1, asks: 1, moved: true };
}
const handedAgain = (last, now) => !!last && !!now.main && last.reason === now.reason && last.head === now.head && last.main === now.main;
function clearConflictCount(rec) { rec.mainMerges = 0; rec.conflictAsks = 1; return rec; }
function apiTurn({ touches, seen, seq, asked, head, turn, me, base = 'main' }) {
  if (!touches || seen === seq) return { act: 'merge' };
  if (asked && asked.seq === seq && asked.head !== head) return { act: 'merge', caught: true };
  if (turn && turn !== me) return { act: 'wait', why: 'It changes the API version, and PR ' + turn + ' merges ' + base + ' first, so ' + base + ' holds still for each of them.' };
  if (asked && asked.seq === seq) return { act: 'wait', why: 'Its Dev was asked to merge ' + base + ' before it merges, since another PR that changes the API version merged. Waiting for the push.' };
  return { act: 'ask-main' };
}

const MARKS = ['hold'];
const OPEN = ['triage', 'ready', 'started'];
function proposalWords(p, id) {
  const ids = (p.ids || []).join(', ');
  if (p.action === 'replace') return 'replace ' + id + ' with ' + ids;
  if (p.action === 'merge') return 'merge ' + id + ' into ' + ids;
  if (p.action === 'close') return 'close ' + id + (p.commit ? ' as not needed (commit ' + String(p.commit).slice(0, 10) + ')' : '');
  return 'set the blockers of ' + id + ' to ' + (ids || 'none');
}
const OLD_APPROVAL_DAYS = 14;
function approvalOld(t, now = Date.now()) {
  if (t.status !== 'ready' || t.priority !== 'low' || !approved(t)) return false;
  const since = Date.parse(t.approvedAt || t.createdAt);
  return Number.isFinite(since) && now - since > OLD_APPROVAL_DAYS * 86400000;
}
function renewal({ ticket, advice, on, now = Date.now() }: { ticket: any; advice: any; on: boolean; now?: number }) {
  if (!on) return { renew: false, why: 'The setting Approve Triage tickets by itself is off.' };
  if (!approvalOld(ticket, now)) return { renew: false, why: ticket.id + ' is not a low-priority Ready ticket with an approval over ' + OLD_APPROVAL_DAYS + ' days old.' };
  if (!advice) return { renew: false, why: 'The PM has not said whether ' + ticket.id + ' is still needed.' };
  if (advice.answer !== 'start') return { renew: false, why: 'The PM says ' + ticket.id + ' is not needed as it stands (' + advice.answer + ').' };
  if (!(Date.parse(advice.at) > Date.parse(ticket.approvedAt || ticket.createdAt))) return { renew: false, why: 'The PM answer for ' + ticket.id + ' is older than its approval.' };
  return { renew: true, why: null };
}
const NO_REPO_WHY = 'This ticket has no repo, so nothing can start it.';
const RED_FILED = 'Filed by the red-main rule.';
const redFiled = (t) => t.createdBy === 'you' && String(t.body || '').includes(RED_FILED);
function heldBack(t, all, now = Date.now()) {
  if (t.container === true) return containerWhy;
  if (redFiled(t)) return null;
  if (approvalOld(t, now)) return 'The approval is old: a low-priority ticket approved over ' + OLD_APPROVAL_DAYS + ' days ago needs a fresh yes. Nothing starts it by itself until you approve it again, or reject it.';
  if (t.proposal) return 'A proposal to ' + proposalWords(t.proposal, t.id) + ' waits on you. Nothing starts it by itself until you approve or decline it.';
  const after = ' Nothing starts it by itself until you clear the mark.';
  if (t.mark === 'hold') return 'On hold.' + after;
  const designs = all.filter((d) => d.id !== t.id && OPEN.includes(d.status) && Array.isArray(d.shapes) && d.shapes.includes(t.id)).map((d) => d.id);
  if (!designs.length) return null;
  const them = designs.join(', ');
  return 'Waiting on design ticket ' + them + ', which shapes it. Nothing starts it by itself until ' + them + (designs.length > 1 ? ' are' : ' is') + ' done or rejected.';
}

const LABEL = /^[a-z][a-z0-9-]{0,23}$/;
function onlyItems(words, all) {
  const items = [], unknown = [];
  for (const raw of words.map((x) => String(x).trim()).filter(Boolean)) {
    const known = all.find((t) => t.id === raw) || all.find((t) => String(t.id).toLowerCase() === raw.toLowerCase());
    if (known) items.push(String(known.id));
    else if (LABEL.test(raw)) items.push(raw);
    else unknown.push(raw);
  }
  return { items: [...new Set(items)], unknown };
}
const allowed = (t, only) => !only || only.includes(t.id) || (Array.isArray(t.labels) && t.labels.some((l) => only.includes(l)));
const approved = (t) => ('approvedBy' in t ? t.approvedBy === 'you' : t.createdBy === 'you');
const startableOf = (all, hasTask, only, now = Date.now()) => boardOrder(all.filter((t) => t.status === 'ready' && t.repo && approved(t) && !unsettled(t, all).length && !heldBack(t, all, now) && !hasTask(t) && allowed(t, only)));
function nextTicket(all, hasTask, only, prefer?, now = Date.now()) {
  const startable = startableOf(all, hasTask, only, now);
  return (prefer && startable.find((t) => t.id === prefer)) || startable[0] || null;
}
const waitsOnMerge = ({ state, merged, reason, verdict }) => state === 'waiting_on_you' && !merged && reason === 'protected-file' && !!verdict && !!verdict.posted && verdict.kind === 'merge';
const canStart = (t, all, now = Date.now()) => t.status === 'ready' && !!t.repo && approved(t) && !unsettled(t, all).length && !heldBack(t, all, now);
function fixTicket(all, hasTask, _only, fixes) {
  if (all.some((t) => hasTask(t) && fixes(t))) return null;
  return startableOf(all, hasTask, null).find(fixes) || null;
}
function waitsWhy(t, all) {
  if (t.status === 'rejected') return 'Rejected';
  if (t.status === 'triage') return 'In Triage';
  if (!approved(t)) return 'Not approved by you';
  const blockers = unsettled(t, all);
  if (blockers.length) return 'Waiting for ' + blockers.join(', ');
  const held = heldBack(t, all);
  if (held) return held.split('. ')[0].replace(/\.$/, '');
  return t.repo ? null : 'No repo';
}
function skippedWhy(all, hasTask, only) {
  const skipped = boardOrder(all.filter((t) => t.status === 'ready' && !t.repo && approved(t) && !unsettled(t, all).length && !heldBack(t, all) && !hasTask(t) && allowed(t, only)));
  return skipped.slice(0, 3).map((t) => t.id + ': ' + NO_REPO_WHY).join(' ') + (skipped.length > 3 ? ' And ' + (skipped.length - 3) + ' more.' : '');
}
function whyNoneAllowed(all, hasTask, only) {
  const mine = boardOrder(all.filter((t) => allowed(t, only)));
  if (!mine.length) return 'No ticket on the Board has an id or label you allowed.';
  const waiting = mine.filter((t) => ['triage', 'ready', 'rejected'].includes(t.status) && !hasTask(t)).map((t) => [t.id, waitsWhy(t, all)]).filter(([, why]) => why);
  if (!waiting.length) return 'Every ticket you allowed is started or done.';
  return 'No ticket you allowed can start. ' + waiting.map(([id, why]) => id + ': ' + why + '.').join(' ');
}

const HEADING = /^#{1,6}[ \t]+review of[ \t]+`?(?:[0-9a-f]{7,40}\.\.\.?)?([0-9a-f]{7,40})\b/i;
const COMMENT_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+#issuecomment-\d+$/;
const VERDICT = /verdict\W+(merge|fix)\b/i;
const MIN_CHECKED = 20;
const VERDICT_LINE = /^ {0,3}(?:[*_#-]+ )*[*_#-]*verdict\W+(merge|fix)\b/i;
function verdictOf(text) {
  let fenced = false;
  const lines = text.split(/\r?\n/).map((l) => {
    if (/^ {0,3}(```|~~~)/.test(l)) { fenced = !fenced; return null; }
    return fenced ? null : l.match(VERDICT_LINE);
  }).filter(Boolean);
  if (lines.length) return lines[lines.length - 1][1].toLowerCase();
  const all = [...text.matchAll(new RegExp(VERDICT.source, 'gi'))];
  return all.length ? all[all.length - 1][1].toLowerCase() : null;
}
const STATUS = /^(?:[-+][ \t]+)?(\d{1,3})[.)][ \t]*(not met|not proven|later part|met)\b[ \t]*:[ \t]*(.*)$/i;
function criteriaListOf(body) {
  const list = new Map();
  let fenced = false, open = false;
  for (const raw of String(body || '').split(/\r?\n/)) {
    if (/^ {0,3}(```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const line = raw.replace(/[*_`]/g, '').replace(/^[ \t>]+/, '');
    if (/^(?:#+[ \t]*|[-+][ \t]+)?criteria\b(?![ \t]+(?:are|is)\b)[^\n]*$/i.test(line) && !STATUS.test(line)) { open = true; continue; }
    const m = open && line.match(STATUS);
    if (m) list.set(Number(m[1]), { status: m[2].toLowerCase().replace(/\s+/g, ' '), text: m[3].replace(/[^\p{L}\p{N}]+/gu, ' ').trim() });
  }
  return open ? list : null;
}
const CRITERIA_TELL = 'The relay found no line that starts with "Criteria:" in your review, so it cannot read your list: post the review again with that heading on its own line and the numbered lines under it.';
const criteriaTell = (told, unreadable) => !told && !!unreadable;
const criteriaUnreadable = (text, said, ctx) => said === 'merge' && !!(ctx && ctx.count) && criteriaListOf(text) === null;
function criteriaFault(text, said, ctx) {
  const count = ctx && ctx.count;
  if (said !== 'merge' || !count) return null;
  const mine = criteriaListOf(text), earlier = (ctx.earlier || []).filter(Boolean);
  const effective = (n) => (mine && mine.get(n)) || earlier.map((l) => l.get(n)).find(Boolean) || null;
  const faults = [], missing = [];
  for (let n = 1; n <= count; n++) {
    const c = effective(n), own = !!(mine && mine.get(n));
    if (!c) { missing.push(n); continue; }
    if (c.status === 'not met') faults.push('criterion ' + n + (own ? ' is marked not met' : ' was marked not met by the last review and this one leaves it out') + ', so the verdict must be fix');
    else if (c.status === 'met' && !c.text) faults.push('criterion ' + n + ' is met with no test, line or run');
    else if (c.status === 'not proven' && !c.text) faults.push('criterion ' + n + ' is not proven with no reason');
    else if (c.status === 'later part' && !/\d/.test(c.text)) faults.push('criterion ' + n + ' is a later part with no ticket');
  }
  if (missing.length) faults.unshift((mine ? 'its Criteria list leaves out criterion ' : 'it has no Criteria list, so it leaves out criterion ') + missing.join(', ') + ' of the ticket');
  return faults.length ? faults.join('; ') : null;
}
function whyNotReview(body, kind?, ctx?) {
  const text = String(body || '');
  const said = verdictOf(text);
  if (!said) return 'it has no verdict line';
  if (kind && said !== kind) return 'its verdict says ' + said + ', not the ' + kind + ' that was recorded';
  const checked = text.replace(new RegExp(VERDICT.source, 'gi'), '').replace(/^#{1,6}[ \t]+review of\b.*$/gim, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (checked.length < MIN_CHECKED) return 'it has too few words on what was checked';
  return criteriaFault(text, said, ctx);
}
const emptyNote = (number, fault, again) => 'The review of PR ' + number + ' came back empty: ' + (fault || 'it has no verdict line, a verdict that differs from the one recorded, or too few words on what was checked') + ', so it does not count. ' + (again ? 'A new review starts.' : 'The person decides.');
const countsAsReview = (body, kind?, ctx?) => whyNotReview(body, kind, ctx) === null;

function reviewPostFor(comments, { login, since, commit, kind = undefined }) {
  let found = null, foundAt = -Infinity;
  for (const c of comments || []) {
    if (!c || !c.user || !login || String(c.user.login).toLowerCase() !== String(login).toLowerCase()) continue;
    const at = Date.parse(c.created_at);
    if (!(at >= since) || at < foundAt || !COMMENT_URL.test(String(c.html_url))) continue;
    const named = String(c.body || '').trimStart().match(HEADING);
    if (named && countsAsReview(c.body, kind) && String(commit).toLowerCase().startsWith(named[1].toLowerCase())) { found = c.html_url; foundAt = at; }
  }
  return found;
}

const reviewerIdle = (reviewer, now, stallMs) => !reviewer.posted && reviewer.state === 'idle' && reviewer.since > 0 && now - reviewer.since >= stallMs;
const waitsOnRedMain = (why) => /^Waiting: main is red \(/.test(String(why || ''));
const IDLE_TELL_MS = 5 * 60 * 1000;
const IDLE_TELL = 'Your review of this PR is not on GitHub yet. If you have finished it, post it now with ticket.ts verdict. If you cannot post (for example gh is not logged in), say why in one line.';
const idleTell = (reviewer, now, told, tellMs = IDLE_TELL_MS) => !told && reviewerIdle(reviewer, now, tellMs);
const stalls = (x) => !x.devBusy && !x.reviewing && !x.waitsOnCi && !x.waitsOnMain && !x.waitsForDesk && !x.waitsOnPerson && !x.bringBack;

const realOf = (f) => { try { return fs.realpathSync(f); } catch (e) { return path.resolve(String(f)); } };
const pullsRelay = (taskRepo, relayDir, taskBase, relayBranch) => {
  if (!taskRepo) return false;
  if (realOf(taskRepo) === realOf(relayDir)) return true;
  const { githubOf } = githubRepoModule, mine = githubOf(relayDir);
  return !!mine && githubOf(taskRepo) === mine && (taskBase || 'main') === (relayBranch || 'main');
};

function ownTurn(rec, dev) {
  if (!rec.conflictTypedAt || rec.conflictTurnAt || !dev || dev.exited) return false;
  return (dev.turnAt || 0) >= rec.conflictTypedAt && (dev.toldAt || 0) <= rec.conflictTypedAt;
}
function droppedAsk(rec, dev) {
  if (rec.conflictExpired) return true;
  if (!rec.conflictTypedAt) return false;
  if (!dev || dev.exited) return true;
  return !!rec.conflictTurnAt && dev.state === 'idle' && (dev.turnAt || 0) >= rec.conflictTurnAt;
}

const conflictWords = (expired, base, pr, at) => expired
  ? { handover: 'Its Dev was asked twice to merge ' + base + ' into PR ' + pr + ' at ' + at + ', and the asks expired before they were sent, so no turn began. Merge ' + base + ' yourself, or tell the Dev to, then move the card back to Autopilot.',
    again: 'PR ' + pr + ' still conflicts with ' + base + ' and the last ask expired before it was sent, so its Dev was asked once more.',
    jam: 'Conflict ask expired: the asks to merge ' + base + ' expired before they were sent.' }
  : { handover: 'Its Dev was asked twice to merge ' + base + ' into PR ' + pr + ' at ' + at + ', and each turn ended without it. Merge ' + base + ' yourself, or tell the Dev to, then move the card back to Autopilot.',
    again: 'PR ' + pr + ' still conflicts with ' + base + ' after its Dev\'s turn ended, so its Dev was asked once more.',
    jam: 'Conflict dropped: the Dev did not merge ' + base + ' after two asks.' };

function waitFrom(rec, kept, run) {
  if (kept) return { reason: kept, at: Date.parse(rec && rec.handedOverAt) || 0 };
  const e = run && (run.handed || run.blocked);
  return e && e.reason ? { reason: e.reason, at: Date.parse(e.at) || 0 } : null;
}

const SKIPS = ['blocked', 'started', 'not_ready', 'container', 'no_repo', 'bad_id', 'no_base'];
const startRefusal = (status, out) => (status < 400 ? { act: 'start' } : SKIPS.includes(out && out.error) ? { act: 'skip' } : { act: 'off' });
const CHECKABLE = ['start_check'];
const offItem = (id, out, at, repo?) => ({ cause: CHECKABLE.includes(out && out.error) && repo ? { error: out.error, repo } : null, id: 'autopilot-off|' + id + '|' + at, kind: 'autopilot-off', line: 'Autopilot turned itself off: it could not start ' + id + ': ' + oneLine(out && out.message, 300) + ' No Dev starts and no PR merges until you fix that and turn Autopilot on again.' });

export { waitsOnMerge, approved, startRefusal, offItem, renewal, allowed, waitsOnRedMain, inconclusiveNights, INCONCLUSIVE_NIGHTS, movesToReview, waitFrom, updateTurnOf, onlyItems, conflictWords, bodyBack, emptyBodyTell, nothingMoved, MIN_BODY, EMPTY_BODY_WHY, emptyBody, lookOrder, waitsForExhibit, LEFT_OUT_MS, leftOutStep, reviewerIdle, IDLE_TELL_MS, IDLE_TELL, idleTell, baseOf, noCheckStep, NO_CHECK_MS, newsBack, droppedAsk, ownTurn, pullsRelay, stalls, BACK_REASONS, ALSO_CHECKED, PERSON_REASONS, UNCHECKED_REASONS, handedStillHolds, API_FILES, touchesApi, conflictStep, UPDATE_WAITS, updateStall, updateSettled, clearConflictCount, handedAgain, apiTurn, CONFLICT_ASKS, WAITS_FOR_REVIEW, forPr, forReviewed, forPersonMerge, lockedOf, ciOf, nextTicket, skippedWhy, waitsWhy, fixTicket, canStart, RED_FILED, NO_REPO_WHY, whyNoneAllowed, heldBack, approvalOld, proposalWords, MARKS, reviewPostFor, countsAsReview, whyNotReview, criteriaListOf, criteriaFault, criteriaUnreadable, criteriaTell, CRITERIA_TELL, emptyNote, PROTECTED, WORDING_TICKET };
