// Which blockers of a ticket still hold it (docs/manual/settled-blockers.md). A blocker is settled when it is done, its
// code is on main, or it was rejected or set aside: a rejected ticket will never be done, so the ticket it blocked starts,
// and startNotes() names each rejected blocker so the ticket gets a note that says so. A blocker that is not on the
// Board is not settled. A follow-up part (a title with "part N") in Triage is approved by itself only once every blocker
// is settled (relay/auto-approve.ts). In an epic (relay/epic-plan.ts) a blocker merged to the epic branch is also settled for a ticket in
// the same epic, so the blocked sibling can start before the epic lands. For a ticket outside that epic it still has to be done on main.
// See relay/test/blockers.test.ts.
import { settledIn } from './epic-plan.ts';
const settled = (b) => b.status === 'done' || b.status === 'rejected' || !!b.codeOnMain;

function unsettled(ticket, all) {
  return (ticket.blockedBy || []).filter((id) => { const b = all.find((x) => x.id === id); return !b || !(settled(b) || settledIn(ticket, b)); });
}

function rejectedOf(ticket, all) {
  return (ticket.blockedBy || []).filter((id) => { const b = all.find((x) => x.id === id); return !!b && b.status === 'rejected' && !b.codeOnMain; });
}

const isFollowUpPart = (t) => (t.blockedBy || []).length > 0 && /\bpart \d+\b/i.test(String(t.title || ''));

function startNote(ticket, all) {
  const ids = rejectedOf(ticket, all);
  if (!ids.length) return null;
  return 'Blocked by ' + ids.join(', ') + ', which ' + (ids.length === 1 ? 'was' : 'were') + ' rejected or set aside, so ' + (ids.length === 1 ? 'it counts' : 'they count') + ' as settled and ' + ticket.id + ' started without ' + (ids.length === 1 ? 'it' : 'them') + '.';
}

export { settled, unsettled, rejectedOf, isFollowUpPart, startNote };
