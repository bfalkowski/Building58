// The 14-day outcome post for a ticket with a Moves line (relay/moves-outcome.js), as plain functions the tests can
// give made-up tickets. due() names the done tickets whose Moves line names a number of the Improving card and that
// merged 14 to 28 days ago and have no post yet. The Moves line is read by movesOf, and kept or no change is decided
// by outcomes(), both of relay/manager-retro-plan.js. postText() is the words for the ticket and for #office.
// listOf() is the list of every improvement ticket and its outcome on the Metrics page.
// See docs/manual/how-it-works.html#metrics-moves.
'use strict';
const { oneLine } = require('./clean.js');
const retro = require('./manager-retro-plan.js');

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

const num = (id) => Number(String(id).replace(/\D/g, '')) || 0;

function listOf({ tickets, results }) {
  const out = [];
  for (const t of tickets || []) {
    const measure = t.status === 'rejected' ? null : retro.movesOf(t.body);
    if (!measure) continue;
    const r = (results || {})[t.id];
    out.push({ ticket: t.id, title: oneLine(t.title, 200), status: t.status, measure: measure.name, outcome: r ? (r.outcome === 'kept' || r.outcome === 'no change' ? r.outcome : 'no number') : 'not yet', was: r ? r.was : null, now: r ? r.now : null, unit: r ? r.unit : '', at: r ? r.at : null });
  }
  return out.sort((a, b) => num(b.ticket) - num(a.ticket));
}

module.exports = { DAY, WAIT_DAYS, GIVE_UP_DAYS, due, judge, postText, listOf };
