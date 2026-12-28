// A permission prompt has a time limit (docs/constitution.md article 5, Autonomy 3). The room runs with no person in the
// loop, and a reviewer once sat 16 hours at a Bash permission prompt. When a session has waited at a permission prompt for
// the limit (setting promptLimitMinutes, 15 by default), the relay refuses the prompt with Escape and tells the session
// REFUSAL. The relay never approves a permission prompt: the only key it sends is Escape, and a test asserts that.
// The setting promptLimitOn (on by default) turns the rule off. A question (AskUserQuestion) is not touched here.
//
//   asksPermission(ev) -> true when a Notification hook event says the session waits at a permission prompt
//   due(desk, now, { on, minutes }) -> true when that desk has waited at a permission prompt for the limit, and the relay
//     has not refused this wait yet
//   noteWait(desk, ev, now) records a Notification that asks a question; a new kind of wait restarts the clock
//   refuse(desk, now, tell) writes Escape to the desk, and calls tell(REFUSAL)
//   A tool that ends (PostToolUse) or a person who answers (answeredAt) ends the wait.
//   refuseAll(desks, now, settings, refuse) calls refuse(desk) for each due desk and returns them
//   begin({ channels, all, refuse }) looks every 30 s (RELAY_PROMPT_LIMIT_MS) at every desk of every channel
//
// A desk is { state, waitKind, waitingAt, refusedAt, exited, stopped }. See relay/test/prompt-limit.test.ts.
import * as config from './config.ts';

const REFUSAL = 'No person is here. Do this another way, or stop and say what you could not do.';
const ESCAPE = '\x1b';
const PERMISSION = /permission/i;
const EVERY = () => (Number(process.env.RELAY_PROMPT_LIMIT_MS) > 0 ? Number(process.env.RELAY_PROMPT_LIMIT_MS) : 30000);

const asksPermission = (ev) => (ev.notification_type ? ev.notification_type === 'permission_prompt' : PERMISSION.test(ev.message || ''));

function due(t, now, { on, minutes }) {
  if (!on || !(minutes > 0)) return false;
  if (!t || t.exited || t.stopped || t.state !== 'waiting' || t.waitKind !== 'permission') return false;
  if (!t.waitingAt || (t.refusedAt || 0) >= t.waitingAt || (t.answeredAt || 0) >= t.waitingAt) return false;
  return now - t.waitingAt >= minutes * 60 * 1000;
}

function noteWait(t, ev, now) {
  const kind = asksPermission(ev) ? 'permission' : 'question';
  if (t.state !== 'waiting' || t.waitKind !== kind) t.waitingAt = now;
  t.answeredAt = null; t.state = 'waiting'; t.message = ev.message || null; t.waitKind = kind;
}

function refuse(t, now, tell) {
  t.refusedAt = now;
  t.io.write(ESCAPE);
  tell(REFUSAL);
}

function refuseAll(desks, now, settings, refuse) {
  const out = desks.filter((t) => due(t, now, settings));
  for (const t of out) refuse(t);
  return out;
}

function begin({ channels, all, refuse }) {
  setInterval(() => {
    const settings = { on: !!config.get('promptLimitOn'), minutes: Number(config.get('promptLimitMinutes')) };
    for (const channel of channels()) {
      try { refuseAll(all(channel), Date.now(), settings, (t) => refuse(channel, t)); } catch (e) { console.error('Could not refuse a permission prompt on ' + channel + ': ' + e.message); }
    }
  }, EVERY()).unref();
}

export { REFUSAL, ESCAPE, asksPermission, due, noteWait, refuse, refuseAll, begin };
