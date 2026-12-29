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
// A refusal already marked (refused.at equals denied.at) is not acted on twice. A Dev still in a turn, waiting, or gone is not idle.
import { oneLine } from './clean.ts';
const BUILDING = ['building', 'changes_requested'];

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
  if (f.covered) {
    return { act: 'tell', refused: { command, reason, at: d.at, handed: false }, text: 'Auto mode refused ' + what + '. Do not try it again or look for a way around it: the relay opens the PR from your body file, .pr-body.md, when your turn ends. Stop now.' };
  }
  return { act: 'hand', refused: { command, reason, at: d.at, handed: true, from: task.state }, why: 'Auto mode refused its Dev: ' + what + (reason ? ' (' + reason + ')' : '') + '. Open its session and run it yourself, allow it, or tell the Dev what to do.' };
}

export { moveOf, BUILDING };
