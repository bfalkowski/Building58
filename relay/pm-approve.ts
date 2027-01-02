// The PM may approve: the kinds of ticket the person lists in The PM may approve (setting pmMayApprove, empty by
// default, docs/constitution.md article 5). While a kind is listed, the PM may move a ticket of that kind from Triage
// to Ready through POST /tickets/{id}/pm-approve, which is the approval the person gives (approvedBy you), marked
// approvedVia PM so the Board says "approved by the PM". refusal() is the one place that says no. The never-list
// stays the person's whatever the setting says: kind feature, a manager proposal, a ticket with a body line Goal: G<n> (the executive floor, relay/goal-plan.ts), and a ticket whose title or body
// names the constitution, CLAUDE.md, a workflow, settings, trust, permissions or keys, and a ticket whose title or body a
// session edited after it was filed (textEditedByAgent, set by the edit route), so no edit can clear the never-list.
import * as config from './config.ts';

const NEVER_KIND = ['feature'];
const NEVER_NAMES = /docs\/constitution\.md|CLAUDE\.md|\.github\/workflows|\bsettings?\b|\btrust\b|\bpermissions?\b|\bkeys?\b/i;
const GOAL_LINE = /^Goal: (G\d+)[ \t]*$/m;
const kindsOf = (value) => String(value || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
const listed = () => kindsOf(config.get('pmMayApprove'));

function neverText(ticket) {
  if (ticket.createdBy === 'Manager' || (Array.isArray(ticket.labels) && ticket.labels.includes('manager'))) return 'A manager proposal stays for the person to approve.';
  if (ticket.textEditedByAgent) return 'A session edited the text of ' + ticket.id + ' after it was filed, so the person approves it.';
  const named = NEVER_NAMES.exec(String(ticket.title || '') + '\n' + String(ticket.body || ''));
  if (named) return 'The ticket names ' + named[0] + ', so the person approves it.';
  if (ticket.kindBy === 'PM') return 'The PM set the kind of ' + ticket.id + ', so the person approves it.';
  if (/^Monitor: \S+#\d+\s*(\n|$)/.test(String(ticket.body || ''))) return 'A ticket the monitor filed from a GitHub issue stays for the person to approve.';
  if (GOAL_LINE.test(String(ticket.body || ''))) return 'A ticket the executive floor asked for, with a Goal line, stays for the person to approve.';
  if (ticket.proposal) return 'A proposal waits on ' + ticket.id + ', so the person decides.';
  return null;
}

function refusal(ticket, kinds = listed()) {
  if (!kinds.length) return 'The person has not let the PM approve any kind. They list kinds in The PM may approve in Settings. Until then, the person approves.';
  if (ticket.status !== 'triage') return ticket.id + ' is ' + ticket.status + '. The PM approves only a ticket in Triage.';
  if (NEVER_KIND.includes(ticket.kind)) return 'The person approves every ticket of kind ' + ticket.kind + '.';
  if (!ticket.kind || !kinds.includes(ticket.kind)) return 'The person has not let the PM approve ' + (ticket.kind ? 'kind ' + ticket.kind : 'a ticket with no kind') + '. The PM may approve: ' + kinds.join(', ') + '.';
  return neverText(ticket);
}

export { NEVER_KIND, NEVER_NAMES, GOAL_LINE, kindsOf, listed, refusal, neverText };
