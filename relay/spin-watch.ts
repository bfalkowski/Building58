// Raises spinning for a session that repeats one call (relay/spin-plan.ts says when). The hook sends a hash of each
// call's input and of its result (relay/office-hook.ts), the relay keeps the last few calls of each session, and a
// stretch of the same failing call, or of the same call with the same result, raises the stuck kind spinning
// through stuck.raise(), once per session, for the Lead (relay/stuck.ts). It ends when the session makes a
// different call, or when its turn ends (Stop, a new prompt, the session's end). Calls of a subagent (agent_id)
// are kept apart from the session's. The relay never stops a session for this: the Lead reads it and tells it, or
// stops it and says why on the ticket.
import * as hooks from './hooks.ts';
import * as stuck from './stuck.ts';
import { noteCall, spinOf, keyOf, wordsOf } from './spin-plan.ts';

const calls = new Map<string, Record<string, any[]>>();
const idOf = (t) => 'session ' + t.id + ' spinning';
const ENDS = new Set(['Stop', 'StopFailure', 'SessionEnd', 'UserPromptSubmit']);

function note(channel, t, ev) {
  const name = ev && ev.hook_event_name;
  if (ENDS.has(name)) { calls.delete(t.id); stuck.clear(channel, idOf(t)); return; }
  if (name !== 'PostToolUse' && name !== 'PostToolUseFailure') return;
  const mine = calls.get(t.id) || {}, key = keyOf(ev);
  mine[key] = noteCall(mine[key] || [], ev);
  calls.set(t.id, mine);
  const spin = spinOf(mine[key]);
  if (spin) {
    const text = (t.who || t.name || 'A session') + ' is spinning: ' + wordsOf(spin) + ' Read it, then tell it what it keeps repeating, or stop it and say why on the ticket.';
    if (stuck.raise(channel, { kind: 'spinning', id: idOf(t), text }).fresh) console.log('Stuck, spinning: ' + text);
  }
  else if (!Object.values(mine).some((c) => spinOf(c))) stuck.clear(channel, idOf(t));
}

function begin() {
  hooks.hookSeen(note);
  hooks.sessionEnd((channel, t) => { calls.delete(t.id); stuck.clear(channel, idOf(t)); });
}

export { begin, note };
