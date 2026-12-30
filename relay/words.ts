// The words a lesson's quote is checked against (ticket 1351). A session that reports a mistake gives the words it
// came from (ticket.js lesson "text" --quote "..."), and the relay keeps a quote only when it finds those words here.
// A quote it cannot find is dropped, and nothing is stored for it (relay/lessons.ts).
//
// Which sources count as the person's words:
//   typed    a line the person typed or pasted into a session from the room page (the keys socket, and POST input
//            without a session's token), cut at each Enter
//   note     a note the person added to a ticket from the room page
//   reject   the reason the person gave when they moved a ticket to Rejected
//   comment  a comment or review on a PR by the repo's owner, that is not by the room's own login
// typing returns the lines it kept, so the caller can put them on a ticket's history (relay/ticket-history.ts).
// Which sources never count: text the relay typed into a session, a session's own text and notes, a note by the
// relay, and anything written by another GitHub account. They are never put here, so no quote of them is found.
// A second kind of words is not the person's: the room's own review of a PR. Its lines that say blocking are kept as
// kind review with the PR's link, and a quote of them is found only when the report names that PR.
//
// The words are kept in words.jsonl in the state folder (RELAY_WORDS_FILE moves it), one JSON line each, the
// newest MAX_KEPT are read back at a start (the file is not trimmed), each at most MAX_TEXT characters. Text that looks like a key is never kept. A line that
// cannot be written is left out of memory as well, so nothing is half done.
import fs from 'fs';
import { createRequire } from 'node:module';
import * as state from './state.ts';
import { oneLine } from './clean.ts';
import { HEADING } from './review-history.ts';

const require = createRequire(import.meta.url);
const FILE = state.file('words.jsonl', 'RELAY_WORDS_FILE');
const MAX_KEPT = 2000, MAX_TEXT = 2000, MAX_LINE = 4000;
const PERSON = ['typed', 'note', 'reject', 'comment'];

type Entry = { at: string; kind: string; ref: string | null; text: string };
let kept: Entry[] | null = null;
const lines = new Map<string, string>();

const plain = (text: string) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
const secret = (text: string) => { try { return !!require('../.githooks/check-secrets.js').checkLine(text, { allow: false }); } catch (e) { return true; } };
function readLine(l: string): Entry | null {
  try { const e = JSON.parse(l); return e && typeof e.text === 'string' && typeof e.kind === 'string' ? e : null; } catch (e) { return null; }
}
function all(): Entry[] {
  if (kept) return kept;
  kept = [];
  let text = '';
  try { text = fs.readFileSync(FILE, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') console.error('Could not read ' + FILE + ': ' + e.message); }
  for (const l of text.split('\n')) {
    const e = readLine(l);
    if (e) kept.push(e);
  }
  kept = kept.slice(-MAX_KEPT);
  return kept;
}
function record(kind: string, ref: string | null, text: string, now = Date.now()): boolean {
  const t = oneLine(String(text || ''), MAX_TEXT);
  if (!t || (kind !== 'review' && !PERSON.includes(kind)) || secret(t)) return false;
  const entry: Entry = { at: new Date(now).toISOString(), kind, ref: ref ? String(ref).slice(0, 300) : null, text: t };
  const have = all();
  try {
    fs.mkdirSync(require('path').dirname(FILE), { recursive: true });
    fs.appendFileSync(FILE, JSON.stringify(entry) + '\n');
  } catch (e) { console.error('Could not keep the words in ' + FILE + ': ' + e.message); return false; }
  have.push(entry);
  if (have.length > MAX_KEPT) kept = have.slice(-MAX_KEPT);
  return true;
}
function found(quote: string, about: { pr?: string | null } = {}): string | null {
  const q = plain(quote);
  if (!q) return null;
  for (const e of all()) {
    if (e.kind === 'review' ? !(about.pr && e.ref.replace(/\/+$/, '') === about.pr.replace(/\/+$/, '')) : !PERSON.includes(e.kind)) continue;
    if (plain(e.text).includes(q)) return e.kind;
  }
  return null;
}
function unkeyed(data: string): string {
  let out = '';
  for (let i = 0; i < data.length; i++) {
    if (data.charCodeAt(i) !== 27) { out += data[i]; continue; }
    if (data[i + 1] !== '[') { i++; continue; }
    i += 2;
    while (i < data.length && !(data[i] >= '@' && data[i] <= '~')) i++;
  }
  return out;
}
function typing(id: string, data: string, now = Date.now()): string[] {
  const done: string[] = [];
  if (typeof data !== 'string' || !data) return done;
  let line = lines.get(id) || '';
  for (const ch of unkeyed(data)) {
    if (ch === '\r' || ch === '\n') { if (line.trim() && record('typed', null, line, now)) done.push(oneLine(line, MAX_TEXT)); line = ''; }
    else if (ch === '\x7f' || ch === '\b') line = line.slice(0, -1);
    else if (ch >= ' ') line = (line + ch).slice(-MAX_LINE);
  }
  if (line) lines.set(id, line); else lines.delete(id);
  return done;
}
function reviewed(pr: string, body: string, now = Date.now()) {
  for (const l of String(body || '').split('\n')) if (/^\s*(?:[-*]|\d+[.)])\s/.test(l) && /\bblocking\b/i.test(l)) record('review', pr, l, now);
}
function fromItem(pr: string, item: { self: boolean; owner: boolean; body: string }, now = Date.now()): string | null {
  const body = String(item.body || '');
  if (item.self) {
    if (!HEADING.test(body.trimStart())) return null;
    reviewed(pr, body, now);
    return 'review';
  }
  return item.owner && body.trim() && record('comment', pr, body, now) ? 'comment' : null;
}
const safe = (text: string) => !secret(String(text || ''));
const reset = () => { kept = null; lines.clear(); };
export { record, found, typing, safe, reviewed, fromItem, reset, FILE };
