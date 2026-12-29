// What counts as news on a PR for its Dev, and which comments are settled, decided from data (relay/pr-comments.ts
// calls it). Plain functions with no side effects, so the tests give each comment and each thread with no relay and no gh.
//
//   trustedItem({ self, by, association }) -> whether a comment may reach the Dev: the room's own login, the repo's
//     Actions bot, or an OWNER, MEMBER or COLLABORATOR. Anyone else is noted and never passed on.
//   isNews({ own }, item) -> whether a comment is news for the Dev: trusted, not one the Dev's own session posted, not
//     one that starts with a mark of the room (the Dev's reply, the told line, the ready line, the Exhibit summary), and
//     not an empty COMMENTED review.
//   inlineSettled(threads, id) -> whether an inline comment is resolved, outdated, or gone from the threads read. A
//     comment missing from a page of threads that has a next page is not called gone.
//   reviewSettled(read) -> whether a comment or review no longer stands: gh answered 404 (read.notFound), or the review is DISMISSED.
import { MARK as READY_MARK } from './ready-plan.ts';
import { MARK as EXHIBIT_MARK } from './exhibit.ts';
import { MARK as ACCEPTANCE_MARK } from './acceptance-plan.ts';

const DEV_MARK = '<!-- office:dev -->', TOLD_MARK = '<!-- office:told-dev -->';
const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const WORKFLOWS = 'github-actions[bot]';
const MARKS = [DEV_MARK, TOLD_MARK, READY_MARK, EXHIBIT_MARK, ACCEPTANCE_MARK];

const trustedItem = (i) => !!i.self || i.by === WORKFLOWS || TRUSTED.includes(i.association);

function isNews(r, item) {
  if (!item.trusted) return false;
  if (r.own.includes(item.url)) return false;
  if (MARKS.some((m) => item.body.startsWith(m))) return false;
  if (item.kind === 'r' && item.state === 'COMMENTED' && !item.body.trim()) return false;
  return true;
}

function inlineSettled(threads, id) {
  const state = new Map();
  for (const t of threads.nodes) for (const c of (t && t.comments && t.comments.nodes) || []) if (c && c.databaseId != null) state.set(String(c.databaseId), !!(t.isResolved || t.isOutdated));
  return state.has(String(id)) ? state.get(String(id)) : !(threads.pageInfo && threads.pageInfo.hasNextPage);
}

const reviewSettled = (read) => !!read.notFound || read.state === 'DISMISSED';

export { trustedItem, isNews, inlineSettled, reviewSettled, DEV_MARK, TOLD_MARK };
