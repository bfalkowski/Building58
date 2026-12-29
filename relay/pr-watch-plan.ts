// Who owes the next move on one open task PR, and what the PR watch does about it (relay/pr-watch.ts).
// Plain functions with no side effects, so the tests can run them without a relay.
// For a task Autopilot moves, the watch still tells an idle Dev to push commits the
// PR lacks, and that a check failed on a head with no verdict: Autopilot only brings back a Dev that is gone.
// A PR that changes a file only a person merges (lockedOf in relay/autopilot-plan.ts: with own, the room's setup in
// the relay's own repo too) waits on the person, never on the Lead.
// With setup (the mode relay/setup-rung.ts modeFor gives), a cleared Dockerfile or compose PR is not locked, so it is not left to the person.
// The bookkeeping is here too, each a pure function the tests run with a time they hand it:
//   track(rec, move, head, now, everyMs)  the PR's line between looks: the same wait keeps its start; a new head, owner or cause, or a gap
//                                         of more than three looks and a minute, starts it again with no late mark.
//   keyOf / lateKeyOf / kept              the key an action is kept under (head and cause; a push also holds the commit the checkout is at),
//                                         and the drop of keys of an older head.
//   ciKept(history, head, result)         a pipeline result for a head is kept once, in order; a pending one never.
//   sweepTells(p, head)                   true when the pipeline read p names the failed checks of this head: the flake sweep (relay/flake.ts) tells its Dev, not the watch.
//   byBranch(list, branch)                the open PR of a task with none: head is its branch, same repo, a PR link.
import { ciOf, lockedOf } from './autopilot-plan.ts';
import * as setupFiles from './setup-files.ts';

const CLEAN = ['CLEAN', 'BEHIND', 'HAS_HOOKS'];
const short = (sha) => String(sha || '').slice(0, 7);

function autopilotLeavesToWatch(s, dev) {
  if (dev.state !== 'idle') return false;
  if (s.unpushed) return true;
  const pr = s.pr, conflicts = pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY';
  return !conflicts && ciOf(pr.statusCheckRollup) === 'red' && !(s.verdict && s.verdict.commit === pr.headRefOid);
}

function nextMove(s) {
  const pr = s.pr, head = pr.headRefOid;
  const at = (owner, cause, act, why) => ({ owner, cause, act, why });
  const dev = s.dev || { state: 'gone' };
  if (s.task.state === 'waiting_on_you') return at('you', 'waiting', null, 'Its task is in Waiting on you.');
  if (s.task.autopilot && !autopilotLeavesToWatch(s, dev)) return at('Autopilot', 'autopilot', null, 'Autopilot moves it.');
  if (s.unpushed) {
    const n = s.unpushed + ' commit' + (s.unpushed === 1 ? '' : 's');
    if (dev.state === 'idle') return at('Dev', 'push', 'tell-dev', 'Its Dev is idle with ' + n + ' in its checkout that the PR does not have.');
    if (dev.state === 'gone') return at('you', 'push', null, 'Its Dev\'s session has ended with ' + n + ' in its checkout that the PR does not have.');
  }
  if (dev.state === 'working' || dev.state === 'quiet' || dev.state === 'job') return at('Dev', 'working', null, 'Its Dev is at work.');
  if (dev.state === 'waiting') return at('you', 'question', null, 'Its Dev is at a question for you.');
  if (dev.state === 'stuck') return at('you', 'stuck', null, dev.cause === 'told' ? 'Its Dev was told something and did not start on it.' : 'Its Dev is in a turn with no hook and no output.');
  const forDev = (cause, why) => (dev.state === 'gone' ? at('you', cause, null, why + ' Its Dev\'s session has ended, so nobody was told.') : at('Dev', cause, 'tell-dev', why));
  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') return forDev('conflict', 'It conflicts with main.');
  const ci = ciOf(pr.statusCheckRollup);
  if (ci === 'red') return forDev('red', 'A check failed on ' + short(head) + '.');
  if (ci === 'pending') return at('CI', 'ci', null, 'Its checks run on ' + short(head) + '.');
  const r = s.review;
  if (r && r.running) return at('reviewer', 'reviewing', null, 'A review of it runs.');
  const v = s.verdict && s.verdict.commit === head ? s.verdict : null;
  if (!(r && r.head === head) && !(v && v.posted)) {
    if (r && r.off) return at('you', 'review', null, 'It has no review of ' + short(head) + ', and Review PRs automatically is off.');
    if (r && r.waits) return at('you', 'review', null, 'It has no review of ' + short(head) + ', and its automatic reviews are used up. Press Get a review.');
    if (r && r.failed) return at('you', 'review', null, 'Its automatic review could not start. Press Get a review.');
    if (r && r.held) return at('reviewer', 'review', null, 'Its review of ' + short(head) + ' waits to start.');
    return at('reviewer', 'review', 'review', 'No review has read ' + short(head) + ' yet.');
  }
  if (!v) return at('you', 'verdict', null, 'Its review of ' + short(head) + ' gave no verdict. Read it, and decide.');
  if (!v.posted) return at('reviewer', 'verdict', null, 'Its reviewer gave a verdict on ' + short(head) + ' but has not posted the review.');
  if (v.open) return at(v.open.some((o) => o.to === 'lead') ? 'Lead' : 'PM', 'gate', null, 'Its review of ' + short(head) + ' is at the round-3 gate: ' + v.open.map((o) => o.id).join(', ') + ' still need an answer.');
  if (v.kind === 'fix') return forDev('fix', 'The review of ' + short(head) + ' has blocking or fix-now findings.');
  const locked = s.files ? lockedOf(s.files, s.own, s.setup) : [];
  if (locked.length) return at('you', 'protected', null, 'Reviewed at its head, green and clean, and it changes ' + (locked.length <= 2 ? locked.join(' and ') : setupFiles.listed(locked) + ' files') + ', which only you merge.');
  if (!CLEAN.includes(pr.mergeStateStatus)) return at('CI', 'mergeable', null, 'GitHub says it is ' + String(pr.mergeStateStatus || 'not ready').toLowerCase() + '.');
  return at(s.leadMerges ? 'Lead' : 'you', 'ready', 'tell-lead', 'Reviewed at its head ' + short(head) + ' with no blocking findings, green, and it merges cleanly.');
}

const WAITS_ON_OTHERS = ['Dev', 'reviewer', 'CI', 'Lead', 'PM', 'Autopilot'];
function lateness(move, since, now, late) {
  if (!WAITS_ON_OTHERS.includes(move.owner) || now - since < late) return null;
  return { owner: 'you', why: (['CI', 'Autopilot'].includes(move.owner) ? move.owner + ' has' : 'the ' + move.owner + ' has') + ' owed the next move for ' + Math.round((now - since) / 60000) + ' min. ' + move.why };
}

function lineOf(rec, now) {
  if (!rec || !rec.owner) return null;
  const mins = Math.max(0, Math.floor((now - rec.since) / 60000));
  return { owner: rec.owner, minutes: mins, why: rec.why, late: !!rec.late, words: 'waits on ' + (['you', 'CI', 'Autopilot'].includes(rec.owner) ? rec.owner : 'the ' + rec.owner) + ' for ' + mins + ' min: ' + rec.why };
}

function track(rec, move, head, now, everyMs) {
  const unseen = !rec.seenAt || now - rec.seenAt > 3 * everyMs + 60000;
  const same = !unseen && rec.head === head && rec.owner === move.owner && rec.cause === move.cause;
  return Object.assign({}, rec, same ? {} : { head, owner: move.owner, cause: move.cause, since: now, late: null }, { why: move.why, seenAt: now });
}

const keyOf = (move, head, unpushed) => head + ' ' + move.cause + (move.cause === 'push' && unpushed ? ' ' + unpushed.at : '');
const lateKeyOf = (move, head) => head + ' late ' + move.cause;
function kept(done, head) {
  return Object.fromEntries(Object.entries(done || {}).filter(([k]) => k.startsWith(head + ' ')));
}

function ciKept(history, head, result) {
  if (result === 'pending') return false;
  const last = (history || []).filter((x) => x.type === 'ci').pop();
  return !(last && last.head === head && last.result === result);
}

const sweepTells = (p, head) => !!(p && p.head === head && p.failed && p.failed.length);

const PR_LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const byBranch = (list, branch) => (list || []).find((p) => p.headRefName === branch && !p.isCrossRepository && PR_LINK.test(p.url)) || null;

export { nextMove, lateness, lineOf, track, keyOf, lateKeyOf, kept, ciKept, sweepTells, byBranch, CLEAN };
