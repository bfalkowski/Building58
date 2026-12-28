// Whether the relay opens a task's PR itself (ticket 2017). A plain function with no side effects, so the tests hand it the facts.
// Claude Code's auto mode can refuse a Dev's gh pr create with no detail, and a Dev with pushed work and no PR is the same end as a Dev
// that built nothing. So when a Dev's turn has ended (idle, or its session gone) with its branch pushed, commits ahead of its base, no
// PR and no try yet at this head, relay/pr-open.ts opens the PR with the room's App.
//
//   planOf({ pr, stopped, dev, idleMs, pushed, ahead, bodyFile, commits, ticket, title, tried })
//     dev       the Dev's liveness state: only idle and gone open a PR
//     idleMs    how long it has been idle: an idle Dev may be about to run its own gh pr create, so it gets MIN_IDLE_MS (60 s, or RELAY_PR_OPEN_IDLE_MS for a test) first
//     stopped   the person stopped the task: nothing opens
//     bodyFile  the text of BODY_FILE in the Dev's checkout, or ''
//     commits   the commit messages of the branch, used when the file is empty
//   -> { act: null, why } or { act: 'open', from: 'file' | 'commits', title, body }
// The Dev writes the body to BODY_FILE with the Write tool first, so it survives a refused command. The body always holds the line
// "Ticket: #id" for a ticket whose id is safe text, and the title starts with the ticket and a colon, as the Dev's brief says.
import { keepLines, oneLine } from './clean.ts';
import { isTicketId } from './ticket-id.ts';

const BODY_FILE = '.pr-body.md';
const BODY_CUT = 20000;
const MIN_IDLE_MS = process.env.RELAY_PR_OPEN_IDLE_MS ? Number(process.env.RELAY_PR_OPEN_IDLE_MS) || 0 : 60000;
const TRIES = 3;
const nothing = (why: string) => ({ act: null as 'open' | null, why, from: '', title: '', body: '' });

function planOf(s) {
  if (s.pr) return nothing('it has a PR');
  if (s.stopped) return nothing('the person stopped it');
  if (s.dev !== 'idle' && s.dev !== 'gone') return nothing('its Dev is at work');
  if (s.dev === 'idle' && !(s.idleMs >= MIN_IDLE_MS)) return nothing('its Dev went idle a moment ago and may still make the PR');
  if (!s.pushed) return nothing('its branch is not pushed');
  if (!(s.ahead > 0)) return nothing('its branch has no commits ahead of its base');
  if (s.tried) return nothing('the relay tried at this head');
  const file = keepLines(s.bodyFile, BODY_CUT).trim();
  const from = file ? 'file' : 'commits';
  let body = file || keepLines(s.commits, BODY_CUT).trim();
  const link = isTicketId(s.ticket) ? 'Ticket: #' + s.ticket : '';
  if (link && !body.split('\n').some((l) => l.trim() === link)) body += '\n\n' + link;
  const title = oneLine((s.ticket ? s.ticket + ': ' : '') + s.title, 200);
  return { act: 'open' as 'open' | null, why: '', from, title, body };
}

export { planOf, BODY_FILE, MIN_IDLE_MS, TRIES };
