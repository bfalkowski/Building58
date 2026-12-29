// What the room puts on a Jira issue besides its text (ticket 2258, part 5): the priority, the resolution, the components and the room's own facts.
// Used by relay/ticket-stores/jira.ts, which both the ticket store and the ticket mirror write through, and by the start check (relay/jira-start.ts).
//   priorityOf(ticket.priority)   the Jira priority name for high (High), normal (Medium) and low (Low). The label b58-priority-* stays the room's own record; the project's priority is set too when it has one of that name.
//   resolutionFor(ticket)         the resolution a ticket takes when it ends: done is Done, rejected as replaced or merged is Duplicate, any other rejected is Won't Do. null for a ticket that has not ended.
//                                 A resolution the project lacks is not sent (the transition goes with none).
//   componentsOf(files)           the components for the folders a PR changed: relay, office, shared, docs and deploy, each once, in that order.
//   FACTS                         the room's facts a person can add as fields: agent, reviewer, prLink, reviewRounds, findingsFixed, tokens, mergeCommit. Each is named by a setting, RELAY_JIRA_FIELD_<NAME>
//                                 in capitals with an underscore (RELAY_JIRA_FIELD_PR_LINK), agent also by RELAY_JIRA_AGENT_FIELD; open()'s fieldNames takes the same by key. A fact with no setting, or an empty value, is skipped.
//   namesOf(env, given)           the field name set for each fact.
//   factValue(key, value, field)  what to write to a field for a fact, or undefined to skip it: a text field gets a clean line, a number field a whole number of 0 or more. Text goes through oneLine and the key scrub.
//   lackingLine(lacking)          the start check's one line naming what the project lacks, or null.
// Start date, time in each state and work logged (ticket 2258, part 6) are in relay/ticket-stores/jira.ts; the start check names a missing one here.
// Tests: relay/test/jira-facts.test.ts, relay/test/jira-timing.test.ts.
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';

export const FACTS = ['agent', 'reviewer', 'prLink', 'reviewRounds', 'findingsFixed', 'tokens', 'mergeCommit'] as const;
export type Fact = (typeof FACTS)[number];
export const NUMBER_FACTS: string[] = ['reviewRounds', 'findingsFixed', 'tokens'];
export const COMPONENTS = ['relay', 'office', 'shared', 'docs', 'deploy'];
const PRIORITY = { high: 'High', normal: 'Medium', low: 'Low' };
const norm = (s: unknown) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const sameName = (a: unknown, b: unknown) => norm(a) === norm(b);

export const priorityOf = (priority: string): string => PRIORITY[priority] || 'Medium';

export function resolutionFor(ticket: any): string | null {
  if (!ticket) return null;
  if (ticket.status === 'done') return 'Done';
  if (ticket.status !== 'rejected') return null;
  return ticket.closedAs === 'replaced' || ticket.closedAs === 'merged' ? 'Duplicate' : "Won't Do";
}

export function componentsOf(files: unknown): string[] {
  const seen = new Set<string>();
  for (const f of Array.isArray(files) ? files : []) {
    const first = String(f || '').replace(/^\.?\//, '').split('/')[0];
    if (String(f).includes('/') && COMPONENTS.includes(first)) seen.add(first);
  }
  return COMPONENTS.filter((c) => seen.has(c));
}

export function namesOf(env: Record<string, string | undefined> | undefined, given?: Record<string, string>): Partial<Record<Fact, string>> {
  const e = env || {}, g = given || {}, out: Partial<Record<Fact, string>> = {};
  for (const k of FACTS) {
    const key = k === 'agent' ? 'RELAY_JIRA_AGENT_FIELD' : 'RELAY_JIRA_FIELD_' + k.replace(/([A-Z])/g, '_$1').toUpperCase();
    const v = String(g[k] !== undefined ? g[k] : e[key] || (k === 'agent' ? e.RELAY_JIRA_FIELD_AGENT : '') || '').trim();
    if (v) out[k] = v;
  }
  return out;
}

export function factValue(key: string, value: unknown, field: { type?: string }): string | number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (NUMBER_FACTS.includes(key)) {
    const n = Number(value);
    return field.type === 'number' && Number.isInteger(n) && n >= 0 ? n : undefined;
  }
  if (field.type !== 'string') return undefined;
  const text = oneLine(scrub(String(value)), 500);
  return text || undefined;
}

export function lackingLine(lacking: string[]): string | null {
  if (!lacking.length) return null;
  return oneLine('The project has no ' + lacking.join(', ') + ', so the room leaves each out of Jira and works the same.', 400);
}
