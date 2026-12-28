// The rule table (ticket 1941, Ladder 3 of epic 1931), part 1: the mechanic's rows as data. Every piece of work has an owner, a
// reason and a time to look again, and when that time passes it moves one step up the ladder (relay/waits.ts: 1 a relay rule, 2 a
// relay retry, 3 a session, 4 the person). A new kind of jam is a new row here, never a new watcher.
// A row: { id, jam, owner, step, pr, next, check }.
//   pr-create-refused (ticket 2018) is the one row the PR watch acts on, not the mechanic loop: relay/pr-watch.ts opens the PR (relay/pr-open.ts) and logs the jam.
//   id     the row's name, kept in the mechanic's key of what it did.
//   jam    the jam kind the loop logs when the row acts, so the jam log and Metrics count it as before.
//   owner  who acts, and step the rung of the ladder the row is on (1 a known fix, 2 a retry).
//   pr     what the row needs of the PR: 'open', 'merged' or 'none' (a task with no PR). A row about a task never needs a PR to exist.
//   next   the step after the row's own, only where it is set: told-again hands the PR to the person (4). The other rows keep
//          today's hand-over of relay/pr-watch.ts until their watcher moves onto the table.
//   check  (facts, context) => null, or a hit { act, cause, why, list?, since? }. The first row whose check hits wins, so one
//          look does one thing for one task. A hit with `since` is held back until `facts.wait` has passed since then (told-again). A hit whose key is in facts.done is skipped, and no later row is tried (once for each
//          PR, head and cause). A hit with list: true is only shown, never acted on (a file only a person merges, a Dev at a question).
//   red-idle (ticket 2084 part 2): the newest commit has been red (facts.redSince) and its Dev idle (dev.since), both for the limit of the red-idle row in relay/wait-ladder.ts (30 minutes): the PR goes to the person (act red-idle, one Needs you item (kind handed-over, relay/mechanic.ts redIdleItems) that names the PR) and a dev-idle jam is logged by the relay. It acts once for each PR and head. The older plan (relay/mechanic-plan.ts) has no such row, so the equality test leaves it out.
// nextMove(facts) returns { row, act, key, why } or null, the same as relay/mechanic-plan.ts, which stays behind the switch
// Settings > Run the mechanic from the rule table (ruleTable, on by default) until the fault test passes with it off and the
// loop reads the work table's due rows (ticket 1970); relay/test/rule-table.test.ts holds the two to the same answers.
// A pure function from facts to one move: no clock of its own and no side effects.
import { stepOf, LIMITS } from './wait-ladder.ts';
type Hit = { act: string, why: string, cause?: string, list?: boolean, since?: number, key?: string };
const TELLS = ['conflict', 'red', 'fix'];
const short = (sha) => String(sha || '').slice(0, 7);
const REFUSED_CREATE = /(^|[\s;&|(])gh\s+pr\s+create(\s|$)/;
const RETRY_NO_PR_MS = 6 * 60 * 60 * 1000;

const ctxOf = (f) => {
  const pr = f.pr, head = (pr && pr.headRefOid) || '';
  return { head, noDev: !f.dev || f.dev.state === 'gone', done: f.done || {} };
};
const waitsOn = (f) => f.task.state === 'waiting_on_you';
const merges = (f, head) => !!f.verdict && f.verdict.posted && f.verdict.kind === 'merge' && f.verdict.commit === head;

const ROWS = [
  { id: 'merged-not-done', jam: 'merged-not-done', owner: 'relay', step: 1, pr: 'merged',
    check: (f) => (f.task.state === 'in_review' ? { act: 'mark-done', cause: 'merged', why: 'Its PR is merged on GitHub and its task is still in review.' } : null) },
  { id: 'no-first-review', jam: 'no-first-review', owner: 'relay', step: 1, pr: 'open',
    check: (f, c) => (f.task.state === 'in_review' && f.review && f.review.owesFirst && !f.review.running ? { act: 'ask-review', cause: 'first', why: 'No review has read ' + short(c.head) + ' and none runs.' } : null) },
  { id: 'waits-on-state', jam: 'waits-on-state', owner: 'relay', step: 1, pr: 'open',
    check: (f, c) => {
      if (!(f.task.state === 'changes_requested' && merges(f, c.head) && f.ci === 'green' && ['CLEAN', 'BEHIND', 'HAS_HOOKS'].includes(f.pr.mergeStateStatus))) return null;
      if (f.locked && f.locked.length) return { act: 'list', list: true, why: 'Its review says merge and it is green, but it changes ' + f.locked.join(' and ') + ', which only a person merges.' };
      return { act: 'to-in-review', cause: 'merge', why: 'The review of ' + short(c.head) + ' says merge, CI is green and GitHub can merge it, but its task sits at changes requested.' };
    } },
  { id: 'news-untold', jam: 'news-untold', owner: 'relay', step: 1, pr: 'open',
    check: (f, c) => (waitsOn(f) && f.task.handedReason === 'news-untold' && c.noDev ? { act: 'bring-back', cause: 'news', why: 'Its task was handed over for review news its Dev never heard, and the Dev\'s session has ended.' } : null) },
  { id: 'stalled-gone', jam: 'dev-idle', owner: 'relay', step: 2, pr: 'open',
    check: (f, c) => (waitsOn(f) && f.task.handedReason === 'stalled' && c.noDev && f.restartsLeft ? { act: 'restart-dev', cause: 'stalled', why: 'Its task was handed over because nothing moved, its Dev\'s session has ended, and it has restarts left, so the Dev is brought back.' } : null) },
  { id: 'silent-ended', jam: 'silent-ended', owner: 'relay', step: 1, pr: 'open',
    check: (f) => (waitsOn(f) && f.task.handedReason === 'silent' && f.dev && f.dev.state === 'stuck' && f.dev.cause === 'silent' && f.turnEnded ? { act: 'mark-idle', cause: 'silent', why: 'Its Dev\'s session sent no hook, but its transcript shows its turn ended, so it is idle and the task goes back.' } : null) },
  { id: 'red-hold', jam: 'push-hold-red-ci', owner: 'relay', step: 1, pr: 'open',
    check: (f, c) => (f.dev && f.dev.state === 'idle' && f.hold && f.ci === 'red' && merges(f, c.head) ? { act: 'lift-hold', cause: 'red', why: 'CI is red on ' + short(c.head) + ' while the push hold stops its Dev\'s fix.' } : null) },
  { id: 'no-new-commit', jam: 'no-new-commit', owner: 'relay', step: 1, pr: 'open',
    check: (f, c) => {
      const a = f.answer, v = f.verdict;
      const fixes = !!v && v.posted && v.kind === 'fix' && v.commit === c.head;
      if (!(f.dev && f.task.state !== 'done' && f.dev.state === 'idle' && fixes && a && a.head === c.head && !a.limit && !(f.review && f.review.running) && a.answeredAt > a.reviewedAt)) return null;
      return { act: 'ask-same-review', cause: 'answer ' + a.answeredAt, why: 'Its Dev answered the review of ' + short(c.head) + ' with no new commit, and no review read the answer.' };
    } },
  { id: 'told-again', jam: 'dev-idle', owner: 'relay', step: 2, next: 4, pr: 'open',
    check: (f, c) => {
      const dev = f.dev, wait = f.devWait;
      if (!dev || !wait || !TELLS.includes(wait) || !(dev.toldAt && dev.toldAt > (dev.turnAt || 0))) return null;
      if (dev.state === 'waiting') return { act: 'list', list: true, why: 'Its Dev is at a question on screen, so the relay does not type into it.' };
      const onNote = dev.state === 'stuck' && dev.cause === 'told';
      if (dev.state !== 'idle' && !onNote) return null;
      const again = c.done['told-again ' + wait + ' ' + c.head];
      if (!onNote && !again) return { act: 'tell-again', cause: wait, since: dev.toldAt, why: 'Its Dev was told about the ' + wait + ' on ' + short(c.head) + ' and no turn began after.' };
      return { act: 'hand-over', cause: wait + ' over', since: onNote ? dev.toldAt : Math.max(dev.toldAt, Date.parse(again)), why: 'Its Dev was told twice about the ' + wait + ' on ' + short(c.head) + ' and no turn began after.' };
    } },
  { id: 'red-idle', jam: 'dev-idle', owner: 'relay', step: 2, next: 4, pr: 'open',
    check: (f, c) => {
      const dev = f.dev;
      if (!dev || dev.state !== 'idle' || f.ci !== 'red' || f.redSince == null) return null;
      const s = stepOf('red-idle', { since: Math.max(f.redSince, dev.since || 0), now: f.now });
      return s.step === 'person' ? { act: 'red-idle', cause: 'red idle', why: 'The pipeline of ' + short(c.head) + ' is red and its Dev has been idle for ' + Math.round(LIMITS.redIdleMs / 60000) + ' minutes.' } : null;
    } },
  { id: 'no-pr-gone', jam: 'dev-idle', owner: 'relay', step: 2, pr: 'none',
    check: (f) => {
      const { dev, tried } = f;
      if (!waitsOn(f) || f.task.handedReason !== 'stalled') return null;
      if (dev && dev.state !== 'gone') return null;
      if (tried && tried.boot === f.boot && f.now - tried.at < RETRY_NO_PR_MS) return null;
      if (!f.revivesLeft && !f.startsOver) return null;
      const how = f.revivesLeft ? 'Autopilot brings the Dev back' : 'its checkout has no work, so Autopilot starts the ticket over';
      return { act: 'back-to-building', cause: '', key: 'no-pr-gone ' + f.task.id, why: 'Its task has no PR, was handed over because nothing moved, and its Dev\'s session has ended, so it goes back to building and ' + how + '.' };
    } },
  { id: 'pr-create-refused', jam: 'pr-create-refused', owner: 'relay', step: 1, pr: 'none',
    check: (f) => {
      const d = f.denied;
      if (!d || !REFUSED_CREATE.test(String(d.command || '')) || !['building', 'changes_requested', 'waiting_on_you'].includes(f.task.state)) return null;
      if (f.dev && !['idle', 'gone'].includes(f.dev.state)) return null;
      return { act: 'open-pr', cause: String(d.at || ''), why: 'Auto mode refused its Dev\'s gh pr create and the Dev ended with no PR, so the relay opens the PR from the Dev\'s body file.' };
    } },
];

const ROW = Object.fromEntries(ROWS.map((r) => [r.id, r]));
const jamOf = (id) => (ROW[id] ? ROW[id].jam : 'other');
const wanted = (row, pr) => (row.pr === 'none' ? !pr : !!pr && pr.state === (row.pr === 'merged' ? 'MERGED' : 'OPEN'));

function nextMove(f, rows = ROWS) {
  if (!f.task) return null;
  const c = ctxOf(f);
  for (const row of rows) {
    if (!wanted(row, f.pr)) continue;
    const hit: Hit | null = row.check(f, c);
    if (!hit) continue;
    if (hit.list) return { row: row.id, act: 'list', key: row.id + ' list ' + c.head, why: hit.why };
    if (hit.since != null && f.now - hit.since < f.wait) return null;
    const key = hit.key || row.id + ' ' + (hit.cause || '') + ' ' + c.head;
    return c.done[key] ? null : { row: row.id, act: hit.act, key, why: hit.why };
  }
  return null;
}

export { nextMove, jamOf, ROWS, RETRY_NO_PR_MS };
