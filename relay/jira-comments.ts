// The room's comments on a Jira ticket (ticket 2197, part 2). With RELAY_TICKET_STORE=jira, each change of state of the task of a ticket adds one short
// comment to the Jira ticket: the state and, once there is one, the PR link. relay/tickets.ts calls observe from the task events.
//   observe(channel, task, kind, merged?)   kind is 'created' (Started), 'pr' (PR opened) or 'state'. A state gives a comment for in_review (In review), changes_requested
//                                           (the review asked for changes), waiting_on_you (handed to the person) and done (Merged when merged is true, else Done).
//                                           building and queued give none. A state that is the same as the last one commented on that ticket gives no second comment,
//                                           and the last state is kept in a file (RELAY_JIRA_COMMENTS_FILE), so a restart does not repeat it.
//                                           A PR link is its own state: a new link is a new comment.
//   The comment goes through store.addNote, which is the queue of relay/jira-outbox.ts: while Jira is down the comment is kept there and sent later, and the task is
//   never held, since observe never throws and nobody awaits it. A comment the store refuses (it throws) is logged, and the state is not marked, so the next change tries again.
//   options.who(channel, task) names the session that has the task (relay/jira-board.ts); a comment other than Merged and Done ends with ` By: NAME.` when there is one. Only the name, never a session's words.
//   Text goes through oneLine. A task with no ticket gives nothing.
//   Three more comments (ticket 2257, part 2), each one for one event, each through keepLines, scrub and a limit, and each sent the same way, so a store that refuses one is logged and the next still goes:
//   evidence(channel, task, { body, head })   the Evidence section of the PR description (the heading that names evidence, up to the next heading of its level or above), the Dev's words cut to EVIDENCE_LIMIT with the PR link
//                                             for the rest. A PR with no such section, or an empty one, gives one comment that says no evidence was given. One comment for each head. relay/tickets.ts calls it when the PR opens and
//                                             at each review verdict, with the head the review looked at.
//   review(channel, task, { url, kind, body })  the verdict (kind), the count of blocking and of other fix-now findings, the Criteria list with met or not met for each line (relay/autopilot-plan.ts criteriaListOf), and the link
//                                             to the review comment. One comment for each review comment link.
//   ci(channel, task, { checks, url })        at the merge, one line: how many checks ran, whether all were green, and the run link. checks is the PR's statusCheckRollup. One for each PR.
//   The store is any object with addNote. With the Jira store it is the store itself; while Jira is the mirror it is { addNote: mirror.comment }, so the same comments
//   reach Jira through the queue of relay/ticket-mirror.ts, in order with the notes (ticket 2257, part 1).
// Tests: relay/test/jira-comments.test.ts, relay/test/jira-mirror-comments.test.ts.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine, keepLines } from './clean.ts';
import { scrub } from './scrub.ts';
import { criteriaListOf } from './autopilot-plan.ts';
import { findingsOf } from './round-gate.ts';

const EVIDENCE_LIMIT = 1500, REVIEW_LIMIT = 3000;
const stateOf = (c: any) => String(c.conclusion || c.state || '').toUpperCase();
const OK = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);
const cut = (text: string, limit: number) => keepLines(scrub(text), limit * 2).trim().slice(0, limit);

function evidenceOf(body: string): string {
  const lines = String(body || '').split(/\r?\n/);
  let from = -1, level = 0, fenced = false;
  const picked: string[] = [];
  for (const raw of lines) {
    if (/^ {0,3}(```|~~~)/.test(raw)) fenced = !fenced;
    const h = fenced ? null : raw.match(/^ {0,3}(#{1,6})[ \t]+(.*)$/);
    if (from < 0) {
      if (h && /^evidence\b/i.test(h[2].replace(/[*_`:]/g, '').trim())) { from = 1; level = h[1].length; }
      continue;
    }
    if (h && h[1].length <= level) break;
    picked.push(raw);
  }
  return picked.join('\n').trim();
}
export function evidenceLine(body: string, link: string | null): string {
  const mine = cut(evidenceOf(body), EVIDENCE_LIMIT + 1), more = link ? ' PR: ' + link : '';
  if (!mine) return 'Evidence: none was given in the PR description.' + more;
  const long = mine.length > EVIDENCE_LIMIT;
  return 'Evidence from the PR description:\n' + mine.slice(0, EVIDENCE_LIMIT) + (long ? '\n...' : '') + (long && link ? '\nThe rest is in the PR: ' + link : more ? '\n' + more.trim() : '');
}
export function reviewLine(review: { kind?: string; body?: string; url?: string }): string {
  const found = findingsOf(review.body || ''), blocking = found.filter((f) => f.blocking).length;
  const list = criteriaListOf(review.body || '');
  const criteria = list ? [...list.entries()].sort((a, b) => a[0] - b[0]).map(([n, c]) => n + '. ' + (c.status === 'met' ? 'met' : 'not met') + (['met', 'not met'].includes(c.status) ? '' : ' (' + c.status + ')') + ': ' + c.text).join('\n') : 'no Criteria list in the review';
  const text = 'Review verdict: ' + (review.kind || 'not stated') + '. Blocking findings: ' + blocking + '. Fix-now findings: ' + (found.length - blocking) + '.\nCriteria:\n' + criteria;
  return cut(text, REVIEW_LIMIT) + (review.url ? '\nReview: ' + oneLine(review.url, 300) : '');
}
export function ciLine(checks: any[], url: string | null): string {
  const all = Array.isArray(checks) ? checks : [], bad = all.filter((c) => !OK.has(stateOf(c)));
  const names = [...new Set(all.map((c) => oneLine(c.name || c.context, 60)).filter(Boolean))].join(', ');
  const head = all.length ? 'CI at the merge: ' + all.length + ' checks ran (' + names + '), ' + (bad.length ? 'not all green: ' + bad.map((c) => oneLine(c.name || c.context, 60)).join(', ') + '.' : 'all green.') : 'CI at the merge: no checks were reported.';
  return cut(head, 1000) + (url ? ' Run: ' + oneLine(url, 300) : '');
}

const WORDS: Record<string, string> = {
  started: 'Started: the room began work on this ticket.',
  in_review: 'In review.',
  changes_requested: 'The review asked for changes.',
  waiting_on_you: 'Handed to the person: the room waits on them.',
  merged: 'Merged.',
  done: 'Done.'
};

function line(key: string, pr: string | null, who?: string | null) {
  const text = key.startsWith('pr ') ? 'PR opened.' : WORDS[key];
  return oneLine(text + (pr ? ' PR: ' + pr : '') + (who && key !== 'merged' && key !== 'done' ? ' By: ' + who + '.' : ''), 400);
}

function create(options: { store: any; file?: string; log?: Function; who?: Function }) {
  const file = options.file || state.file('jira-comments.json', 'RELAY_JIRA_COMMENTS_FILE');
  const log = options.log || ((text: string) => console.error(text));
  const owns = claim(file);
  const last = new Map<string, string>(Object.entries(owns ? files.load(file, {}, files.isRecord) as Record<string, string> : {}).filter(([, v]) => typeof v === 'string'));
  const save = () => {
    if (!owns) return;
    try { files.save(file, Object.fromEntries(last)); } catch (e) { log('Could not save the Jira comments file ' + file + ': ' + e.message); }
  };
  const keyOf = (kind: string, task: any, merged: boolean) => {
    if (kind === 'created') return 'started';
    if (kind === 'pr') return task.pr ? 'pr ' + task.pr : null;
    if (task.state === 'done') return merged ? 'merged' : 'done';
    return ['in_review', 'changes_requested', 'waiting_on_you'].includes(task.state) ? task.state : null;
  };
  async function send(channel: string, task: any, part: string, key: string | null, text: () => string) {
    if (!task || !task.ticket) return;
    const slot = channel + '/' + task.ticket + ' ' + (task.ticketAt || '') + part;
    if (!key || last.get(slot) === key) return;
    const before = last.get(slot);
    last.set(slot, key);
    try {
      await options.store.addNote(channel, task.ticket, { by: 'the relay', text: text() });
      save();
    } catch (e) {
      if (before === undefined) last.delete(slot); else last.set(slot, before);
      log('Could not comment on ' + task.ticket + ' in Jira: ' + oneLine(e && e.message, 200));
    }
  }
  const observe = (channel: string, task: any, kind: string, merged = false) => send(channel, task, '', task && task.ticket ? keyOf(kind, task, merged) : null, () => line(keyOf(kind, task, merged) as string, task.pr || null, options.who ? options.who(channel, task) : null));
  const evidence = (channel: string, task: any, got: { body?: string; head?: string }) => send(channel, task, ' evidence', got && got.head ? 'evidence ' + got.head : null, () => evidenceLine(got.body || '', task.pr || null));
  const review = (channel: string, task: any, got: { url?: string; kind?: string; body?: string }) => send(channel, task, ' review', got && got.url ? 'review ' + got.url : null, () => reviewLine(got));
  const ci = (channel: string, task: any, got: { checks?: any[]; url?: string | null }) => send(channel, task, ' ci', task && task.pr ? 'ci ' + task.pr : null, () => ciLine(got.checks || [], got.url || null));
  return { observe, evidence, review, ci };
}

export { create, line, evidenceOf };
