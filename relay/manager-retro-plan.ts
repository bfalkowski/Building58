// The manager's weekly retro (relay/manager-retro.ts), as plain functions the tests can give made-up tickets.
// due() says when a retro starts: never started, or a week since it started. plan() takes what the manager proposes
// and says which proposals become tickets in Triage (at most MAX_FILE, each with a Moves line that names a number
// of the Improving card), which are a note on a ticket that is open, or done in the last 30 days, and which are
// refused. followUps() sorts the open "Follow-ups of PR N" tickets. outcomes() says whether the change of an
// earlier retro moved its number. noteText() is the retro note for #office, with the PRs that were rewritten soon and why
// (given by the retro, from relay/rework-plan.ts).
import { oneLine, keepLines } from './clean.ts';
import { MEASURES } from './improving-plan.ts';
import { CAUSES as REWORK_CAUSES } from './rework-plan.ts';

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const MAX_FILE = 3;
const DUPLICATE_DAYS = 30;
const STALE_DAYS = 14;
const SHOWN = 6;
const NOTE_MAX = 1400;
const OPEN = ['triage', 'ready'];
const FOLLOW_UPS = /^follow-ups of PR #?\d+$/i;
const MISLEADS = /\$0|mislead|wrong (?:number|cost|total|count)|incorrect|lose[s]? data|lost data|data loss|silently (?:drop|lose|wrong)/i;
const FILE_PATH = /[\w@.-]+(?:\/[\w@.-]+)+\.[a-z]{1,5}\b/;
const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'when', 'not', 'into', 'its', 'are', 'has']);
const ms = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);

function due(startedAt, now) {
  return !startedAt || now - startedAt >= WEEK;
}

function measureOf(text) {
  const t = String(text || '').toLowerCase().trim();
  return MEASURES.find((m) => t === m.key.toLowerCase() || t === m.name.toLowerCase() || t.startsWith(m.name.toLowerCase())) || null;
}
function movesOf(body) {
  const m = /^\s*Moves:[ \t]*(.+)$/im.exec(String(body || ''));
  return m ? measureOf(m[1]) : null;
}

function wordsOf(title) {
  return new Set(String(title || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
}
function similar(a, b) {
  const x = wordsOf(a), y = wordsOf(b);
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both) >= 0.6;
}

function duplicateOf(title, tickets, now) {
  return (tickets || []).find((t) => {
    const recent = t.status === 'done' && now - ms(t.updatedAt) < DUPLICATE_DAYS * DAY;
    return (OPEN.includes(t.status) || t.status === 'started' || recent) && similar(title, t.title);
  }) || null;
}

function plan({ proposals, tickets, now }) {
  const out = { file: [], notes: [], refused: [], over: [] };
  const claimed = [];
  for (const raw of Array.isArray(proposals) ? proposals : []) {
    const title = oneLine(raw && raw.title, 80), body = keepLines(raw && raw.body || '');
    if (!title) { out.refused.push({ title: '', why: 'It has no title.' }); continue; }
    const measure = movesOf(body) || measureOf(raw && raw.moves);
    if (!measure) { out.refused.push({ title, why: 'It has no Moves line that names a number of the Improving card.' }); continue; }
    const twin = duplicateOf(title, tickets, now);
    if (twin) { out.notes.push({ ticket: twin.id, title, text: oneLine('The weekly retro proposed this again: ' + title, 200) + '\n' + body }); continue; }
    if (claimed.some((t) => similar(t, title))) { out.refused.push({ title, why: 'It repeats another proposal of this retro.' }); continue; }
    claimed.push(title);
    if (out.file.length >= MAX_FILE) { out.over.push({ title }); continue; }
    const text = body.split('\n').filter((l) => !/^\s*Moves:/i.test(l)).join('\n').trim();
    out.file.push({ title, measure: measure.key, body: keepLines(text + '\n\nMoves: ' + measure.name + '\nFiled by the manager\'s weekly retro (relay/manager-retro.ts). It is for the person to approve, so it stays in Triage.') });
  }
  return out;
}

const bodyOf = (t) => String(t.body || '');
const people = (t) => (Array.isArray(t.notes) ? t.notes : []).filter((n) => !n.role);

function followUps({ tickets, now, handled }) {
  const done = handled || {};
  const out = { promote: [], merge: [], close: [], keep: [] };
  const mine = (tickets || []).filter((t) => FOLLOW_UPS.test(t.title || '') && OPEN.includes(t.status) && !done[t.id]);
  const rest = [];
  for (const t of mine) {
    const line = bodyOf(t).split('\n').find((l) => MISLEADS.test(l));
    if (line) out.promote.push({ ticket: t.id, line: oneLine(line.replace(/^\s*(?:[-*]|\d+[.)])\s*(?:\[[ x]\]\s*)?/i, ''), 200) });
    else rest.push(t);
  }
  const byArea = new Map<any, any>();
  for (const t of rest) {
    const area = (FILE_PATH.exec(bodyOf(t)) || [])[0];
    if (area) byArea.set(area, (byArea.get(area) || []).concat(t));
  }
  const merged = new Set();
  for (const [area, list] of byArea) {
    if (list.length < 2) continue;
    list.sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
    for (const t of list.slice(1)) { out.merge.push({ ticket: t.id, into: list[0].id, area }); merged.add(t.id); }
    merged.add(list[0].id);
  }
  for (const t of rest) {
    if (merged.has(t.id)) continue;
    if (now - ms(t.createdAt) >= STALE_DAYS * DAY && !people(t).length) out.close.push({ ticket: t.id, days: Math.floor((now - ms(t.createdAt)) / DAY) });
    else out.keep.push({ ticket: t.id });
  }
  return out;
}

function outcomes(past, measures) {
  const out = [];
  for (const p of past || []) {
    if (p.outcome || p.status !== 'done') continue;
    const m = (measures || []).find((x) => x.key === p.measure);
    if (!m || m.now === null || p.was === null) continue;
    const better = m.now !== p.was && (m.now < p.was) === (m.better === 'down');
    out.push({ ticket: p.ticket, measure: p.measure, name: m.name, was: p.was, now: m.now, outcome: better ? 'kept' : 'no change' });
  }
  return out;
}

const list = (items) => items.slice(0, SHOWN).join(', ') + (items.length > SHOWN ? ' and ' + (items.length - SHOWN) + ' more' : '');
function reworkLine(r) {
  if (!r) return '';
  if (!r.ok) return 'Rewritten soon: could not check (' + oneLine(r.why, 80) + ').';
  if (!r.pairs.length) return '';
  return 'Rewritten soon: ' + r.pairs.map((p) => 'PR ' + p.later + ' replaced ' + p.replaced + ' of ' + p.of + ' lines of PR ' + p.earlier + ' (' + (p.cause ? REWORK_CAUSES[p.cause] : 'no cause given') + ')').join('; ') + '.' + (r.again && r.again.length ? ' Seen before: ' + r.again.map((c) => REWORK_CAUSES[c]).join(', ') + '.' : '');
}
function noteText({ looked, problems, filed, notes, over, refused, sorted, results, rework }) {
  const lines = ['Weekly retro. Looked at: ' + looked + '.'];
  if (problems && problems.length) lines.push('Top problems: ' + problems.map((p) => oneLine(p, 120)).join('; ') + '.');
  lines.push('Proposed (in Triage, for you to approve): ' + (filed.length ? filed.map((f) => 'ticket ' + f.id + ' "' + oneLine(f.title, 60) + '" moves ' + f.name).join('; ') : 'nothing') + '.');
  if (notes.length) lines.push('Already on a ticket, so a note and no new ticket: ' + notes.map((n) => 'ticket ' + n.ticket).join(', ') + '.');
  if (over.length) lines.push('Left out, over the cap of ' + MAX_FILE + ': ' + over.map((o) => '"' + oneLine(o.title, 60) + '"').join('; ') + '.');
  if (refused.length) lines.push('Refused: ' + refused.map((r) => '"' + oneLine(r.title, 40) + '" (' + oneLine(r.why, 80) + ')').join('; ') + '.');
  if (sorted) lines.push('Follow-ups of PRs. Kept: ' + (list(sorted.keep) || 'none') + '. Merged into another: ' + (list(sorted.merge) || 'none') + '. Ready to close, for you: ' + (list(sorted.close) || 'none') + '. Made a ticket of their own: ' + (list(sorted.promote) || 'none') + '.');
  const rl = reworkLine(rework);
  if (rl) lines.push(rl);
  lines.push(results.length ? 'Earlier retros: ' + results.map((r) => 'ticket ' + r.ticket + ' ' + r.outcome + ' (' + r.name + ' ' + r.was + ' then, ' + r.now + ' now)').join('; ') + '.' : 'Earlier retros: no change to report yet.');
  return keepLines(lines.join('\n'), NOTE_MAX);
}

export { NOTE_MAX, DAY, WEEK, MAX_FILE, DUPLICATE_DAYS, STALE_DAYS, due, measureOf, movesOf, similar, plan, followUps, outcomes, noteText };
