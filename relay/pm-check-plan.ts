// What the relay decides about a ticket from facts it read itself, before the PM is asked (a pure function, no
// clock and no reads; relay/pm-check-code.ts gathers the facts, relay/pm-check.ts and relay/autopilot.ts act on the answer).
// plan() answers one of:
//   { do: 'hold', answer, action, ids, why }   a clear answer: the relay holds the ticket with the evidence and the PM is not asked.
//                                              answer is not-needed (action close) or duplicate (action merge, ids the ticket to keep).
//                                              proposeOnly is true for a done twin: done work cannot hold new work, so the relay only proposes it to the
//                                              person, at every PM trust level, and never carries it out.
//   { do: 'ask-pm', facts }                    nothing clear: the PM is asked, and facts is one line of what the relay searched, for the brief.
// Done on main: a merged pull request names the ticket (a "Ticket: #id" line in its body, "id:" at the start of its title,
// or a closing keyword before #id), or a commit on main starts its subject with "id:". Only pull requests and commits dated
// after the ticket was filed count. Duplicate: relay/filing-plan.ts closeTo() (the title match of ticket filing, with a
// "(part N of M)" suffix cut) against the open and recently done tickets of the same repo, when the other ticket is older, or
// started or done, and neither waits for the other, and the new ticket's body does not name the other by number (a "Follow-up of N"
// is never merged into N, nor into any ticket the body names). Below the Hold rung the PM only advises, so nothing is held.
// A twin the PM already answered for this ticket (a pm-advice naming it with --of) is settled: it is never proposed again, and another twin still is.
// A read that failed (null) is said in the facts line, and never counts as an answer.
import { closeTo } from './filing-plan.ts';
import { oneLine } from './clean.ts';
import * as trust from './pm-trust.ts';

const HOLD_RUNG = trust.HOLD;
const RECENT_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
const CODE_OPEN = ['triage', 'ready', 'started'];
const escape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stripPart = (title) => String(title || '').replace(/\s*\(part \d+ of \d+\)\s*$/i, '');

function namesTicket(pr, id) {
  const n = escape(id);
  const title = new RegExp('^\\s*#?' + n + '\\s*:').test(pr.title || '');
  const line = new RegExp('^\\s*Ticket:\\s*#?' + n + '\\s*$', 'im').test(pr.body || '');
  const keyword = new RegExp('\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+#' + n + '\\b', 'i').test((pr.title || '') + '\n' + (pr.body || ''));
  return title || line || keyword;
}
const after = (at, since) => !since || !at || Date.parse(at) >= Date.parse(since);

function doneOnMain(ticket, merged, log) {
  const pr = (merged || []).find((p) => p.mergedAt && after(p.mergedAt, ticket.createdAt) && namesTicket(p, ticket.id));
  if (pr) return { how: 'PR #' + pr.number + ' merged ' + String(pr.mergedAt).slice(0, 10) + ' names ' + ticket.id + ': "' + oneLine(pr.title, 80) + '"' };
  const n = escape(ticket.id);
  const commit = (log || []).find((c) => after(c.at, ticket.createdAt) && new RegExp('^' + n + ':').test(c.subject || ''));
  return commit ? { how: 'commit ' + String(commit.sha).slice(0, 10) + ' on main: "' + oneLine(commit.subject, 80) + '"' } : null;
}

const namesByNumber = (body, id) => new RegExp('(?<![\\w.-])#?' + escape(id) + '(?![\\w-])').test(String(body || ''));

function twinOf(ticket, tickets, now, settled: string[] = []) {
  const mine = Object.assign({}, ticket, { title: stripPart(ticket.title) });
  let best = null;
  for (const t of tickets || []) {
    if (t.id === ticket.id || t.repo !== ticket.repo || settled.includes(t.id)) continue;
    const recent = t.status === 'done' && now - Date.parse(t.createdAt) <= RECENT_DAYS * DAY;
    if (!CODE_OPEN.includes(t.status) && !recent) continue;
    if ((ticket.blockedBy || []).includes(t.id) || (t.blockedBy || []).includes(ticket.id)) continue;
    const older = !ticket.createdAt || !t.createdAt || Date.parse(t.createdAt) < Date.parse(ticket.createdAt);
    if (namesByNumber(ticket.body, t.id)) continue;
    if (!older && t.status !== 'started' && t.status !== 'done') continue;
    const score = closeTo(mine, Object.assign({}, t, { title: stripPart(t.title) }));
    if (score !== null && (!best || score > best.score)) best = { score, t };
  }
  return best && best.t;
}

function plan({ ticket, rung, merged, log, tickets, now, settled = [] }: { ticket: any; rung: number; merged: any[] | null; log: any[] | null; tickets: any[]; now: number; settled?: string[] }) {
  const searched = merged === null && log === null ? 'The relay could not search merged pull requests or the log of main for ' + ticket.id + '.'
    : 'The relay searched ' + (merged === null ? 'no pull requests (the read failed)' : 'the merged pull requests') + ' and ' + (log === null ? 'no log of main (the read failed)' : 'the log of main') + ' for ' + ticket.id + ' ("Ticket: #' + ticket.id + '", "' + ticket.id + ':", closing keywords): nothing names it.';
  const twin = twinOf(ticket, tickets, now, settled);
  const done = doneOnMain(ticket, merged, log);
  if (rung >= HOLD_RUNG) {
    if (done) return { do: 'hold', answer: 'not-needed', action: 'close', ids: [], why: oneLine('Already on main, found by the relay with no PM turn: ' + done.how + '.', 400) };
    if (twin) return { do: 'hold', answer: 'duplicate', action: 'merge', ids: [twin.id], proposeOnly: twin.status === 'done', why: oneLine('Same work as ' + twin.id + ' (' + twin.status + '), found by the relay with no PM turn: "' + oneLine(twin.title, 80) + '" matches "' + oneLine(ticket.title, 80) + '".', 400) };
  }
  const facts = [done ? 'The relay found it may be done: ' + done.how + '.' : searched, twin ? 'Its title is close to ' + twin.id + ' (' + twin.status + '): "' + oneLine(twin.title, 80) + '".' : 'No open or recently done ticket has a close title.'].join(' ');
  return { do: 'ask-pm', facts };
}

export { plan, namesTicket, doneOnMain, twinOf, HOLD_RUNG, RECENT_DAYS };
