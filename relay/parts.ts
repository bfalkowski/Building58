// A ticket whose merged PR says "part N of M" is one part of a split. It is not done until the
// parts after it are tickets on the Board, so lost work cannot look finished. A Dev's ticket that names
// "part N of ID" while a ticket for that part exists is a note on it: the PM files the parts (existingPart). Pure: relay/tickets.ts
// reads the PR text and the Board and asks here.
import { oneLine } from './clean.ts';

const PART = /\bpart\s+(\d{1,2})\s+of\s+(\d{1,2})\b/gi;
const NAMED = /\bpart\s+(\d{1,2})\s+of\s+#?(\d{1,6})\b/gi;
const OPEN = ['triage', 'ready', 'started', 'done'];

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
      if (seen.has(t.id) || !OPEN.includes(t.status) || !(t.blockedBy || []).some((b) => seen.has(b))) continue;
      seen.add(t.id); grew = true;
    }
  }
  return seen.size - 1;
}

function owed(ticket, all, prText) {
  const part = partOf(prText);
  if (!part) return null;
  const need = part.of - part.n, have = laterOf(ticket, all);
  if (have >= need) return null;
  return 'Its PR says part ' + part.n + ' of ' + part.of + ', and ' + (need - have) + ' of the ' + need + ' later parts ' + ((need - have) === 1 ? 'is' : 'are') +
    ' not on the Board. File each as a ticket blocked by the part before it, and this one closes.';
}

const prText = (pr) => oneLine((pr && pr.title) + ' ' + (pr && pr.body), 8000);

export { existingPart, namedParts, partOf, laterOf, owed, prText };
