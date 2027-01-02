// Approve Triage tickets by itself (setting autopilotApproveTriage, on by default, docs/constitution.md article 5).
// While Autopilot is on and not paused and the setting is on, each Autopilot pass moves the Triage tickets it may approve
// to Ready with the approval the person gives (approvedBy you), marked approvedVia auto, so the Board says "approved by
// itself" and the history shows it was automatic. refusal() is the one place that says no, and eligible() lists the
// tickets in Board order (high priority first, then the Board's place, oldest first). It never approves:
//   a ticket the PM could not approve whatever the kind list says (relay/pm-approve.ts: kind feature, a manager proposal, a ticket with a Goal line (the executive floor), a
//   text a session edited, a text that names the constitution, CLAUDE.md, a workflow, settings, trust, permissions or keys, a
//   proposal that waits), a follow-up part (a title with "part N" and blockers) while a blocker is not done, rejected or set
//   aside (relay/blockers.ts), a ticket with the hold mark, a standing ticket (Follow-ups, Hand checks, Constitution catch-up),
//   a ticket that was approved by itself once and sent back (autoApprovedAt), and a ticket whose text came from GitHub
//   from a login that is not in the logins given (the owner of the ticket repo and the App of the room). The PM check
//   before a start, the protected-file hand-over, Merges a day and Tickets at once all still apply. Tickets already
//   approved stay approved when the setting goes off. leftOut() lists the follow-up parts whose blockers are all settled and that a rule still
// leaves in Triage, each with the rule, and Autopilot's idle line names them (docs/manual/settled-blockers.md). See relay/test/auto-approve.test.ts.
import * as pmApprove from './pm-approve.ts';
import { boardOrder } from './ticket-order.ts';
import { isFollowUpPart, unsettled } from './blockers.ts';

const FROM_GITHUB = /^(.+) on GitHub$/;

function refusal(ticket, { logins, standing, all = [] }: { logins: string[]; standing: RegExp[]; all?: any[] }) {
  if (ticket.status !== 'triage') return ticket.id + ' is ' + ticket.status + ', not in Triage.';
  if (ticket.mark === 'hold') return ticket.id + ' is on hold.';
  if (ticket.autoApprovedAt) return ticket.id + ' was approved by itself once and sent back, so the person approves it.';
  if (standing.some((r) => r.test(String(ticket.title || '')))) return ticket.id + ' is a standing ticket, which the person approves.';
  const waits = isFollowUpPart(ticket) ? unsettled(ticket, all) : [];
  if (waits.length) return ticket.id + ' is a follow-up part and waits for ' + waits.join(', ') + ', so it is approved when each is done or set aside.';
  if (pmApprove.NEVER_KIND.includes(ticket.kind)) return 'The person approves every ticket of kind ' + ticket.kind + '.';
  const by = String(ticket.createdBy || '');
  if (by === 'GitHub') return ticket.id + ' came from GitHub with no login, so the person approves it.';
  const login = FROM_GITHUB.exec(by);
  if (login && !logins.map((l) => l.toLowerCase()).includes(login[1].toLowerCase())) return ticket.id + ' came from GitHub from ' + login[1] + ', who is not the owner of the repo or the App of the room, so the person approves it.';
  return pmApprove.neverText(ticket);
}

const eligible = (all, opts) => boardOrder(all.filter((t) => t.status === 'triage' && !refusal(t, { ...opts, all })));

function leftOut(all, opts) {
  return boardOrder(all.filter((t) => t.status === 'triage' && isFollowUpPart(t) && t.mark !== 'hold' && !unsettled(t, all).length)).map((t) => [t.id, refusal(t, { ...opts, all })]).filter(([, why]) => why);
}

export { refusal, eligible, leftOut };
