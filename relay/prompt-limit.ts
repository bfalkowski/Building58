// A permission prompt has a time limit (docs/constitution.md article 5, Autonomy 3). The room runs with no person in the
// loop, and a reviewer once sat 16 hours at a Bash permission prompt. When a session has waited at a permission prompt for
// the limit (setting promptLimitMinutes, 15 by default), the relay refuses the prompt with Escape and tells the session
// REFUSAL. The relay never approves a permission prompt: the only key it sends is Escape, and a test asserts that.
// The setting promptLimitOn (on by default) turns the rule off.
//
// A question (AskUserQuestion) has the same limit and the same settings. When a session has waited at one question for the
// limit, the relay presses Enter, which takes the first option (the session's own recommended one), and tells the session
// that no person answered and which option the relay took (ANSWERED). It does this only for one question with no multiple
// choice. A question whose text or options name a one-way door (a merge, a delete, a change of trust, a key: oneWay) is never
// answered: it stays, and Needs you shows it as kind one-way-door at high severity (relay/needs-you-plan.ts), which the push
// of relay/needs-alert.ts sends once. A question of several parts, or of multiple choice, stays as a plain question.
//
//   noteAsk(desk, ev) records a PreToolUse of AskUserQuestion as desk.ask { text, first, oneWay, single }; any other tool clears it
//   askDue(desk, now, { on, minutes }) -> true when the desk waited at an answerable question for the limit, not yet answered
//   answerFirst(desk, now, tell) writes Enter to the desk, and calls tell(ANSWERED + the option)
//   answerAll(desks, now, settings, answer) calls answer(desk) for each desk askDue
//
//   asksPermission(ev) -> true when a Notification hook event says the session waits at a permission prompt
//   due(desk, now, { on, minutes }) -> true when that desk has waited at a permission prompt for the limit, and the relay
//     has not refused this wait yet
//   noteWait(desk, ev, now) records a Notification that asks a question; a new kind of wait restarts the clock
//   refuse(desk, now, tell) writes Escape to the desk, and calls tell(REFUSAL)
//   A tool that ends (PostToolUse) or a person who answers (answeredAt) ends the wait.
//   refuseAll(desks, now, settings, refuse) calls refuse(desk) for each due desk and returns them
//   begin({ everyone, refuse }) looks every 30 s (RELAY_PROMPT_LIMIT_EVERY_MS) at every desk
//
// A desk is { state, waitKind, waitingAt, refusedAt, exited, stopped }. See relay/test/prompt-limit.test.ts.
import * as config from './config.ts';
import { oneLine } from './clean.ts';

const REFUSAL = 'No person is here. Do this another way, or stop and say what you could not do.';
const ESCAPE = '\x1b';
const ENTER = '\r';
const ANSWERED = 'No person answered in time, so the relay took your first option: ';
const ONE_WAY = /\b(merge[sd]?|delet\w*|remov\w*|drop\w*|destroy\w*|wipe\w*|force[- ]?push\w*|trust\w*|keys?|secrets?|tokens?|credentials?|passwords?|permissions?)\b/i;
const PERMISSION = /permission/i;
const EVERY = () => (Number(process.env.RELAY_PROMPT_LIMIT_EVERY_MS) > 0 ? Number(process.env.RELAY_PROMPT_LIMIT_EVERY_MS) : 30000);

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

function noteAsk(t, ev) {
  if (ev.agent_id) return;
  const qs = ev.tool_name === 'AskUserQuestion' && ev.tool_input && Array.isArray(ev.tool_input.questions) ? ev.tool_input.questions : null;
  if (!qs || !qs.length) { t.ask = null; return; }
  const q = qs[0] || {}, options = Array.isArray(q.options) ? q.options : [];
  const text = [q.question, q.header].concat(options.map((o) => (o && (o.label + ' ' + (o.description || ''))))).join(' ');
  const first = options[0] && options[0].label ? oneLine(options[0].label, 200) : '';
  t.ask = { text: oneLine(q.question, 300), first, oneWay: qs.some((x) => ONE_WAY.test(JSON.stringify(x))) || ONE_WAY.test(text), single: qs.length === 1 && !q.multiSelect && !!first };
}

function askDue(t, now, { on, minutes }) {
  if (!on || !(minutes > 0)) return false;
  if (!t || t.exited || t.stopped || t.state !== 'waiting' || t.waitKind !== 'question') return false;
  if (!t.ask || t.ask.oneWay || !t.ask.single) return false;
  if (!t.waitingAt || (t.refusedAt || 0) >= t.waitingAt || (t.answeredAt || 0) >= t.waitingAt) return false;
  return now - t.waitingAt >= minutes * 60 * 1000;
}

function answerFirst(t, now, tell) {
  t.refusedAt = now;
  t.io.write(ENTER);
  tell(ANSWERED + t.ask.first + '. Go on with it, or change it another way.');
}

function answerAll(desks, now, settings, answer) {
  const out = desks.filter((t) => askDue(t, now, settings));
  for (const t of out) answer(t);
  return out;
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

function begin({ everyone, refuse, answer }) {
  setInterval(() => {
    const settings = { on: !!config.get('promptLimitOn'), minutes: Number(config.get('promptLimitMinutes')) };
    try { refuseAll(everyone(), Date.now(), settings, (t) => refuse(t.channel, t)); } catch (e) { console.error('Could not refuse a permission prompt: ' + e.message); }
    try { answerAll(everyone(), Date.now(), settings, (t) => answer(t.channel, t)); } catch (e) { console.error('Could not answer a question: ' + e.message); }
  }, EVERY()).unref();
}

export { REFUSAL, ANSWERED, ESCAPE, ENTER, ONE_WAY, noteAsk, askDue, answerFirst, answerAll, asksPermission, due, noteWait, refuse, refuseAll, begin };
