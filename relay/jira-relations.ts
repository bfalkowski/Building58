// How a ticket's relations reach Jira (ticket 2258, part 4): the parent of a part, the links between tickets and the resolution of a duplicate.
// Used by relay/ticket-stores/jira.ts, which both the ticket store and the ticket mirror write through, and by the start check (relay/jira-start.ts).
//   partOfTitle(title)      { of, n, rest, prefix } for a title such as "2258 part 4: Fix it" (or "B58-12 part 4: ..."), else null. of is the parent's id in the room.
//   linkTypesOf(list)       { blocks, duplicate, relates } from the project's link types (GET /issueLinkType): each is the type's name, or null when the project lacks it.
//                           blocks is the type named Blocks, duplicate the one whose outward text is "duplicates", relates the one whose outward text is "relates to".
//                           A list that was not read (null) says every type is there for Blocks (what the store always sent) and none for the others.
//   duplicateOf(ticket)     the resolution name for a ticket that is rejected as replaced or merged (Duplicate), else null.
//   parentFor(parentType, types)  how a part is filed under its parent: 'child' for an Epic (any type may have it), 'subtask' with a Sub-task type in the project, else null.
//   relationsLine(lacking)  the start check's one line naming what the project lacks, or null.
// Tests: relay/test/jira-relations.test.ts.
import { oneLine } from './clean.ts';

const TITLE = /^#?(?:([A-Z][A-Z0-9_]*)-)?(\d{1,10}) part (\d{1,3}): (\S.*)$/i;
const same = (a: unknown, b: unknown) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const SUBTASK = /^sub-?tasks?$/i;

export function partOfTitle(title: unknown) {
  const m = TITLE.exec(String(title || ''));
  if (!m) return null;
  const of = m[1] ? m[1].toUpperCase() + '-' + m[2] : m[2];
  return { of, n: Number(m[3]), rest: m[4], prefix: String(title).slice(0, String(title).length - m[4].length) };
}

export type LinkTypes = { blocks: string | null; duplicate: string | null; relates: string | null };
export function linkTypesOf(list: unknown): LinkTypes {
  if (!Array.isArray(list)) return { blocks: 'Blocks', duplicate: null, relates: null };
  const named = (pick) => { const t = list.find((x) => x && typeof x.name === 'string' && pick(x)); return t ? String(t.name) : null; };
  return {
    blocks: named((t) => same(t.name, 'Blocks')),
    duplicate: named((t) => same(t.outward, 'duplicates')),
    relates: named((t) => same(t.outward, 'relates to'))
  };
}

export function duplicateOf(ticket: any): string | null {
  return ticket && ticket.status === 'rejected' && (ticket.closedAs === 'replaced' || ticket.closedAs === 'merged') ? 'Duplicate' : null;
}

export function parentFor(parentType: string, types: string[]): 'child' | 'subtask' | null {
  if (same(parentType, 'Epic')) return 'child';
  return types.some((t) => SUBTASK.test(t)) ? 'subtask' : null;
}
export const subtaskType = (types: string[]) => types.find((t) => SUBTASK.test(t)) || null;
export const isSubtask = (type: unknown) => SUBTASK.test(String(type || ''));

export function lackingRelations(linkTypes: LinkTypes | null, types: string[]) {
  const out: string[] = [];
  if (linkTypes) {
    if (!linkTypes.blocks) out.push('"is blocked by"');
    if (!linkTypes.duplicate) out.push('"duplicates"');
    if (!linkTypes.relates) out.push('"relates to"');
  }
  if (types.length && !types.some((t) => same(t, 'Epic')) && !types.some((t) => SUBTASK.test(t))) out.push('a parent for a part (no Epic or Sub-task type)');
  return out;
}

export function relationsLine(lacking: string[]) {
  if (!lacking.length) return null;
  return oneLine('The project has no link type or parent for: ' + lacking.join(', ') + '. A ticket with that relation keeps it in the room only, and works the same.', 300);
}
