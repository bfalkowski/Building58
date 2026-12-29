// The Jira key of a ticket in the name of its branch and at the start of its PR title (ticket 2258, part 2), so the GitHub for Jira app, when installed, shows the
// branches, commits, PRs and builds on the issue. Without the app, or without a key, nothing changes: the room does what it did before.
//   keyOf({ id, jiraStore, mirrorId })  the key, or null. With Jira as the ticket store the id is the key. While Jira is the mirror, mirrorId is the key Jira gave the ticket
//                                       (relay/ticket-mirror.ts mirrorId), and it is null until the mirror has made the issue. Text that is not a key gives null.
//   branchOf(key, name)                 task/<key>-<name>, or task/<name> with no key.
//   titleOf({ ticket, jiraKey, title }) the PR title: with the Jira store "B58-123: title" (the ticket is the key); with the mirror "B58-123 2262: title"; with no key
//                                       "2262: title", as before; with no ticket the title alone. The text goes through the key scrub and oneLine.
// Tests: relay/test/jira-key.test.ts.
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';

const KEY = /^[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,9}$/;

function keyOf(s: { id?: any; jiraStore?: boolean; mirrorId?: any }): string | null {
  const given = s.jiraStore ? s.id : s.mirrorId;
  return typeof given === 'string' && KEY.test(given) ? given : null;
}

const branchOf = (key: string | null, name: string) => 'task/' + (key ? key + '-' : '') + name;

function titleOf(s: { ticket?: any; jiraKey?: any; title?: any }): string {
  const key = typeof s.jiraKey === 'string' && KEY.test(s.jiraKey) ? s.jiraKey : null;
  const ticket = s.ticket ? String(s.ticket) : '';
  const head = !ticket ? (key ? key + ': ' : '') : !key || key === ticket ? ticket + ': ' : key + ' ' + ticket + ': ';
  return oneLine(head + scrub(String(s.title || '')), 200);
}

export { keyOf, branchOf, titleOf, KEY };
