// The lessons store: the room's record of its mistakes. A lesson is a stopgap until a relay check for it
// merges, and it keeps only what the relay cannot check. A rule written as text is the weakest kind: a check
// the relay runs holds every time, and a line in a brief is a reminder a session can ignore. So a lesson names
// the ticket for the check that would enforce it (check), and leaves every brief when that ticket is done,
// with the reason "check merged in ticket N". A check ticket that is rejected leaves the lesson as it was.
// Only the person makes a rule: a lesson a session sends is always stored as a finding, and only the person
// may change one (PATCH). Lessons are kept in lessons.jsonl in the state folder (RELAY_LESSONS_FILE moves it):
// plain JSON lines, no database, no vectors and no model call to store or find one. Each line carries a format
// version (v). A change writes a new line for the same id, and the last line of an id is the lesson. The
// file is written whole to a temporary file and renamed over the old one (relay/store.ts), and memory
// changes only after the write worked, so a failed write leaves nothing half done. A line that cannot be
// read is moved to lessons.jsonl.unreadable-<time> and kept there, and the other lines still load.
//
// A lesson: id, text (1 to 300 characters, through oneLine), tier (rule or finding), repo (owner/name or
// all), roles (dev, reviewer, pm, lead, or all), source (person or session), seen (each time the mistake was
// seen: at, ticket, pr and quote), check (the check's ticket, or null), cannotCheck (true when the person says
// the relay cannot check it) and retired (at and reason, or null). A second POST with the same text and repo
// as an open lesson adds one sighting to it, which is how a repeated mistake is counted.
//
// Routes: GET /lessons (repo, role, tier, retired, check), POST /lessons and PATCH /lessons/:id, which the
// relay key may all do. A session's token may list and post a finding, and gets 403 for PATCH; the manager's
// may only list, and the COO's and the security officer's too. With the switch Use lessons off, POST and PATCH
// answer 409 lessons_off and write nothing, GET still lists. Retiring a lesson whose check ticket is done does
// not depend on the switch: the check merged either way. Text that looks like a key or a password, by the
// secret check's own patterns (.githooks/check-secrets.js), is refused with 400. Putting lessons into briefs
// is ticket 1350, and a ticket for a repeated mistake is ticket 1351.
import fs from 'fs';
import { createRequire } from 'node:module';
import * as state from './state.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as hooks from './hooks.ts';
import { oneLine } from './clean.ts';
import { claim } from './lockfile.ts';
import { localOnly } from './local-only.ts';

const require = createRequire(import.meta.url);
const secretCheck = () => { try { return require('../.githooks/check-secrets.js'); } catch (e) { return null; } };

const FILE = state.file('lessons.jsonl', 'RELAY_LESSONS_FILE');
const VERSION = 1;
const MAX_TEXT = 300, MAX_QUOTE = 300, MAX_SEEN = 50, MAX_REASON = 100;
const TIERS = ['rule', 'finding'];
const ROLES = ['dev', 'reviewer', 'pm', 'lead'];
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const ID = /^[\w.:/#-]{1,300}$/;
const TICKET = /^[\w-]{1,64}$/;

type Lesson = {
  id: string; text: string; tier: string; repo: string; roles: string[]; source: string;
  seen: { at: string; ticket: string | null; pr: string | null; quote: string | null }[];
  check: string | null; cannotCheck: boolean; retired: { at: string; reason: string } | null;
};

const fail = (status: number, error: string, message: string): [number, any] => [status, { ok: false, error, message }];
const isLesson = (l: any) => !!l && l.v === VERSION && typeof l.id === 'string' && /^L-\d+$/.test(l.id) && typeof l.text === 'string' && TIERS.includes(l.tier)
  && typeof l.repo === 'string' && Array.isArray(l.roles) && Array.isArray(l.seen) && (l.check === null || typeof l.check === 'string')
  && typeof l.cannotCheck === 'boolean' && (l.retired === null || (!!l.retired && typeof l.retired.reason === 'string'));

const lines: string[] = [];
const byId = new Map<string, Lesson>();
let ownsFile = false;

function load() {
  lines.length = 0;
  byId.clear();
  ownsFile = claim(FILE);
  let text = '';
  try { text = fs.readFileSync(FILE, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') console.error('Could not read ' + FILE + ': ' + e.message); }
  const bad: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let l;
    try { l = JSON.parse(line); } catch (e) { l = null; }
    if (isLesson(l)) { lines.push(line); byId.set(l.id, withoutVersion(l)); } else bad.push(line);
  }
  if (bad.length && ownsFile) {
    try {
      files.write(FILE + '.unreadable-' + Date.now(), bad.join('\n') + '\n');
      files.write(FILE, lines.length ? lines.join('\n') + '\n' : '');
      console.error('Set aside ' + bad.length + ' line(s) of ' + FILE + ' that could not be read, in ' + FILE + '.unreadable-*');
    } catch (e) { console.error('Could not set aside the unreadable lines of ' + FILE + ': ' + e.message); }
  }
}
function withoutVersion(l: any): Lesson { const { v: _v, ...rest } = l; return rest; }

function put(lesson: Lesson) {
  if (!ownsFile) throw new Error('another relay owns ' + FILE);
  const line = JSON.stringify({ v: VERSION, ...lesson });
  files.write(FILE, lines.concat(line).join('\n') + '\n');
  lines.push(line);
  byId.set(lesson.id, lesson);
}
const nextId = () => 'L-' + (Math.max(0, ...[...byId.keys()].map((id) => Number(id.slice(2)))) + 1);
const copy = (l: Lesson): Lesson => JSON.parse(JSON.stringify(l));
const list = (): Lesson[] => [...byId.values()].sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2))).map(copy);

function holdsSecret(text: string): string | null {
  const check = secretCheck();
  if (!check) return 'something the secret check could not look at, since it is not in the relay\'s folder';
  return check.checkLine(text, { allow: false });
}
function oneText(value: any, label: string, max: number): [string | null, [number, any] | null] {
  const v = typeof value === 'string' ? oneLine(value, max + 1) : '';
  if (!v || v.length > max) return [null, fail(400, 'bad_text', label + ' is 1 to ' + max + ' characters.')];
  const secret = holdsSecret(v);
  if (secret) return [null, fail(400, 'holds_a_secret', 'Not saved: ' + label + ' looks like it holds ' + secret + '. Name it, and leave its value out.')];
  return [v, null];
}
function sighting(body: any, now: number): [any, [number, any] | null] {
  const b = body && typeof body === 'object' ? body : {};
  for (const k of ['ticket', 'pr']) if (b[k] !== undefined && b[k] !== null && !(typeof b[k] === 'string' && ID.test(b[k]))) return [null, fail(400, 'bad_param', k + ' is an id or an address with no spaces.')];
  let quote = null;
  if (b.quote !== undefined && b.quote !== null) {
    const [q, err] = oneText(b.quote, 'The quote', MAX_QUOTE);
    if (err) return [null, err];
    quote = q;
  }
  return [{ at: new Date(now).toISOString(), ticket: b.ticket || null, pr: b.pr || null, quote }, null];
}
function rolesOf(value: any): [string[] | null, [number, any] | null] {
  const given = value === undefined ? ['all'] : value;
  if (!Array.isArray(given) || !given.length || given.some((r) => r !== 'all' && !ROLES.includes(r))) return [null, fail(400, 'bad_param', 'roles is a list of ' + ROLES.join(', ') + ' or all.')];
  return [given.includes('all') ? ['all'] : [...new Set<string>(given)], null];
}
function repoOf(value: any): [string | null, [number, any] | null] {
  const given = value === undefined ? 'all' : value;
  if (given !== 'all' && !(typeof given === 'string' && REPO.test(given))) return [null, fail(400, 'bad_param', 'repo is owner/name, or all.')];
  return [given, null];
}
function checkOf(value: any): [string | null, [number, any] | null] {
  if (value === null) return [null, null];
  if (typeof value !== 'string' || !TICKET.test(value)) return [null, fail(400, 'bad_param', 'check is the id of the ticket for the relay check, or null.')];
  return [value, null];
}
const off = () => (config.get('lessons') ? null : fail(409, 'lessons_off', 'Use lessons is off in Settings, so no lesson is written.'));
const saved = (what: () => void): [number, any] | null => {
  try { what(); return null; } catch (e) { console.error('Could not save the lessons to ' + FILE + ': ' + e.message); return fail(500, 'not_saved', 'The lesson was not saved: ' + e.message); }
};

function add(body: any, asPerson: boolean, now = Date.now()): [number, any] {
  const stopped = off();
  if (stopped) return stopped;
  const b = body && typeof body === 'object' ? body : {};
  const [text, textErr] = oneText(b.text, 'The text', MAX_TEXT);
  if (textErr) return textErr;
  if (b.tier !== undefined && !TIERS.includes(b.tier)) return fail(400, 'bad_param', 'tier is rule or finding.');
  const [repo, repoErr] = repoOf(b.repo); if (repoErr) return repoErr;
  const [roles, rolesErr] = rolesOf(b.roles); if (rolesErr) return rolesErr;
  const [check, checkErr] = checkOf(b.check === undefined ? null : b.check); if (checkErr) return checkErr;
  const [seen, seenErr] = sighting({ ticket: b.ticket, pr: b.pr, quote: b.quote }, now); if (seenErr) return seenErr;
  const same = [...byId.values()].find((l) => !l.retired && l.repo === repo && l.text.toLowerCase() === text.toLowerCase());
  if (same) {
    const next = { ...copy(same), seen: same.seen.concat(seen).slice(-MAX_SEEN) };
    if (asPerson && b.tier === 'rule') next.tier = 'rule';
    const err = saved(() => put(next));
    return err || [200, { ok: true, lesson: copy(next), repeated: true }];
  }
  const lesson: Lesson = { id: nextId(), text, tier: asPerson && b.tier === 'rule' ? 'rule' : 'finding', repo, roles, source: asPerson ? 'person' : 'session', seen: [seen], check, cannotCheck: false, retired: null };
  const err = saved(() => put(lesson));
  return err || [201, { ok: true, lesson: copy(lesson), repeated: false }];
}

function change(id: string, body: any, now = Date.now()): [number, any] {
  const stopped = off();
  if (stopped) return stopped;
  const was = byId.get(id);
  if (!was) return fail(404, 'no_lesson', 'There is no lesson ' + id + '.');
  if (was.retired) return fail(409, 'retired', 'Lesson ' + id + ' is retired, so it is not changed.');
  const b = body && typeof body === 'object' ? body : {};
  const next = copy(was);
  if (b.text !== undefined) { const [t, err] = oneText(b.text, 'The text', MAX_TEXT); if (err) return err; next.text = t as string; }
  if (b.tier !== undefined) { if (!TIERS.includes(b.tier)) return fail(400, 'bad_param', 'tier is rule or finding.'); next.tier = b.tier; }
  if (b.repo !== undefined) { const [r, err] = repoOf(b.repo); if (err) return err; next.repo = r as string; }
  if (b.roles !== undefined) { const [r, err] = rolesOf(b.roles); if (err) return err; next.roles = r as string[]; }
  if (b.check !== undefined) { const [c, err] = checkOf(b.check); if (err) return err; next.check = c; if (c) next.cannotCheck = false; }
  if (b.cannotCheck !== undefined) {
    if (typeof b.cannotCheck !== 'boolean') return fail(400, 'bad_param', 'cannotCheck is true or false.');
    next.cannotCheck = b.cannotCheck;
    if (b.cannotCheck) next.check = null;
  }
  if (b.check && b.cannotCheck) return fail(400, 'bad_param', 'A lesson with a check ticket is not marked cannot check.');
  if (b.seen !== undefined) { const [s, err] = sighting(b.seen, now); if (err) return err; next.seen = next.seen.concat(s).slice(-MAX_SEEN); }
  if (b.retire !== undefined) {
    const [reason, err] = oneText(b.retire, 'The reason', MAX_REASON);
    if (err) return err;
    next.retired = { at: new Date(now).toISOString(), reason: reason as string };
  }
  const err = saved(() => put(next));
  return err || [200, { ok: true, lesson: copy(next) }];
}

function retireFor(ticket: string, now = Date.now()) {
  for (const l of [...byId.values()]) {
    if (l.retired || l.check !== ticket) continue;
    const next = { ...copy(l), retired: { at: new Date(now).toISOString(), reason: 'check merged in ticket ' + ticket } };
    saved(() => put(next));
  }
}
hooks.ticketDone((_channel, ticket) => { if (ticket && ticket.id) retireFor(String(ticket.id)); });

const truthy = (v: string | null) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : null);
function listFor(q: URLSearchParams): [number, any] {
  let out = list();
  const repo = q.get('repo'), role = q.get('role'), tier = q.get('tier'), retired = q.get('retired'), check = q.get('check');
  if (repo) out = out.filter((l) => l.repo === repo || l.repo === 'all');
  if (role) out = out.filter((l) => l.roles.includes(role) || l.roles.includes('all'));
  if (tier) { if (!TIERS.includes(tier)) return fail(400, 'bad_param', 'tier is rule or finding.'); out = out.filter((l) => l.tier === tier); }
  if (retired !== null) { const r = truthy(retired); if (r === null) return fail(400, 'bad_param', 'retired is true or false.'); out = out.filter((l) => !!l.retired === r); }
  if (check !== null) {
    const c = truthy(check);
    out = out.filter((l) => (c === null ? l.check === check : c ? l.check !== null : l.check === null));
  }
  return [200, { ok: true, file: FILE, on: !!config.get('lessons'), lessons: out }];
}

async function handle(req, res, _channel, rest, ctx) {
  const route = rest.match(/^\/lessons(?:\/([\w-]{1,64}))?$/);
  if (!route) return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  const id = route[1];
  let out: [number, any];
  if (!id && req.method === 'GET') out = listFor(new URL(req.url, 'http://local').searchParams);
  else if (!id && req.method === 'POST') out = add(await ctx.readJson(req), !ctx.agent);
  else if (id && req.method === 'PATCH') out = ctx.agent ? fail(403, 'person_only', 'Only the person changes a lesson. A session can list lessons and post a finding.') : change(id, await ctx.readJson(req));
  else out = fail(404, 'not_found', 'Lessons answer GET and POST, and PATCH on one lesson.');
  ctx.send(res, out[0], out[1]);
  return true;
}

load();
export { handle, add, change, list, retireFor, load, FILE, MAX_TEXT };
