// The form of a ticket body, in one place (ticket 2427, part 1 of 4; the relay's own templates, the title cut, the
// needs-detail mark and the reviewer's size limits are tickets 2431, 2432 and 2433). It has no state and no imports.
// PARTS are the six headings, in this order: Why, What to build, Acceptance criteria, How to verify, Blocked by, Out of scope.
// An optional last heading, Notes from the session (NOTES), keeps what a proposing session knew: files, PR, test names.
// formOf(body) reads the lines that start with 1 to 6 # and a part's name (any case, an optional colon at the end) and says
// which parts have text under them: { has, lacking, ok }. A heading with nothing under it before the next heading counts
// as missing. Text before the first heading, or under no heading, belongs to no part. A heading inside a fenced block
// does not count. cutTitle(full, max) cuts a long title at a word outside any bracket or double quote and gives the full sentence as lead,
// which withLead(lead, text, max) puts first in the body, keeping the whole of the lead and cutting the end of the text to fit max; formBody(parts) writes the form from the facts given and leaves out a part with none. lackingWords(form) is the sentence the relay says to the PM. TEMPLATE (the six headings, each with a
// needsDetail(body) is true when a part is missing: the mark "needs detail" (ticket 2427 part 3) that relay/tickets.ts sets on a ticket at filing and clears when an edit makes the body whole, and that relay/metrics-plan.ts counts as the share filed with all parts.
// line on what goes under it) and EXAMPLE (a short filled ticket) are what the PM's three briefs show as lines of their
// own (relay/pm-brief.ts), so the brief and the check cannot differ. See relay/test/ticket-form.test.ts.
const PARTS = [
  { name: 'Why', hint: 'the problem, who it hurts, the evidence (a jam, a ticket, a PR)' },
  { name: 'What to build', hint: 'the behavior a user sees, not a list of files' },
  { name: 'Acceptance criteria', hint: 'a check box list, each testable by itself, each naming where it is tested' },
  { name: 'How to verify', hint: 'what a person runs or looks at' },
  { name: 'Blocked by', hint: 'the tickets it waits for, or none' },
  { name: 'Out of scope', hint: 'what this ticket does not do, or none' },
];
const NOTES = 'Notes from the session';

const key = (s) => String(s).toLowerCase().replace(/[^a-z]+/g, ' ').trim();
const HEADING = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*:?[ \t]*#*[ \t]*$/;

function formOf(body) {
  const text = new Map<string, string>();
  let current: string | null = null, fenced = false;
  for (const raw of String(body || '').split(/\r?\n/)) {
    if (/^ {0,3}(```|~~~)/.test(raw)) { fenced = !fenced; if (current) text.set(current, text.get(current) + raw + '\n'); continue; }
    const m = !fenced && raw.match(HEADING);
    if (m) {
      const k = key(m[1]);
      current = PARTS.some((p) => key(p.name) === k) || k === key(NOTES) ? k : null;
      if (current && !text.has(current)) text.set(current, '');
      continue;
    }
    if (current) text.set(current, text.get(current) + raw + '\n');
  }
  const has = PARTS.filter((p) => (text.get(key(p.name)) || '').trim()).map((p) => p.name);
  const lacking = PARTS.filter((p) => !has.includes(p.name)).map((p) => p.name);
  return { has, lacking, ok: lacking.length === 0 };
}

const needsDetail = (body) => !formOf(body).ok;

const lackingWords = (form) => (form.ok ? '' : 'it lacks ' + form.lacking.length + ' of the ' + PARTS.length + ' parts: ' + form.lacking.join(', '));

const TEMPLATE = PARTS.map((p) => '## ' + p.name + '\n(' + p.hint + ')').join('\n\n') + '\n\n## ' + NOTES + '\n(optional, last: the files, PR and test names the session gave)';

const EXAMPLE = [
  '## Why',
  'PR 412 was merged with a red check because the merge door read a stale run. The person had to revert it by hand.',
  '',
  '## What to build',
  'The merge door reads the newest run of the head commit and refuses the merge while it is red or still running.',
  '',
  '## Acceptance criteria',
  '- [ ] A red newest run is refused with the run named (relay/test/merge-route.test.ts).',
  '- [ ] A green newest run after an older red one is allowed (same test).',
  '',
  '## How to verify',
  'Open a PR with a failing test, press merge, and read the refusal.',
  '',
  '## Blocked by',
  'none',
  '',
  '## Out of scope',
  'How the Board shows the refusal.',
].join('\n');

const FORM_BRIEF = 'Write every ticket body in this form, with these headings on lines of their own, in this order, each with text under it ("none" is text for Blocked by and Out of scope). ' +
  'The relay refuses to file a proposal whose body lacks a part. If you use mattpocock-skills:to-tickets, do not quiz the person with its questions, since the person approves tickets on the Board, and file with ticket.ts, not gh.\n\n' + TEMPLATE + '\n\nA short filled example:\n\n' + EXAMPLE + '\n\n';
const rewriteBrief = (cli) => 'A proposal is a session\'s own words, so rewrite its body into that form before you file it: run bun ' + cli + ' decide P3 file --why \'reason\' --checked --body - <<\'EOF\', the rewritten body, then EOF. ' +
  'Put the session\'s facts (files, PR, test names) under "## ' + NOTES + '" as the last part, and keep every one. ' +
  'Where the proposal gives no fact for a part, say what you found by reading the board and the repo, or write "none"; do not make one up. ';

const OPENERS = '([{', CLOSERS = ')]}', QUOTES = '"\u201c\u201d';

function cutTitle(full, max) {
  const whole = String(full || '').replace(/\s+/g, ' ').trim();
  if (whole.length <= max) return { title: whole, lead: '' };
  let depth = 0, quoted = false, at = -1, fallback = -1, opener = -1;
  for (let i = 0; i < whole.length && i <= max; i++) {
    const c = whole[i];
    if ((OPENERS.includes(c) && !depth) || (QUOTES.includes(c) && !quoted && !depth)) opener = opener < 0 ? i : opener;
    if (OPENERS.includes(c)) depth++;
    else if (CLOSERS.includes(c)) depth = Math.max(0, depth - 1);
    else if (QUOTES.includes(c)) quoted = !quoted;
    else if (c === ' ') { fallback = i; if (!depth && !quoted && i > 0) at = i; }
  }
  const before = opener > 0 ? whole.lastIndexOf(' ', opener) : -1;
  const end = at > 0 ? at : before > 0 ? before : fallback > 0 ? fallback : max;
  return { title: whole.slice(0, end).replace(/[\s,;:-]+$/, ''), lead: whole };
}

const withLead = (lead, text, max) => (lead ? (lead + '\n\n' + text).slice(0, max) : text.slice(0, max));

function formBody(parts) {
  const out = PARTS.filter((p) => String(parts[p.name] || '').trim()).map((p) => '## ' + p.name + '\n' + String(parts[p.name]).trim());
  const notes = String(parts[NOTES] || '').trim();
  if (notes) out.push('## ' + NOTES + '\n' + notes);
  return out.join('\n\n');
}

export { needsDetail, PARTS, NOTES, TEMPLATE, EXAMPLE, FORM_BRIEF, rewriteBrief, formOf, lackingWords, cutTitle, withLead, formBody };
