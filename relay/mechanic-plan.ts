// The relay mechanic's plan: for one task with a PR, which known unstick fix the relay does now, if any
// (relay/mechanic.ts runs it). A plain function from facts to one move, with no side effects and no clock of
// its own, so the tests run it with a time they hand it. Each row is a fix a person made by hand from a
// known rule. The first row that holds wins, so one look does one thing for one task.
//
//   merged-not-done  the task is in review and its PR is merged on GitHub: mark it Done.
//   no-first-review  the PR is open in review, no review has read it, none runs: ask for the first review.
//   waits-on-state   the last review says merge at the head, CI is green, GitHub can merge it, and the task
//                    sits at changes_requested: move it to in_review, so Autopilot merges it.
//   news-untold      the task was handed over for review news its Dev never heard, and the Dev's session
//                    has ended: bring the Dev back and move the task to in_review.
//   stalled-gone     the task waits on the person with reason stalled (nothing moved for the stall time), its Dev's session
//                    has ended, and its Dev has restarts left (facts.restartsLeft, relay/dev-gone-plan.ts): bring the Dev
//                    back and move the task back, the same restart as Autopilot's own (1777). A Dev that still runs
//                    stays with the person: the stall has no known fix a rule can do, and Autopilot already brings the
//                    task back by itself when the Dev pushes or a review posts (autopilot-plan.ts handedStillHolds).
//                    A Dev with no restarts left stays with the person too: the restart limit is a hand-over rule.
//   no-pr-gone       a task with no PR waits on the person because nothing moved (autopilot.noPrHanded), its Dev's session has
//                    ended, and either Autopilot can still bring the Dev back (revives left) or the checkout has no work, so
//                    it starts the ticket over: move the task back to building, and Autopilot's own revive (reviveDev) or
//                    start over (startOver) does the rest. Looked at again only after a restart of the relay or 6 hours
//                    after the last try (nextNoPr). A running Dev, or no revives left with work in the checkout, stays with the person.
//   silent-ended     the task waits on the person with reason silent, its Dev's session still runs (stuck, silent),
//                    and the transcript or the screen shows its turn ended (facts.turnEnded, relay/turn-ended.ts):
//                    mark the session idle and move the task back to where it was.
//   red-hold         the Dev is idle, a push hold stops its push, and CI on the PR is red: lift the hold
//                    and tell the Dev to fix.
//   no-new-commit   the last review says fix at the head, the Dev is idle, no review runs, and the Dev answered
//                    (edited the PR description or posted a marked reply) after that review, with no new commit:
//                    ask for a follow-up review of the same commit, which counts against the review limit.
//                    Not when the limit is reached (the hand-over stays as today).
//   told-again       the Dev is idle, the PR waits on it (findings, conflict, red check), it was told and
//                    no turn began after (told for at least `wait`): tell it again once. After that, or
//                    when the session is stuck on the note, hand the PR to the person.
//
// The red-idle row (ticket 2087) is only in the rule table (relay/rule-table.ts). With the setting Run the mechanic from the rule table off, this plan has no such row: a red pipeline with an idle Dev gets no jam and no Needs you item.
// answeredAt(edited, items, mark) is when the Dev last answered a fix review: the later of the PR description's last edit and its own marked replies.
//
// A move has { row, act, key, why }. act is a verb the loop does, or 'list' when the row is not safe to act
// on: a file only a person merges, or a Dev at a question on screen. A listed item is only shown, as today.
// key is what the row did, by PR, head commit and cause. A row whose key is in facts.done is skipped, so each
// row acts at most once for each PR, head and cause (the loop keeps the keys in RELAY_MECHANIC_FILE).
// jamOf(row) is the jam kind the loop logs, by 'the relay', when it acts.
const ROWS = ['merged-not-done', 'no-first-review', 'waits-on-state', 'news-untold', 'stalled-gone', 'no-pr-gone', 'silent-ended', 'red-hold', 'no-new-commit', 'told-again'];
const JAM_OF = { 'merged-not-done': 'merged-not-done', 'no-first-review': 'no-first-review', 'waits-on-state': 'waits-on-state', 'news-untold': 'news-untold', 'stalled-gone': 'dev-idle', 'no-pr-gone': 'dev-idle', 'silent-ended': 'silent-ended', 'red-hold': 'push-hold-red-ci', 'no-new-commit': 'no-new-commit', 'told-again': 'dev-idle', 'pr-create-refused': 'pr-create-refused' };
const TELLS = ['conflict', 'red', 'fix'];
const jamOf = (row) => JAM_OF[row] || 'other';
const short = (sha) => String(sha || '').slice(0, 7);

function nextFix(f) {
  const { task, pr, ci, verdict, review, dev, locked, devWait } = f;
  const done = f.done || {};
  const head = (pr && pr.headRefOid) || '';
  const open = !!pr && pr.state === 'OPEN';
  const move = (row, act, cause, why) => {
    const key = row + ' ' + (cause || '') + ' ' + head;
    return done[key] ? null : { row, act, key, why };
  };
  const listed = (row, why) => ({ row, act: 'list', key: row + ' list ' + head, why });
  if (!task || !pr) return null;
  if (pr.state === 'MERGED' && task.state === 'in_review') return move('merged-not-done', 'mark-done', 'merged', 'Its PR is merged on GitHub and its task is still in review.');
  if (!open) return null;
  const noDev = !dev || dev.state === 'gone';
  const atQuestion = !!dev && dev.state === 'waiting';
  if (task.state === 'in_review' && review && review.owesFirst && !review.running) return move('no-first-review', 'ask-review', 'first', 'No review has read ' + short(head) + ' and none runs.');
  const merges = !!verdict && verdict.posted && verdict.kind === 'merge' && verdict.commit === head;
  if (task.state === 'changes_requested' && merges && ci === 'green' && ['CLEAN', 'BEHIND', 'HAS_HOOKS'].includes(pr.mergeStateStatus)) {
    if (locked && locked.length) return listed('waits-on-state', 'Its review says merge and it is green, but it changes ' + locked.join(' and ') + ', which only a person merges.');
    return move('waits-on-state', 'to-in-review', 'merge', 'The review of ' + short(head) + ' says merge, CI is green and GitHub can merge it, but its task sits at changes requested.');
  }
  if (task.state === 'waiting_on_you' && task.handedReason === 'news-untold' && noDev) return move('news-untold', 'bring-back', 'news', 'Its task was handed over for review news its Dev never heard, and the Dev\'s session has ended.');
  if (task.state === 'waiting_on_you' && task.handedReason === 'stalled' && noDev && f.restartsLeft) return move('stalled-gone', 'restart-dev', 'stalled', 'Its task was handed over because nothing moved, its Dev\'s session has ended, and it has restarts left, so the Dev is brought back.');
  if (task.state === 'waiting_on_you' && task.handedReason === 'silent' && dev && dev.state === 'stuck' && dev.cause === 'silent' && f.turnEnded) return move('silent-ended', 'mark-idle', 'silent', 'Its Dev\'s session sent no hook, but its transcript shows its turn ended, so it is idle and the task goes back.');
  if (!dev) return null;
  if (dev.state === 'idle' && f.hold && ci === 'red' && merges) return move('red-hold', 'lift-hold', 'red', 'CI is red on ' + short(head) + ' while the push hold stops its Dev\'s fix.');
  const ans = f.answer;
  const fixes = !!verdict && verdict.posted && verdict.kind === 'fix' && verdict.commit === head;
  if (task.state !== 'done' && dev.state === 'idle' && fixes && ans && ans.head === head && !ans.limit && !(review && review.running) && ans.answeredAt > ans.reviewedAt) {
    return move('no-new-commit', 'ask-same-review', 'answer ' + ans.answeredAt, 'Its Dev answered the review of ' + short(head) + ' with no new commit, and no review read the answer.');
  }
  const told = !!dev.toldAt && dev.toldAt > (dev.turnAt || 0);
  if (devWait && TELLS.includes(devWait) && told) {
    if (atQuestion) return listed('told-again', 'Its Dev is at a question on screen, so the relay does not type into it.');
    const stuckOnNote = dev.state === 'stuck' && dev.cause === 'told';
    if (dev.state !== 'idle' && !stuckOnNote) return null;
    if (f.now - dev.toldAt < f.wait) return null;
    const again = 'told-again ' + devWait + ' ' + head;
    if (!stuckOnNote && !done[again]) return move('told-again', 'tell-again', devWait, 'Its Dev was told about the ' + devWait + ' on ' + short(head) + ' and no turn began after.');
    if (!stuckOnNote && f.now - Date.parse(done[again]) < f.wait) return null;
    return move('told-again', 'hand-over', devWait + ' over', 'Its Dev was told twice about the ' + devWait + ' on ' + short(head) + ' and no turn began after.');
  }
  return null;
}

const NO_PR_RETRY_MS = 6 * 60 * 60 * 1000;
function nextNoPr(f) {
  const { task, dev, tried } = f;
  if (!task || task.state !== 'waiting_on_you' || task.handedReason !== 'stalled') return null;
  if (dev && dev.state !== 'gone') return null;
  if (tried && tried.boot === f.boot && f.now - tried.at < NO_PR_RETRY_MS) return null;
  if (!f.revivesLeft && !f.startsOver) return null;
  const how = f.revivesLeft ? 'Autopilot brings the Dev back' : 'its checkout has no work, so Autopilot starts the ticket over';
  return { row: 'no-pr-gone', act: 'back-to-building', key: 'no-pr-gone ' + task.id, why: 'Its task has no PR, was handed over because nothing moved, and its Dev\'s session has ended, so it goes back to building and ' + how + '.' };
}

function answeredAt(edited, items, mark) {
  let at = edited || 0;
  for (const i of items || []) if (i.self && String(i.body).startsWith(mark) && (i.at || 0) > at) at = i.at;
  return at;
}

export { answeredAt, nextNoPr, NO_PR_RETRY_MS, nextFix, jamOf, ROWS };
