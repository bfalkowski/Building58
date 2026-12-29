// A Dev refused by auto mode (ticket 2276 part 2, cause B). relay/terminal.ts keeps t.denied from the PermissionDenied event until the
// session's next prompt, so a Dev told to carry on hides it, and its task sat in building with an idle Dev. relay/refused.ts looks each
// 5 seconds and runs moveOf for each task that is building or at changes requested.
//
//   moveOf({ task: { state, pr, refused }, dev: { live, denied, turnAt }, covered }) -> null or { act, ... }
//   hand   the Dev is idle (relay/liveness.ts) and its last refusal (denied.at) is new: the task keeps refused { command, reason, at, handed: true }
//          and goes to Waiting on you, so Needs you shows one item with the command and the reason (the task's note). { refused, why }.
//   tell   the same, but covered (a rule-table row, relay/rule-table.ts pr-create-refused: the relay opens the PR): the task keeps
//          refused with handed false, the Dev is told once to stop, and nothing goes on Needs you. { refused, text }.
//   drop   the task has a PR: the mark goes and the task keeps its state.
//   clear  the task was handed and the Dev has since begun a turn (turnAt after the refusal) and ended it with no refusal: the mark goes and
//          the task goes back to the state it was handed from (refused.from).
//   retry  (ticket 2355) the Dev's turn ended on a refusal after the PR hook (relay/pr-gate.ts) held its gh pr create and it did no review
//          (dev.held { text } is the hold's own line): the Dev is sent that line once more with "push and gh pr create as separate commands",
//          the task stays in building, and the mark keeps retried: true with handed false. A new refusal after that is handed over.
// A refusal already marked (refused.at equals denied.at) is not acted on twice. A Dev still in a turn, waiting, or gone is not idle.
//
// A reviewer refused by auto mode (ticket 2289): reviewerMoveOf({ rec: { head, refused }, reviewer: { live, denied, posted } }) -> null or { act, refused, why }.
// The review record keeps refused { head, count, at, command, reason }, counted for the head the reviewer reads.
//   restart  the first refusal on this head (or the first on a new head, which starts the count over): the reviewer is stopped and a fresh
//            review of the same head is queued, without a new count. So is the second, when its command is ticket.ts verdict (ticket 2355):
//            the mark keeps alone: true, and the fresh reviewer's brief says to run the verdict command as a line of its own, then post.
//   hand     the second refusal at any other command, or the third on the same head: the reviewer is stopped, the PR's automatic review is
//            marked failed with the command and the reason (the mark keeps done: true), and Needs you shows one item. A refusal after that,
//            and a refusal already marked (same at), do nothing.
// A reviewer that has posted, or is not idle, is left alone.
import { oneLine } from './clean.ts';
const BUILDING = ['building', 'changes_requested'];
const VERDICT_CMD = /\bticket\.ts\s+verdict\b/;

function moveOf(f) {
  const { task, dev } = f;
  if (!task || !dev) return null;
  const mark = task.refused;
  if (mark && task.pr) return { act: 'drop' };
  if (mark && mark.handed && task.state === 'waiting_on_you') {
    return dev.live === 'idle' && !dev.denied && dev.turnAt > mark.at ? { act: 'clear' } : null;
  }
  if (!BUILDING.includes(task.state) || dev.live !== 'idle' || !dev.denied || task.pr) return null;
  const d = dev.denied;
  if (mark && mark.at === d.at) return null;
  const command = oneLine(d.command, 200), reason = oneLine(d.reason, 200);
  const what = command || 'a ' + (oneLine(d.tool, 40) || 'tool') + ' call';
  const retried = !!(mark && mark.retried);
  if (dev.held && !f.covered && !retried) {
    return { act: 'retry', refused: { command, reason, at: d.at, handed: false, retried: true }, text: 'Auto mode refused ' + what + ' after the PR hook held your gh pr create and you did no review. ' + oneLine(dev.held.text, 400) + ' Do the review for real: read the diff, write your findings or "no findings". Never edit the Skills run line. Then run git push, and then gh pr create, as separate commands.' };
  }
  if (f.covered) {
    return { act: 'tell', refused: { command, reason, at: d.at, handed: false }, text: 'Auto mode refused ' + what + '. Do not try it again or look for a way around it: the relay opens the PR from your body file, .pr-body.md, when your turn ends. Stop now.' };
  }
  return { act: 'hand', refused: { command, reason, at: d.at, handed: true, from: task.state }, why: 'Auto mode refused its Dev: ' + what + (reason ? ' (' + reason + ')' : '') + '. Open its session and run it yourself, allow it, or tell the Dev what to do.' };
}

function reviewerMoveOf(f) {
  const { rec, reviewer } = f;
  if (!rec || !rec.head || !reviewer || reviewer.posted || reviewer.live !== 'idle' || !reviewer.denied) return null;
  const d = reviewer.denied, mark = rec.refused;
  if (mark && mark.at === d.at) return null;
  const same = !!mark && mark.head === rec.head;
  if (same && (mark.done || (mark.count >= 2 && !mark.alone))) return null;
  const command = oneLine(d.command, 200), reason = oneLine(d.reason, 200);
  const refused: Record<string, any> = { head: rec.head, count: same ? mark.count + 1 : 1, at: d.at, command, reason };
  if (refused.count === 1) return { act: 'restart', refused };
  if (refused.count === 2 && VERDICT_CMD.test(command)) return { act: 'restart', refused: { ...refused, alone: true } };
  refused.done = true;
  const what = command || 'a ' + (oneLine(d.tool, 40) || 'tool') + ' call';
  return { act: 'hand', refused, why: 'Auto mode refused its reviewer twice on this commit: ' + what + (reason ? ' (' + reason + ')' : '') + '. Run it yourself, allow it, or review the PR yourself with Get a review.' };
}

export { moveOf, reviewerMoveOf, BUILDING };
