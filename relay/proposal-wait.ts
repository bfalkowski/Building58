// A proposal that waits too long (ticket 1880). A Dev that leaves part of its ticket out of a PR proposes it to the PM
// (relay/proposals.ts), and a reviewer blocks the PR until the proposal has a ticket number. If the PM does not decide it
// within the limit (RELAY_PROPOSAL_LIMIT_MS, 30 minutes by default), Needs you shows one item for it that names the
// proposal and its PR, when it has one, until the PM decides it. lateOf is the rule, from plain lists; needsOf reads relay/proposals.ts.
// The wake for the PM is in relay/tickets.ts addProposal: each proposal is announced to the PM, not only
// the first one that waits. A restart loses nothing: the proposals file keeps each proposal and its time.
// After the limit and the fresh session's time (relay/wait-ladder.ts) the relay files the proposal in Triage itself: sweepProposals in relay/tickets.ts, run by Autopilot's tick (relay/test/proposal-sweep.test.ts).
// waitingOn is the ids of the undecided proposals that name a task's PR, for the task's Needs you item (relay/needs-you.ts); a proposal stores its PR in lower case, so samePr compares by owner, repo and number.
// See relay/test/proposal-wait.test.ts.
import * as proposals from './proposals.ts';
import * as tasks from './tasks.ts';
import { oneLine } from './clean.ts';
import { samePr } from './desk.ts';

const limit = () => (Number(process.env.RELAY_PROPOSAL_LIMIT_MS) > 0 ? Number(process.env.RELAY_PROPOSAL_LIMIT_MS) : 30 * 60 * 1000);
const PR_LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

function lateOf(waiting, now, ms, openPr: Function = () => true) {
  return waiting
    .filter((p) => now - p.at >= ms && (!PR_LINK.test(String(p.fromPr)) || openPr(p.fromPr)))
    .map((p) => {
      const minutes = Math.floor((now - p.at) / 60000);
      return { id: 'proposal-late|' + p.id + '|' + p.at, proposal: p.id, pr: PR_LINK.test(String(p.fromPr)) ? p.fromPr : null, line: oneLine('The PM has not decided ' + p.id + ' "' + oneLine(p.title, 80) + '" for ' + minutes + ' minutes' + (PR_LINK.test(String(p.fromPr)) ? ', and the review of ' + p.fromPr + ' may wait on it' : '') + '. Ask the PM to run ticket.ts proposals and decide it.', 400) };
    });
}

const waitingOn = (waiting, pr) => (pr ? waiting.filter((p) => !p.decided && samePr(p.fromPr, pr)).map((p) => p.id) : []);

function needsOf(channel, now = Date.now()) {
  const open = (pr) => !tasks.list(channel).some((t) => t.pr === pr && (t.state === 'done' || tasks.prMerged(channel, t)));
  return lateOf(proposals.waiting(channel), now, limit(), open);
}

export { waitingOn, lateOf, needsOf, limit };
