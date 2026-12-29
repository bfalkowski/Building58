// Start by assignee (ticket 2197, part 1). A person who assigns a Jira ticket of the room's project to the room's user
// (setting RELAY_JIRA_ROOM_USER, an account id, empty by default, which turns this off) gives the approval a person
// gives: the room moves the ticket from Triage to Ready with approvedBy you, approvedVia assignee, and a note that says
// who assigned it and when. decide(issue, { room, me }) says { start: { by, at } } or { skip: why } and acts on nothing.
// The limits are the PM's never-list (kind feature, and neverText in relay/pm-approve.ts: a ticket that names docs/constitution.md,
// CLAUDE.md, .github/workflows, settings, trust, permissions or keys, a manager proposal, text a session edited): such a
// ticket stays in Triage and gets a note once. It is also never started when the one who assigned it is the room's own
// account (me, the account of the API token, or the room user itself), or when the assignee is no longer the room user.
// run({ store, project, changes, room, me, busy, approved }) reads the changes (relay/jira-changes.ts) and acts on each; it returns the ids
// started. busy(ticket) true (a start is under way or a task holds it) skips the ticket; approved(ticket) runs after the move. Tests: relay/test/jira-changes.test.ts.
import { neverText, NEVER_KIND } from './pm-approve.ts';
import { oneLine } from './clean.ts';

const APPROVED = 'Approved: ';
const HELD = 'Assigned to the room user by ';

function decide(issue, { room, me }) {
  if (!room) return { skip: 'No room user is set.' };
  if (issue.assignee !== room) return { skip: 'Not assigned to the room user.' };
  const given = [...issue.history].reverse().find((h) => h.to === room);
  if (!given || !given.by) return { skip: 'Jira does not say who assigned it.' };
  if (given.by === me || given.by === room) return { skip: 'The room assigned it to itself.' };
  return { start: { by: given.by, name: given.name || given.by, at: given.at } };
}

async function run({ store, project, changes, room, me, busy, approved }: { store: any; project: string; changes: { look: () => Promise<any[]>; fail: Function }; room: string; me: string; busy?: Function; approved?: Function }) {
  const started: string[] = [];
  if (!room) return started;
  let error: any = null;
  for (const issue of await changes.look()) {
    try { await act(issue); } catch (e) { changes.fail(issue); error = error || e; }
  }
  if (error) throw error;
  return started;

  async function act(issue) {
    const plan: any = decide(issue, { room, me });
    if (!plan.start) return;
    const ticket = await store.get(project, issue.key);
    if (!ticket || ticket.status !== 'triage' || (ticket.notes || []).some((n) => n.text.startsWith(APPROVED))) return;
    const who = oneLine(plan.start.name, 80), when = plan.start.at;
    if (busy && busy(ticket)) return;
    const never = NEVER_KIND.includes(ticket.kind) ? 'The person approves every ticket of kind ' + ticket.kind + '.' : neverText(ticket);
    if (never) {
      if ((ticket.notes || []).some((n) => n.text.startsWith(HELD))) return;
      await store.addNote(project, ticket.id, { by: 'Relay', text: HELD + who + ' on ' + when + ', but it stays in Triage. ' + never });
      return;
    }
    await store.update(project, ticket.id, { status: 'ready', approvedBy: 'you', approvedVia: 'assignee' }, { person: true });
    await store.addNote(project, ticket.id, { by: 'Relay', text: APPROVED + who + ' assigned it to the room user on ' + when + '. That counts as the person\'s approval, so it is Ready.' });
    if (approved) approved(ticket);
    started.push(ticket.id);
  }
}

export { decide, run };
