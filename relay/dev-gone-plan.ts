// What the relay does when the Dev of a task is gone and no person stopped it (a plain function, no side effects, so tests need no relay).
// A task with no PR, no commit beyond its base and no uncommitted file has nothing to continue: its ticket goes back to Ready at the front of its priority,
// its task ends, and Autopilot starts the ticket fresh (act ready), at most MAX_RESTARTS times for each ticket (fresh counts them). With work but no PR the old revive goes on (act revive).
// A task with a PR gets a new Dev on the same branch and checkout, at most MAX_RESTARTS times for each task (act bring-back), and the first prompt holds
// the PR, the last review's findings and the reason it stopped (restartText). After that it goes to the person with every reason (act hand-over, handOverWhy).
const MAX_RESTARTS = 2;
type Facts = { pr: boolean; commits: number | null; dirty: boolean | null; restarts: { reason: string }[]; fresh?: number };
function step({ pr, commits, dirty, restarts, fresh = 0 }: Facts) {
  if (!pr) return commits === 0 && dirty === false && fresh < MAX_RESTARTS ? { act: 'ready' } : { act: 'revive' };
  return restarts.length < MAX_RESTARTS ? { act: 'bring-back', n: restarts.length + 1 } : { act: 'hand-over' };
}
const reasonsOf = (restarts) => restarts.map((r, i) => (i === 0 ? 'First' : 'Second') + ': ' + String(r.reason).replace(/[.\s]+$/, '') + '.').join(' ');
const handOverWhy = (restarts, now) => 'Its Dev was brought back ' + restarts.length + ' times and is not running again. ' + reasonsOf(restarts) + (now ? ' Now: ' + String(now).replace(/[.\s]+$/, '') + '.' : '');
const restartText = ({ pr, review, reason, n }) => 'Autopilot brought you back, for the ' + (n === 1 ? 'first' : 'second') + ' time: your session ended and your PR ' + pr + ' is not done. Why it stopped: ' + String(reason).replace(/[.\s]+$/, '') + '. ' +
  (review ? 'The last review says: ' + review + ' Read its findings, fix each one that is blocking or fix now in this PR, and push. ' : 'No review is posted yet. ') + 'Go on from where you stopped: run gh pr view ' + pr + ' and gh pr checks ' + pr + ' first.';
export { MAX_RESTARTS, step, handOverWhy, restartText, reasonsOf };
