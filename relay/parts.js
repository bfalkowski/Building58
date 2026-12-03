// A ticket whose merged PR says "part N of M" is one part of a split. It is not done until the
// parts after it are tickets on the Board, so lost work cannot look finished. Pure: relay/tickets.js
// reads the PR text and the Board and asks here. See docs/manual/roles.html#parts.
'use strict';
const { oneLine } = require('./clean.js');

const PART = /\bpart\s+(\d{1,2})\s+of\s+(\d{1,2})\b/gi;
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

module.exports = { partOf, laterOf, owed, prText };
