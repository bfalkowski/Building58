// Which Jira issue type a room ticket gets (ticket 2263, part 3 of 2258). Used by relay/ticket-stores/jira.ts, which both the ticket store and
// the ticket mirror write through, and by the start check (relay/jira-start.ts).
//   typeFor(ticket, projectTypes, settings)  -> { type, label? }
//     bug -> Bug, feature -> Story, docs and tests -> Task, a ticket with container true (an epic) -> Epic.
//     jam -> the type or label that settings.jam names (RELAY_JIRA_JAM_TYPE): a name the project has as a type is the type; any other
//     name is a label (one word, no spaces) on an issue of the default type. With no setting a jam gets the default type.
//     Any other kind gets the default type. A type the project does not have gets settings.fallback (RELAY_JIRA_ISSUE_TYPE, else Task),
//     which is what the room sent before. An empty projectTypes (the project's types were not read) also gives the fallback.
//   lackingTypes(projectTypes) -> the names this map would use that the project lacks, for the start check's one line.
//   typesLine(lacking, fallback)  -> that line, or null when nothing lacks. It never stops the start.
// Tests: relay/test/jira-types.test.ts, relay/test/jira-store.test.ts.
import { oneLine } from './clean.ts';

const WANTED = { bug: 'Bug', feature: 'Story', docs: 'Task', tests: 'Task', epic: 'Epic' };

const same = (a: unknown, b: unknown) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const has = (types: string[], name: string) => types.find((t) => same(t, name)) || null;

export function jamName(value: unknown) { return oneLine(value, 60); }
export function jamLabel(value: unknown) {
  return jamName(value).replace(/\s+/g, '-').replace(/[^\w.-]/g, '').slice(0, 60) || null;
}

export function typeFor(ticket: any, projectTypes: string[], settings: { fallback: string; jam?: string }): { type: string; label?: string } {
  const types = Array.isArray(projectTypes) ? projectTypes : [];
  const fallback = settings.fallback || 'Task';
  const use = (name: string) => (types.length ? has(types, name) || fallback : fallback);
  if (ticket && ticket.container === true) return { type: use(WANTED.epic) };
  const kind = ticket && typeof ticket.kind === 'string' ? ticket.kind : '';
  if (kind === 'jam') {
    const named = jamName(settings.jam);
    if (!named) return { type: fallback };
    const found = has(types, named);
    if (found) return { type: found };
    const label = jamLabel(named);
    return label ? { type: fallback, label } : { type: fallback };
  }
  return { type: Object.hasOwn(WANTED, kind) ? use(WANTED[kind]) : fallback };
}

export function lackingTypes(projectTypes: string[]) {
  const types = Array.isArray(projectTypes) ? projectTypes : [];
  if (!types.length) return [];
  const names = ['Bug', 'Story', 'Epic'];
  return names.filter((n) => !has(types, n));
}

export function typesLine(lacking: string[], fallback: string) {
  if (!lacking.length) return null;
  return 'The project has no issue type ' + lacking.join(', ') + '. A ticket of that kind is filed as ' + (fallback || 'Task') + ', and works the same.';
}
