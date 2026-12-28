// Desk profiles: a named profile for a Dev, kept in the setting Desk profiles (deskProfiles). A profile is a name,
// the ticket kinds it fits and extra lines for the Dev's brief. Not to be mixed up with Desks (relay/desks.ts), the
// number of terminal seats in the room.
// The setting is one line of up to 8 profiles split by |, each written name = kinds = lines. The kinds are words split by
// commas or spaces, up to 8, and may be empty: a profile with no kinds is the default desk, at most one. The lines are
// text of up to 300 characters with no | and no line break. A name is a word of up to 24 letters, digits and hyphens, and
// each is used once. Empty (the default) means no profile: every task starts at the desk general, with no extra lines.
// pick(text, kind) gives the desk a ticket of that kind starts at: the first profile that lists the kind, else the
// default desk, else general. A task keeps { name, lines } from when it started (task.desk), so a later change to the
// setting does not change a Dev that works. The brief carries the lines in the part named desk.
// A desk is only a name and lines of text for the brief. It holds no permission and nothing in this file reads who
// starts, moves or merges, so a desk cannot change that (relay/test/desk-profiles.test.ts).
const GENERAL = 'general';
const MAX_DESKS = 8, MAX_KINDS = 8, MAX_LINES = 300, MAX_TEXT = 2000;
const NAME = /^[A-Za-z][A-Za-z0-9-]{0,23}$/;
const KIND = /^[a-z][a-z0-9-]{0,23}$/;

type Desk = { name: string; kinds: string[]; lines: string };

function parse(text: unknown): { desks: Desk[]; problem: string | null } {
  if (typeof text !== 'string') return { desks: [], problem: 'is text' };
  if (text.length > MAX_TEXT) return { desks: [], problem: 'is at most ' + MAX_TEXT + ' characters' };
  if (!text.trim()) return { desks: [], problem: null };
  const parts = text.split('|');
  if (parts.length > MAX_DESKS) return { desks: [], problem: 'has at most ' + MAX_DESKS + ' desks' };
  const desks: Desk[] = [];
  for (const part of parts) {
    const cut = part.split('=');
    if (cut.length < 3) return { desks: [], problem: 'needs name = kinds = lines for each desk' };
    const name = cut[0].trim(), kinds = cut[1].split(/[\s,]+/).filter(Boolean), lines = cut.slice(2).join('=').trim();
    if (!NAME.test(name) || name.toLowerCase() === GENERAL) return { desks: [], problem: 'needs a name of up to 24 letters, digits and hyphens, other than ' + GENERAL };
    if (desks.some((d) => d.name.toLowerCase() === name.toLowerCase())) return { desks: [], problem: 'uses the name ' + name + ' twice' };
    if (kinds.length > MAX_KINDS || !kinds.every((k) => KIND.test(k))) return { desks: [], problem: 'lists up to ' + MAX_KINDS + ' kinds of lower case letters, digits and hyphens for ' + name };
    if (lines.length > MAX_LINES || [...lines].some((c) => c.charCodeAt(0) < 32)) return { desks: [], problem: 'keeps the lines of ' + name + ' to ' + MAX_LINES + ' characters on one line' };
    desks.push({ name, kinds: [...new Set(kinds)], lines });
  }
  if (desks.filter((d) => !d.kinds.length).length > 1) return { desks: [], problem: 'has one default desk at most, the one with no kinds' };
  return { desks, problem: null };
}

const ok = (text: unknown) => parse(text).problem === null;

function pick(text: unknown, kind: unknown): Desk {
  const { desks } = parse(text);
  const k = typeof kind === 'string' ? kind : '';
  return desks.find((d) => k && d.kinds.includes(k)) || desks.find((d) => !d.kinds.length) || { name: GENERAL, kinds: [], lines: '' };
}

const RULE = 'is empty, or up to ' + MAX_DESKS + ' desks split by |, each written name = kinds = lines, such as docs = docs = Keep to the docs. A desk with no kinds is the default one.';

function line(desk: { name?: string; lines?: string } | null | undefined): string {
  return desk && desk.lines ? ' Your desk is ' + desk.name + '. ' + desk.lines : '';
}

export { parse, ok, pick, line, RULE, GENERAL, MAX_DESKS, MAX_LINES };
export type { Desk };
