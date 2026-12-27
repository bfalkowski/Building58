// The digest for the gates, the places where work stops for the person (ticket 1943, part 1 of epic 1931). A plain function with no
// side effects, so the tests run it without a relay. relay/gates.ts keeps the state and sends.
//
//   gatesOf(items, channel) -> [{ id, kind, line, short, link, answers }]   the items of Needs you that are gates, in the order Needs you shows them.
//   A gate is a merge item (an open PR that only the person may merge, such as one that changes a protected file) or a triage or
//   triage-full item (tickets in Triage that wait for approval). Each one waits on the person, with no safe default yet, so it keeps reminding.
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
const GATE_KINDS = ['merge', 'triage-full', 'triage'];
const ANSWERS = {
  merge: ['merge the PR', 'close the PR', 'dismiss'],
  triage: ['approve', 'ask the PM to change it', 'dismiss'],
  'triage-full': ['approve', 'ask the PM to change it', 'dismiss']
};
const numberOf = (pr) => '#' + String(pr || '').split('/').pop();

function shortOf(i) {
  if (i.kind === 'merge') return 'Merge PR ' + numberOf(i.pr);
  return 'Approve tickets in Triage';
}

function gatesOf(items, channel, readyPrs: Set<string> = new Set()) {
  const out = [];
  for (const i of items || []) {
    if (!i || !i.id || !GATE_KINDS.includes(i.kind)) continue;
    const ready = i.kind === 'merge' && !!i.pr && readyPrs.has(i.pr);
    out.push({ id: channel + ' ' + i.id, channel, item: i.id, kind: i.kind, line: i.line, short: ready ? readyLine(i.pr) : shortOf(i), ready, link: i.link || {}, pr: i.pr || null, answers: ANSWERS[i.kind] });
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

function digestOf(gates, link) {
  const n = gates.length;
  return { title: 'waits on you for ' + n + (n === 1 ? ' thing' : ' things'), body: gates.map((g) => g.short).join('; '), click: link };
}

export { gatesOf, planOf, sent, failed, digestOf, shortOf, fresh, GATE_KINDS };
