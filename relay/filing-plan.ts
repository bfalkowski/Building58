// What the relay does with a ticket a session files, as a pure function of facts (relay/tickets.ts gathers them and carries
// the action out). The answer is { do, ... }:
//   file                the ticket is filed, with its source label (labelOf)
//   note, ticket, why   the text becomes a note on that ticket, and why says which rule: same-task or close-match
// The person's own tickets (no source), the PM's, the relay's and the Lead's are never turned into a note. A session with a task
// (a Dev's task, or the PR a reviewer reviews) files at most one ticket for it: the next one is a note on the first, unless
// that was rejected. Before that, a ticket that names the same files as an open ticket (Triage, Ready, started) and has a
// close title, or has a very close title alone, is a note on that ticket. closeTo() holds the numbers.
// source is dev, reviewer, pm, manager, lead, coo, security or relay, or null for the person (sourceOf in relay/tickets.ts).
// redMain is true when the red-main rule of relay/main-red-plan.ts approves the ticket: it is always filed (CLAUDE.md rule 1).
// labelOf gives the source label of a ticket a session files: dev, reviewer, pm or manager. Lead, COO and security files none.
import { words, share } from './ticket-twins.ts';

const OPEN = ['triage', 'ready', 'started'];
const TITLE_SHARE = 0.6, TITLE_WORDS = 3, FILE_TITLE_SHARE = 0.4, FILE_TITLE_WORDS = 2;
const FREE = ['pm', 'relay', 'coo', 'security', 'lead'];
const LABELS = ['dev', 'reviewer', 'pm', 'manager'];

const filesOf = (text) => new Set((String(text || '').match(/(?:[\w.-]+\/)+[\w.-]*\w\.[a-z]{1,5}\b/g) || []).map((f) => f.replace(/^\.\//, '').toLowerCase()));
function closeTo(a, b) {
  const title = share(words(a.title), words(b.title));
  const af = filesOf(a.title + '\n' + a.body), bf = filesOf(b.title + '\n' + b.body);
  const sameFile = [...af].some((f) => bf.has(f));
  const near = (title.share >= TITLE_SHARE && title.both >= TITLE_WORDS) || (sameFile && title.share >= FILE_TITLE_SHARE && title.both >= FILE_TITLE_WORDS);
  return near ? title.share : null;
}
function labelOf(source) { return LABELS.includes(source) ? source : null; }

function plan({ source, redMain, taskKey, filed, open, ticket }: Record<string, any>) {
  if (!source || redMain || FREE.includes(source)) return { do: 'file' };
  const first = taskKey ? (filed || []).find((t) => t.fromTask === taskKey && t.status !== 'rejected') : null;
  if (first) return { do: 'note', ticket: first.id, why: 'same-task' };
  let best = null;
  for (const t of open || []) {
    if (!OPEN.includes(t.status) || t.repo !== ticket.repo) continue;
    const score = closeTo(ticket, t);
    if (score !== null && (!best || score > best.score)) best = { score, t };
  }
  return best ? { do: 'note', ticket: best.t.id, why: 'close-match' } : { do: 'file' };
}

export { plan, labelOf, closeTo, filesOf, LABELS, TITLE_SHARE };
