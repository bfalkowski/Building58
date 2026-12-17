// What counts as a change failure the room must learn from, as plain functions with no side effects, so the
// tests run them without a relay. relay/incidents.ts keeps them and raises each once. Three kinds, each also a
// jam kind (relay/metrics-plan.ts): rollback (the relay came back on the last good commit), revert (a revert PR
// merged) and main-red-long (main stayed red for more than RED_MINUTES).
//
//   A main-red-long incident is keyed by the red's commit and its since time, so the same commit going red again
//   after a restore is a new incident. A rollback names the PR that the Update record holds for the failed commit.
//   keyOf(kind, id) -> the one id of an incident, so the same failure seen twice is one incident
//   lineOf(incident) -> the Needs you line and the jam's fix line
//   longRed(reds, repo, branch, now) -> the open red of that branch if it has lasted over RED_MINUTES, else null
import { oneLine } from './clean.ts';

const KINDS = ['rollback', 'revert', 'main-red-long'];
const RED_MINUTES = 60;
const short = (sha) => oneLine(sha, 64).slice(0, 7);
const prWords = (pr) => (pr ? ' (PR ' + oneLine(pr, 20) + ')' : '');
const keyOf = (kind, id) => kind + ' ' + oneLine(id, 120);

function lineOf(i) {
  const review = ' A review of how it got through is under way.';
  if (i.kind === 'rollback') {
    return oneLine('The relay rolled back: ' + short(i.commit) + prWords(i.pr) + ' failed its health check' + (i.why ? ' (' + oneLine(i.why, 80) + ')' : '') + '.' + review, 300);
  }
  if (i.kind === 'revert') {
    return oneLine('PR ' + i.revert + ' reverts ' + (i.pr ? 'PR ' + oneLine(i.pr, 20) : 'an earlier PR') + (i.commit ? ' (' + short(i.commit) + ')' : '') + ', so that change failed.' + review, 300);
  }
  return oneLine('Main has been red for ' + (Number(i.minutes) || RED_MINUTES) + ' minutes since ' + short(i.commit) + prWords(i.pr) + '.' + review, 300);
}

function longRed(reds, repo, branch, now) {
  const open = (reds || []).find((r) => r.repo === repo && r.branch === branch && !r.restoredAt);
  const since = open ? Date.parse(open.since) : NaN;
  return Number.isFinite(since) && now - since > RED_MINUTES * 60000 ? Object.assign({}, open, { minutes: Math.floor((now - since) / 60000) }) : null;
}

export { KINDS, RED_MINUTES, keyOf, lineOf, longRed };
