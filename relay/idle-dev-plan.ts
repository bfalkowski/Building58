// An idle Dev with work left is told its next step once (ticket 2186 part 4). The PR watch (relay/pr-watch-plan.ts) already does this for a task
// with an open PR while Watch each open PR is on, so this covers only the rest: watch off, or no PR yet. relay/idle-dev.ts looks each 5 seconds.
//
//   moveOf({ task: { state, pr, told }, watch, dev: { live, since, turnAt, denied }, unpushed, now, waitMs }) -> null or { act: 'tell', key, cause, text }
//
//   push    the Dev is idle with commits its checkout has and the remote lacks (unpushed, a count): told to push, and to open the PR if none.
//   review  the task is at changes requested with a PR, the Dev has been idle for waitMs and has nothing unpushed: no push followed the review, so it is told
//           to fix the findings. The wait leaves the review's own message (relay/pr-comments.ts) to arrive first, so the Dev is not told twice at once.
//   nopr    the task is building with no PR and nothing unpushed, and the Dev has been idle for waitMs (15 minutes): told to push and open the PR,
//           or to say what stops it. Idle for less than that is not a fault.
// The key holds the task, the cause and the Dev's last turn (turnAt). A key already kept in task.told is not told again, so a second look says
// nothing until the Dev has taken a turn and ended it with the same work left. A Dev at work, waiting, gone or stuck is not idle. A task whose Dev
// was refused by auto mode (dev.denied, task.refused) is left to relay/refused.ts. A task with a PR is left to the watch while it is on.
const BUILDING = ['building', 'changes_requested'];
const plural = (n) => n + ' commit' + (n === 1 ? '' : 's');

function moveOf(f) {
  const { task, dev } = f;
  if (!task || !dev || dev.live !== 'idle' || !BUILDING.includes(task.state)) return null;
  if (dev.denied || task.refused) return null;
  if (task.pr && f.watch) return null;
  const unpushed = f.unpushed || 0;
  const hasPr = !!task.pr;
  let cause = null, text = '';
  if (unpushed > 0) {
    cause = 'push';
    text = 'Your checkout has ' + plural(unpushed) + ' that are not pushed. Run git push now' + (hasPr ? '.' : ', then open the pull request.') + ' Then stop.';
  } else if (task.state === 'changes_requested' && hasPr && dev.since != null && f.now - dev.since >= f.waitMs) {
    cause = 'review';
    text = 'The review of your PR asked for changes and nothing was pushed since. Fix each blocking and fix-now finding, push, and stop.';
  } else if (task.state === 'building' && !hasPr && dev.since != null && f.now - dev.since >= f.waitMs) {
    cause = 'nopr';
    text = 'Your turn ended with no PR and no commit left to push. If the work is done, push the branch and open the pull request. If something stops you, say what in one line.';
  }
  if (!cause) return null;
  const key = cause + ' ' + (dev.turnAt || 0);
  if (task.told === key) return null;
  return { act: 'tell', key, cause, text };
}

export { moveOf, BUILDING };
