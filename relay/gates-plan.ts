// The digest for the gates, the places where work stops for the person (ticket 1943, part 1 of epic 1931). A plain function with no
// side effects, so the tests run it without a relay. relay/gates.ts keeps the state and sends.
//
//   gatesOf(items, channel) -> [{ id, kind, line, short, link, answers }]   the items of Needs you that are gates, in the order Needs you shows them.
//   A gate is an epic item (the landing PR of an epic, or a conflict or a red run on its branch, relay/epic-plan.ts), a merge item (an open PR that only the person may merge, such as one that changes a protected file), a triage or
//   triage-full item (tickets in Triage that wait for approval), a workflow-push item (a workflow commit the room's App cannot push), a
//   ticket-changed item (a ticket the person approved that changed on GitHub: approve the new text or reject it, a decision a ticket asks
//   for) or a rollback-signal item (a risky change that landed and may need a rollback). Each one waits on the person.
//   A gate may name a safe default (defaultOf): ticket-changed parks its ticket, so Autopilot goes on with the next one. Every other gate has none
//   and keeps reminding, and is never dropped until the person answers it.
//   defaultsOf({ gates, state, now, limitMs }) -> { state, run: [gate] }   state.openAt maps a gate id to when it first showed, state.ran lists the
//   ids whose default ran. A default runs once, when now reaches openAt + limitMs, never before; a gate that left the list is forgotten; limitMs 0 runs none.
//   defaultRan(state, id) is what the caller applies when the default went through, so it does not run again.
//   planOf({ gates, state, now, collectMs, remindMs }) -> { state, send: { gates } | null }
//   state    { newAt, sentAt, sentIds, retryAt }: newAt is when a gate not in the last digest first showed, sentAt when the last digest went,
//            sentIds the gates that digest named (a gate that left the list is forgotten, so one that comes back is new), retryAt when a digest
//            that failed may go again.
//   One digest at a time, never one message for each gate. It goes collectMs after the first gate opens, so a second gate that opens inside
//   that time joins it; again collectMs after a gate opens that the last digest did not name; and as a reminder remindMs after the last
//   digest while any gate is open (0 sends no reminder). A gate the person answered is not on the list, so it is not in the next digest.
//   sent(state, gates, now) is what the caller applies when the push went, failed(state, now, waitMs) when it did not.
//   A merge gate whose PR holds the slot for a merge by the person (relay/person-slot-plan.ts) and is green and up to date is ready: its line says so, and
//   a ready gate the last digest did not name sends a digest at once, without the collect time, since the slot is short. gatesOf takes the set of ready PR links for it.
//   digestOf(gates, link) -> { title, body, click }: "waits on you for 3 things", then one short line for each gate, cut to the push's size.
import { readyLine } from './person-slot-plan.ts';
const GATE_KINDS = ['merge', 'triage-full', 'triage', 'workflow-push', 'ticket-changed', 'rollback-signal', 'epic'];
const DEFAULTS = { 'ticket-changed': 'park' };
const ANSWERS = {
  merge: ['merge the PR', 'close the PR', 'dismiss'],
  triage: ['approve', 'ask the PM to change it', 'dismiss'],
  'triage-full': ['approve', 'ask the PM to change it', 'dismiss'],
  'workflow-push': ['push it yourself', 'dismiss'],
  'ticket-changed': ['approve the new text', 'reject the ticket', 'dismiss'],
  'rollback-signal': ['roll back', 'keep the change', 'dismiss'],
  epic: ['merge the landing PR', 'fix the epic branch', 'dismiss']
};
const numberOf = (pr) => '#' + String(pr || '').split('/').pop();

function shortOf(i) {
  if (i.kind === 'merge') return 'Merge PR ' + numberOf(i.pr);
  if (i.kind === 'workflow-push') return 'Push a workflow commit' + (i.pr ? ' for PR ' + numberOf(i.pr) : '');
  if (i.kind === 'ticket-changed') return 'Decide ticket ' + (i.ticket || '') + ' that changed on GitHub';
  if (i.kind === 'rollback-signal') return 'Decide on a rollback' + (i.pr ? ' of PR ' + numberOf(i.pr) : '');
  if (i.kind === 'epic') return 'Look at an epic';
  return 'Approve tickets in Triage';
}

const defaultOf = (kind) => DEFAULTS[kind] || null;

function gatesOf(items, channel, readyPrs: Set<string> = new Set()) {
  const out = [];
  for (const i of items || []) {
    if (!i || !i.id || !GATE_KINDS.includes(i.kind)) continue;
    const ready = i.kind === 'merge' && !!i.pr && readyPrs.has(i.pr);
    out.push({ id: channel + ' ' + i.id, channel, item: i.id, kind: i.kind, line: i.line, short: ready ? readyLine(i.pr) : shortOf(i), ready, link: i.link || {}, pr: i.pr || null, answers: ANSWERS[i.kind], ticket: i.ticket || null, default: defaultOf(i.kind) });
  }
  return out;
}

const fresh = () => ({ newAt: null, sentAt: null, sentIds: [], readyIds: [], retryAt: null });

function planOf({ gates, state, now, collectMs, remindMs }) {
  const was = { ...fresh(), ...(state || {}) };
  const ids = (gates || []).map((g) => g.id);
  if (!ids.length) return { state: fresh(), send: null };
  const sentIds = was.sentIds.filter((id) => ids.includes(id));
  const grown = ids.some((id) => !sentIds.includes(id));
  const next = { ...was, sentIds, newAt: grown ? (was.newAt === null ? now : was.newAt) : null };
  const readyIds = (was.readyIds || []).filter((id) => (gates || []).some((g) => g.id === id && g.ready));
  const readyNew = (gates || []).some((g) => g.ready && !readyIds.includes(g.id));
  next.readyIds = readyIds;
  const newDue = readyNew || (next.newAt !== null && now >= next.newAt + collectMs);
  const remindDue = remindMs > 0 && next.sentAt !== null && !grown && now >= next.sentAt + remindMs;
  const blocked = next.retryAt !== null && now < next.retryAt;
  return { state: next, send: (newDue || remindDue) && !blocked ? { gates } : null };
}

const sent = (state, gates, now) => ({ newAt: null, sentAt: now, sentIds: gates.map((g) => g.id), readyIds: gates.filter((g) => g.ready).map((g) => g.id), retryAt: null });
const failed = (state, now, waitMs) => ({ ...state, retryAt: now + waitMs });

function defaultsOf({ gates, state, now, limitMs }) {
  const was = state || {};
  const open = (gates || []).filter((g) => g.default);
  const openAt = {}, ran = (was.ran || []).filter((id) => open.some((g) => g.id === id));
  for (const g of open) openAt[g.id] = (was.openAt || {})[g.id] ?? now;
  const run = limitMs > 0 ? open.filter((g) => !ran.includes(g.id) && now >= openAt[g.id] + limitMs) : [];
  return { state: { openAt, ran }, run };
}
const defaultRan = (state, id) => ({ ...state, ran: [...state.ran, id] });

function digestOf(gates, link) {
  const n = gates.length;
  return { title: 'waits on you for ' + n + (n === 1 ? ' thing' : ' things'), body: gates.map((g) => g.short).join('; '), click: link };
}

export { gatesOf, defaultsOf, defaultRan, defaultOf, planOf, sent, failed, digestOf, shortOf, fresh, GATE_KINDS };
