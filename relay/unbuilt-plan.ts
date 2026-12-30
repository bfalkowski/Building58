// A PR that says a part of its ticket is not built must name a ticket or a proposal for that part (ticket 2460, lesson L-18).
// A plain function with no side effects, so the tests hand it the PR description.
//
//   unbuiltOf(body) -> the lines of the description that say a part is not built and name no ticket id and no proposal id
//   typedText(pr, lines) -> what the relay tells the Dev, once for each set of lines
// A line says it when it has "not built", "not in this PR", "left for later", "not done here" or "needs its own ticket". It names a
// ticket with "ticket 2500", "#2500", a key such as B58-123 or T-12, or a proposal such as P4. The review of the PR waits until
// no such line is left (relay/reviews.ts, passes). Whether the part should have been built is the reviewer's to judge.
import { oneLine, keepLines } from './clean.ts';

const SAYS = /\bnot\s+built\b|\bnot\s+in\s+this\s+(?:PR|pull\s+request)\b|\bleft\s+for\s+later\b|\bnot\s+done\s+here\b|\bneeds?\s+its\s+own\s+ticket\b/i;
const NAMES = /\bticket\s+#?\w*\d|#\d+|\b[A-Z][A-Z0-9]*-\d+\b|\bP\d+\b|\bproposal\s+#?\w*\d/i;
const CUT = 20000;

function unbuiltOf(body: unknown): string[] {
  const out: string[] = [];
  for (const line of keepLines(String(body || ''), CUT).split('\n')) {
    const t = line.trim();
    if (t && SAYS.test(t) && !NAMES.test(t)) out.push(oneLine(t, 200));
  }
  return out;
}

const typedText = (pr: string, lines: string[]) => oneLine('The review of ' + pr + ' has not started: its description says a part is not built and names no ticket for it. Put a ticket id or a proposal id on each of these lines (file the work with ticket.ts create, then write "ticket 123" or "P4" on the line), or build the part, and edit the description with gh pr edit. ' + lines.map((l) => '"' + l + '"').join(' '), 1200);

export { unbuiltOf, typedText };
