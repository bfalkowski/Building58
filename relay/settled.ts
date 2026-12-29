// The settled event, for tests. With RELAY_TEST_SETTLED=1 the relay prints one line, "SETTLED <what>", on stdout
// when it finishes a step, so a test waits for that line and does not poll (R.settled in relay/test/helpers.ts).
// With it unset or any other value the relay prints nothing, which relay/test/settled.test.ts checks.
// The names so far: hook:<hook_event_name> (a hook was handled), typed:<terminal id> (text was written into that session), tick:autopilot (one Autopilot tick ended, with or without work), tick:pr-watch (one look of the PR watch at every open task PR ended; none while it is off or gh is paused), tick:mechanic (one look of the mechanic at every open PR ended; none while it is off or gh is paused), sent:<terminal id> (the relay typed text into that session and pressed Enter, as for a brief or a refresh), refresh:<terminal id>:end (a refresh of the Lead or the PM ended, whatever the reason), refresh:<terminal id>:wait (a refresh looked at the session and typed nothing yet), refresh:<terminal id>:stale (the typing timer of a refresh that was stopped or replaced saw that and typed nothing), delivered:<terminal id> (a saved message that waits for a turn, as a first brief does, landed because a turn began after it was typed), seat:pm (the PM's seat started it), redraw:<terminal id> (the relay asked a session with no prompt on its screen to draw it again), flake:sweep (one pass of the flaky-test rerun ended), flake:seen-not-red (the rerun's head showed a run that was not red), ticket:cleaned:<ticket id> (the ticket of a cleaned task has been moved to Done, or left as it was), ticket-approval:kept:<ticket>, :undone:<ticket> or :failed:<ticket> (the GitHub ticket store wrote the hash of an approved text and read it back: it held, the text changed meanwhile and the approval was taken away, or a call failed). A test that waits on these also sets RELAY_SCREEN_QUIET_MS and RELAY_ENTER_SETTLES_MS (the quiet the relay wants before it types, 1500 and 3000 by default) so it needs no sleep. A step that finished before R.settled is called still counts, once.
import { oneLine } from './clean.ts';

const ON = process.env.RELAY_TEST_SETTLED === '1';
function settled(what: string): void {
  if (ON) process.stdout.write('SETTLED ' + oneLine(what, 100) + '\n');
}

export { settled };
