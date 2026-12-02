// What a manager note is about (relay/manager-watch.js): the tickets and PRs it names, read from its words and from
// the ids the manager sent, and whether every one of them is closed, so the note can leave Needs you. Plain
// functions, so the tests run them without a relay. See docs/manual/roles.html#needs-you.
//
//   refsOf(text, ids) -> { tickets: ['684'], prs: ['815', 'https://github.com/o/r/pull/9'] }
//   settled(refs, { ticketClosed(id), prClosed(ref) }) -> true when it names something and all of it is closed
'use strict';
const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;
const MAX_REFS = 12;
const trim = (s) => String(s).replace(/[.-]+$/, '');

function refsOf(text, ids) {
  const tickets = [], prs = [];
  const add = (list, v) => { if (v && !list.includes(v) && list.length < MAX_REFS) list.push(v); };
  const words = String(text == null ? '' : text);
  for (const m of words.matchAll(PR_URL)) add(prs, m[0]);
  const bare = words.replace(PR_URL, ' ');
  for (const m of bare.matchAll(/\bPRs?\s*#?(\d+)(?:\s*(?:,|and|&)\s*#?(\d+))*/gi)) for (const n of m[0].match(/\d+/g)) add(prs, n);
  for (const m of bare.matchAll(/\btickets?\s+#?([\w.-]*\d[\w.-]*)(?:\s*(?:,|and|&)\s*#?([\w.-]*\d[\w.-]*))*/gi)) for (const n of m[0].replace(/^tickets?\s+/i, '').split(/\s*(?:,|and|&)\s*/i)) add(tickets, trim(n.replace(/^#/, '')));
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = String(raw == null ? '' : raw).trim();
    const url = id.match(PR_URL);
    if (url && url[0] === id) { add(prs, id); continue; }
    const pr = /^PR\s*#?(\d+)$/i.exec(id) || /^#(\d+)$/.exec(id);
    if (pr) add(prs, pr[1]);
    else if (/^[\w.-]{1,20}$/.test(id) && /\d/.test(id)) add(tickets, trim(id));
  }
  return { tickets, prs };
}

function settled(refs, closed) {
  if (!refs || !(refs.tickets.length + refs.prs.length)) return false;
  return refs.tickets.every((id) => closed.ticketClosed(id)) && refs.prs.every((pr) => closed.prClosed(pr));
}

module.exports = { refsOf, settled };
