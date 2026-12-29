// The 14-day outcome post for a ticket with a Moves line (relay/moves-outcome.ts), as plain functions the tests can
// give made-up tickets. due() names the done tickets whose Moves line names a number of the Improving card and that
// merged 14 to 28 days ago and have no post yet. The Moves line is read by movesOf, and kept or no change is decided
// by outcomes(), both of relay/manager-retro-plan.ts. postText() is the words for the ticket and for #office.
// listOf() is the list on the Metrics page, "Improvements and their outcomes": every ticket with a Moves line except a
// rejected one, newest first, with its number, title, the tile it should move and its outcome. The outcome is kept or
// no change (with the number for the week before the merge and the last week), no number (one of the two weeks had no
// number, so the post did not judge) or not yet (no post: the ticket has not merged 14 days ago, or merged more than 28
// days ago, which the room does not post for). The list is made from the tickets as they are now, so a ticket whose
// Moves line is removed leaves it.
import { oneLine, keepLines } from './clean.ts';
import * as retro from './manager-retro-plan.ts';

const DAY = 24 * 60 * 60 * 1000;
const WAIT_DAYS = 14;
const GIVE_UP_DAYS = 28;

function due({ tickets, merged, posted, now }) {
  const out = [];
  for (const m of merged || []) {
    const age = now - m.at;
    if (age < WAIT_DAYS * DAY || age >= GIVE_UP_DAYS * DAY || (posted || {})[m.ticket]) continue;
    const t = (tickets || []).find((x) => x.id === m.ticket);
    const measure = t && t.status === 'done' ? retro.movesOf(t.body) : null;
    if (measure) out.push({ ticket: t.id, title: t.title, measure: measure.key, at: m.at });
  }
  return out;
}

function judge(item, before, after) {
  const was = (before.find((m) => m.key === item.measure) || {}).now;
  const now = after.find((m) => m.key === item.measure);
  const got = retro.outcomes([{ ticket: item.ticket, measure: item.measure, was: was === undefined ? null : was, status: 'done' }], after);
  return { name: now ? now.name : item.measure, unit: now ? now.unit : '', was: was === undefined ? null : was, now: now ? now.now : null, outcome: got.length ? got[0].outcome : null };
}

function postText(item, r) {
  const head = 'Ticket ' + item.ticket + ' said it would move "' + r.name + '". It merged ' + WAIT_DAYS + ' days ago. ';
  if (!r.outcome) return oneLine(head + 'There is no number for one of the two weeks, so the room cannot say if it moved.', 400);
  return oneLine(head + 'The week before the merge: ' + r.was + r.unit + '. The last week: ' + r.now + r.unit + '. ' + (r.outcome === 'kept' ? 'Kept.' : 'No change.'), 400);
}

function filing(item, r, ticket) {
  const tried = keepLines(String((ticket && ticket.body) || '').split('\n').filter((l) => !/^\s*Moves:/i.test(l)).join('\n').trim(), 1500);
  const text = 'Ticket ' + item.ticket + ' ("' + oneLine(item.title || (ticket && ticket.title) || '', 200) + '") said it would move "' + r.name + '" and it merged ' + WAIT_DAYS + ' days ago. The week before the merge: ' + r.was + r.unit + '. The last week: ' + r.now + r.unit + '. The room judged that no change.\n\nWhat ticket ' + item.ticket + ' tried:\n' + tried + '\n\nFiled by the relay (relay/moves-outcome.ts). It waits in Triage: the person sets the priority and decides if it is worth another try.';
  return { title: oneLine('Ticket ' + item.ticket + ' did not move "' + r.name + '"', 200), text, repo: ticket && ticket.repo, base: ticket && ticket.base };
}

function listOf({ tickets, results }) {
  const out = [];
  for (const t of tickets || []) {
    const measure = t.status === 'rejected' ? null : retro.movesOf(t.body);
    if (!measure) continue;
    const r = (results || {})[t.id];
    out.push({ ticket: t.id, title: oneLine(t.title, 200), status: t.status, measure: measure.name, outcome: r ? (r.outcome === 'kept' || r.outcome === 'no change' ? r.outcome : 'no number') : 'not yet', was: r ? r.was : null, now: r ? r.now : null, unit: r ? r.unit : '', at: r ? r.at : null });
  }
  return out.reverse();
}

export { DAY, WAIT_DAYS, GIVE_UP_DAYS, due, judge, postText, filing, listOf };
