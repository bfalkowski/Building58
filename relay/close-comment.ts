// The line the relay posts on a ticket's issue when it closes the ticket, so GitHub shows the PR on the issue page
// and adds a cross-reference on the PR. closeComment(changes, pr, now) returns the text, or null when the change
// does not close the ticket:
//   status done      "Done: merged in PR #12 (url) at <time>." when the PR link is a GitHub pull URL; "Done at <time>." without one.
//                    A ticket closed as not needed names the commit and the reason.
//   status rejected  "Closed as not planned at <time>.", then why: replaced, merged or closed, naming the ticket or ticket numbers
//                    that replaced it as #n. A ticket that is replaced names the new ticket as #n.
// Every part passes through oneLine, so text from a session or a person cannot add lines or hidden characters. The GitHub store
// posts it once, when the write turns an open issue into a closed one, so a second close posts nothing.
// See relay/test/close-comment.test.ts.
import { oneLine } from './clean.ts';

const PULL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/([1-9]\d{0,9})$/;
const WHY = { replaced: 'replaced by', merged: 'merged into', closed: 'closed' };
const ref = (id) => '#' + oneLine(id, 20);

function closeComment(changes, pr, now) {
  if (!changes || (changes.status !== 'done' && changes.status !== 'rejected')) return null;
  const at = new Date(now).toISOString().replace(/\.\d+Z$/, 'Z');
  if (changes.status === 'done') {
    const link = oneLine(pr || changes.pr, 300), m = PULL.exec(link);
    if (m) return 'Done: merged in PR #' + m[1] + ' (' + link + ') at ' + at + '.';
    const nn = changes.notNeeded;
    if (nn && nn.commit) return 'Done at ' + at + ': not needed, the work is already on main in commit ' + oneLine(nn.commit, 40) + '. ' + oneLine(nn.why, 300);
    return 'Done at ' + at + '.';
  }
  const word = WHY[changes.closedAs];
  const names = (changes.closedFor || []).map(ref).join(', ');
  const why = word ? (changes.closedAs === 'closed' || !names ? ' It was ' + word + '.' : ' It was ' + word + ' ' + names + '.') : '';
  return ('Closed as not planned at ' + at + '.' + why).trim();
}
export { closeComment };
