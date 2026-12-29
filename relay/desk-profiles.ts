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
// A profile may add two more fields, name = kinds = lines = skills = model: extra skills (up to 4 names split by commas
// or spaces, each a skill of the room: installed, or in this checkout's .claude/skills) that the brief tells the Dev to
// use too, and a model for the Dev (an alias such as opus, sonnet, haiku, fable or mythos, or a model id in
// shared/prices.js). Either may be empty. A profile of three or four parts has no skills or model (the lines then hold any =). With five or more parts the
// last two are the skills and the model, so lines then hold no =. ok(text) is parse() plus the check that each skill and
// model is one the room knows, and the setting is saved only when ok() holds, so an unknown skill or model is refused
// with its name. pick() and named() do not check that, so a skill removed later does not unset a desk.
// named(text, name) gives the profile of that name, else null. A task keeps { name, lines, skills, model } from when it
// started (task.desk); the person moves it to another desk with POST /tasks/{id}/desk (relay/tasks.ts), and the Dev
// gets the new desk's lines and skills in the next brief and its model when its session next starts or resumes.
// A desk is only a name, lines of text, skills and a model for the brief. It holds no permission and nothing in this file reads who
// starts, moves or merges, so a desk cannot change that (relay/test/desk-profiles.test.ts).
import { state, SKILL, MODEL } from './skill-names.ts';
import { priceOf, guessOf } from './prices.ts';
const GENERAL = 'general';
const MAX_DESKS = 8, MAX_KINDS = 8, MAX_LINES = 300, MAX_TEXT = 2000;
const NAME = /^[A-Za-z][A-Za-z0-9-]{0,23}$/;
const KIND = /^[a-z][a-z0-9-]{0,23}$/;
const MAX_SKILLS = 4;
const ALIASES = ['opus', 'sonnet', 'haiku', 'fable', 'mythos'];

type Desk = { name: string; kinds: string[]; lines: string; skills: string[]; model: string };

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
    const full = cut.length >= 5;
    const name = cut[0].trim(), kinds = cut[1].split(/[\s,]+/).filter(Boolean);
    const lines = (full ? cut.slice(2, -2) : cut.slice(2)).join('=').trim();
    const skills = full ? cut[cut.length - 2].split(/[\s,]+/).filter(Boolean) : [], model = full ? cut[cut.length - 1].trim() : '';
    if (!NAME.test(name) || name.toLowerCase() === GENERAL) return { desks: [], problem: 'needs a name of up to 24 letters, digits and hyphens, other than ' + GENERAL };
    if (desks.some((d) => d.name.toLowerCase() === name.toLowerCase())) return { desks: [], problem: 'uses the name ' + name + ' twice' };
    if (kinds.length > MAX_KINDS || !kinds.every((k) => KIND.test(k))) return { desks: [], problem: 'lists up to ' + MAX_KINDS + ' kinds of lower case letters, digits and hyphens for ' + name };
    if (lines.length > MAX_LINES || [...lines].some((c) => c.charCodeAt(0) < 32)) return { desks: [], problem: 'keeps the lines of ' + name + ' to ' + MAX_LINES + ' characters on one line' };
    if (skills.length > MAX_SKILLS || !skills.every((k) => SKILL.test(k))) return { desks: [], problem: 'lists up to ' + MAX_SKILLS + ' skills, each a skill name, for ' + name };
    if (model && !MODEL.test(model)) return { desks: [], problem: 'has a model name of letters, digits, dots, dashes and brackets for ' + name };
    desks.push({ name, kinds: [...new Set(kinds)], lines, skills: [...new Set(skills)], model });
  }
  if (desks.filter((d) => !d.kinds.length).length > 1) return { desks: [], problem: 'has one default desk at most, the one with no kinds' };
  return { desks, problem: null };
}

const known = (m: string) => ALIASES.includes(m.toLowerCase()) || !!priceOf(m) || !!guessOf(m);

function check(text: unknown): string | null {
  const { desks, problem } = parse(text);
  if (problem) return problem;
  for (const d of desks) {
    const lost = d.skills.find((n) => !state(n).installed);
    if (lost) return 'names the skill ' + lost + ' for ' + d.name + ', which this room does not have';
    if (d.model && !known(d.model)) return 'names the model ' + d.model + ' for ' + d.name + ', which this room does not know: use ' + ALIASES.join(', ') + ' or a model id from its price list';
  }
  return null;
}
const ok = (text: unknown) => check(text) === null;

function named(text: unknown, name: unknown): Desk | null {
  return parse(text).desks.find((d) => d.name === name) || null;
}

function pick(text: unknown, kind: unknown): Desk {
  const { desks } = parse(text);
  const k = typeof kind === 'string' ? kind : '';
  return desks.find((d) => k && d.kinds.includes(k)) || desks.find((d) => !d.kinds.length) || { name: GENERAL, kinds: [], lines: '', skills: [], model: '' };
}

const RULE = 'is empty, or up to ' + MAX_DESKS + ' desks split by |, each written name = kinds = lines, such as docs = docs = Keep to the docs. A desk with no kinds is the default one. It may end with = skills = model, such as docs = docs = Keep to the docs. = mattpocock-skills:pr = sonnet: up to ' + MAX_SKILLS + ' skills the room has and a model the room knows. Lines then hold no =.';

type Shown = { name?: string; lines?: string; skills?: string[] } | null | undefined;
function line(desk: Shown, label?: any): string {
  if (!desk) return '';
  const skills = Array.isArray(desk.skills) ? desk.skills : [];
  const head = desk.lines || skills.length ? ' Your desk is ' + desk.name + '.' : '';
  const use = skills.length ? ' This desk also asks you to use these skills: ' + skills.map(label || ((n) => n)).join(', ') + '.' : '';
  return head + (desk.lines ? ' ' + desk.lines : '') + use;
}

export { parse, check, ok, pick, named, line, ALIASES, MAX_SKILLS, RULE, GENERAL, MAX_DESKS, MAX_LINES };
export type { Desk };
