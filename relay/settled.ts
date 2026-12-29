// The settled event, for tests. With RELAY_TEST_SETTLED=1 the relay prints one line, "SETTLED <what>", on stdout
// when it finishes a step, so a test waits for that line and does not poll (R.settled in relay/test/helpers.ts).
// With it unset or any other value the relay prints nothing, which relay/test/settled.test.ts checks.
// The names so far: hook:<hook_event_name> (a hook was handled), typed:<terminal id> (text was written into that session), tick:autopilot (one Autopilot tick ended, with or without work), ticket-approval:kept:<ticket>, :undone:<ticket> or :failed:<ticket> (the GitHub ticket store wrote the hash of an approved text and read it back: it held, the text changed meanwhile and the approval was taken away, or a call failed). A step that finished before R.settled is called still counts, once.
import { oneLine } from './clean.ts';

const ON = process.env.RELAY_TEST_SETTLED === '1';
function settled(what: string): void {
  if (ON) process.stdout.write('SETTLED ' + oneLine(what, 100) + '\n');
}

export { settled };
