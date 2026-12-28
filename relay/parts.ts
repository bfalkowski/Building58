// A ticket whose merged PR says "part N of M" is one part of a split. It is not done until the
// parts after it are tickets on the Board, so lost work cannot look finished. A rejected part counts unless it has closedAs (closed, replaced or
// merged): a part the PM set aside is still filed. While parts are missing, the merged ticket has codeOnMain (relay/tickets.ts): the tickets it blocks start, and the relay proposes the missing parts to the PM. A Dev's ticket that names
// "part N of ID" while a ticket for that part exists is a note on it: the PM files the parts (existingPart). Pure: relay/tickets.ts
// reads the PR text and the Board and asks here.
import { oneLine } from './clean.ts';

const PART = /\bpart\s+(\d{1,2})\s+of\s+(\d{1,2})\b/gi;
const NAMED = /\bpart\s+(\d{1,2})\s+of\s+#?(\d{1,6})\b/gi;
const OPEN = ['triage', 'ready', 'started', 'done'];
const counts = (t) => OPEN.includes(t.status) || (t.status === 'rejected' && !t.closedAs);

function partOf(text) {
  let best = null, m;
  PART.lastIndex = 0;
  while ((m = PART.exec(String(text || '')))) {
    const n = Number(m[1]), of = Number(m[2]);
    if (n >= 1 && n < of && (!best || of > best.of)) best = { n, of };
  }
  return best;
}

function namedParts(text) {
  const out = [];
  for (const m of String(text || '').matchAll(NAMED)) out.push({ n: Number(m[1]), of: m[2] });
  return out;
}

function existingPart(title, body, all, self) {
  for (const want of namedParts(title + ' ' + body)) {
    const found = all.find((t) => t.id !== self && !['rejected', 'done'].includes(t.status) && namedParts(t.title + ' ' + (t.body || '')).some((p) => p.n === want.n && p.of === want.of));
    if (found) return found;
  }
  return null;
}

function laterOf(ticket, all) {
  const seen = new Set([ticket.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of all) {
      if (seen.has(t.id) || !counts(t) || !(t.blockedBy || []).some((b) => seen.has(b))) continue;
      seen.add(t.id); grew = true;
    }
  }
  return seen.size - 1;
}

function missing(ticket, all, prText) {
  const part = partOf(prText);
  if (!part) return null;
  const need = part.of - part.n, have = laterOf(ticket, all);
  return have >= need ? null : { n: part.n, of: part.of, need, short: need - have };
}

function owed(ticket, all, prText) {
  const m = missing(ticket, all, prText);
  if (!m) return null;
  return 'Its PR says part ' + m.n + ' of ' + m.of + ', and ' + m.short + ' of the ' + m.need + ' later parts ' + (m.short === 1 ? 'is' : 'are') +
    ' not on the Board. File each as a ticket blocked by the part before it, and this one closes.';
}

const prText = (pr) => oneLine((pr && pr.title) + ' ' + (pr && pr.body), 8000);

export { existingPart, namedParts, partOf, laterOf, missing, owed, prText };
