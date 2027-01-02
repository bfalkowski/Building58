// A ticket store on Jira Cloud (REST API version 3), so a room can keep its tickets in Jira while code and pull
// requests stay on GitHub. It is off unless the relay starts with RELAY_TICKET_STORE=relay/ticket-stores/jira.ts.
// It never calls the real Jira in a test: relay/test/fake-jira.ts stands in.
//
// Settings (each can also be given to open() as url, project, user, token, statusMap):
//   RELAY_JIRA_URL      the site address, https://name.atlassian.net (http only for localhost)
//   RELAY_JIRA_PROJECT  the project key. KEY is the room channel's project, or office=KEY,demo=KEY2 for one project
//                       for each channel named. A channel with no project has no tickets and cannot file one. The id of a
//                       ticket is the issue key as text, such as KEY-12, and an id of another project is no ticket here.
//   RELAY_JIRA_USER     the account email, and RELAY_JIRA_TOKEN the API token, sent as basic auth. The token is never logged.
//   RELAY_JIRA_STATUS_MAP  JSON that maps a room status to the name of a status in the project, merged over the default:
//                       triage, ready and parked to To Do, started to In Progress, done and rejected to Done. The default
//                       works in a project with only those three statuses and no change in Jira.
//   RELAY_JIRA_AGENT_FIELD the name of a text field (such as Agent) to fill with the worker's name; empty by default, which writes none
//   RELAY_JIRA_FIELD_REVIEWER, _PR_LINK, _REVIEW_ROUNDS, _FINDINGS_FIXED, _TOKENS and _MERGE_COMMIT: the name of a field of the project (text, or number for rounds, findings and tokens) for each of the room's own facts
//                       (open()'s fieldNames takes the same by key). A fact with no setting, a field the project lacks, or an empty value is skipped. relay/jira-facts.ts.
//   RELAY_JIRA_ISSUE_TYPE  the type of an issue the room files when its kind has no type of its own, or the project lacks that type (Task)
//   RELAY_JIRA_JAM_TYPE    the issue type, or else the label, of a ticket of kind jam (none: a jam gets the default type)
//   The type of each kind (bug Bug, feature Story, docs and tests Task, a container ticket Epic) is read from the project's types: relay/jira-types.ts.
//   RELAY_JIRA_BOARD    the id of the project's board, set by relay/server.ts when the start check finds the Backlog or Sprints feature on (open()'s board: { id, sprints }), and RELAY_JIRA_BOARD_SPRINTS=1
//                       when Sprints is on. With it, create puts the new issue on the board after it is written: with Sprints into the active sprint (POST /rest/agile/1.0/sprint/ID/issue), else (Backlog only,
//                       or no active sprint) out of the backlog to the board's first column (POST /rest/agile/1.0/board/ID/issue). A refusal (a 4xx) is logged and the ticket is still created; a Jira that
//                       does not answer fails the create as any other write of it, so the mirror's queue makes it again. With no board set no request is made. It never makes a sprint.
//   RELAY_JIRA_CACHE_MS (10 seconds) and RELAY_JIRA_FULL_READ_MS (5 minutes), as for the GitHub store.
//
// changes(project, since) is the reader of what changed in Jira since the last look (relay/jira-changes.ts), and account(project)
// the account id of the API token, for start by assignee (relay/jira-assign.ts).
//
// How a ticket is kept:
//   title      the issue's summary
//   body       the issue's description in Jira's document format (ADF) (ticket 2428). It starts with one line, "Filed by the person." (or the PM, the
//              relay, a named session), since the reporter field cannot say it. Then the body as structure, with no empty paragraph: a blank line only
//              ends a block, a part name (What to build, Acceptance criteria, Blocked by, Out of scope, with or without "#", bold or a colon) is a heading,
//              "# " to "###### " a heading, a run of "- " or "1. " lines a list, a ``` fence a code block, `name` code, [text](https://address) and a bare
//              https address a link, and lines that follow each other one paragraph. The exact body text is kept in the room property (_desc, with a hash of the
//              description as flattened), so the room reads back the words it wrote; when the description no longer matches (someone edited it in Jira), the body
//              is the description flattened to text, a line for each block. A description is written only when the body changes, so an old ticket keeps what it has.
//              Comments and the work log still go through toAdf (a line a paragraph).
//   status     the label b58-triage, b58-ready, b58-started, b58-done, b58-rejected or b58-parked says the room's status, and
//              the issue is moved with a transition to the project's status that the map names. An issue that has no such
//              label, or whose label does not fit its Jira status (someone moved it in Jira), shows the first room status the
//              map sends to its Jira status. check() reads the project's statuses and throws, with the list of them, when a
//              status the map names is not there. Every call runs it first, so a bad map is an error at start.
//   stage      building, in_review or needs_you: where a started ticket is in the room's flow (relay/jira-board.ts). With the status label b58-started the issue is moved to the project's status of that state (the map, else a status called Building, In review or Needs you, else the status of started); relay/jira-columns.ts.
//   worker     the name of the session that has a started ticket. It is the label b58-dev-NAME, replaced when the worker changes and gone when the ticket is not started, and, when
//              RELAY_JIRA_AGENT_FIELD (or open()'s agentField) names a text field of the project, that field's value. Only the name. No Jira user is made for it.
//   priority   also Jira's own priority (High, Medium, Low for high, normal, low) when the project has a priority of that name (or when the list cannot be read), set in its own write so a screen that lacks it fails nothing. It is set when the issue has none or the room's priority changed, never over a priority a person set in Jira
//   resolution the transition to Done carries the resolution Done, a ticket rejected as replaced or merged Duplicate, any other rejected ticket Won't Do, each only when the project has it (else the transition goes with none)
//   the room's facts, components and fix version come with putLink: link.facts { reviewer, reviewRounds, findingsFixed, tokens, fixVersion } and link.files (the paths the PR changed). PR link and merge commit are filled from the
//              link itself. Each field that has a setting is written in its own PUT, so one Jira refuses (a 4xx) is logged and the others go on. The components are the project's own components named relay, office, shared, docs or deploy
//              for a changed folder of that name; the fix version is the project's version of that name. A component or version the project lacks is left out.
//   start date  when a ticket is first written as started, the room keeps startedAt in its property and sets the project's date field called Start date (RELAY_JIRA_START_FIELD, open()'s startField) to that day, once: a field that already has a date is left alone, and a project with no such date field gets none.
//   time in each state  Jira's own changelog holds it: each status the room moves a ticket to (the map, and the stage statuses of relay/jira-columns.ts) is a real transition, so cycle time, the control chart and the cumulative flow need no other tool.
//   work logged  when a started ticket is first written as done and the project has time tracking on (GET /configuration says timeTrackingEnabled; a login that cannot read it counts as off), one worklog of the minutes from startedAt to now, starting at startedAt, once (workLogged in the property; a worklog with the room's text is never added again).
//               Both writes are tolerated: a refusal by Jira is logged and the queue goes on.
//   b58-test   the one label with the b58- prefix that is kept when a write sets the labels: the rehearsal (relay/jira-rehearsal.ts) marks its issues with it
//   priority   the label b58-priority-high, -normal or -low (the room reads this one back)
//   blockedBy  a Jira link of type Blocks ("is blocked by"), for an id that is an issue key. Any other blocker stays in the
//              room's property.
//   the room's own fields (kind, repo, base, createdBy, fromPr, order, mark, hold, approvedBy and the rest) are one issue
//              property, b58, signed with a key kept on this computer (RELAY_TICKET_KEY_FILE, jira-store.key in the state
//              folder, or RELAY_TICKET_KEY, which wins), as the GitHub store signs its note. A property whose signature does not
//              hold is not read: the ticket has no room fields and no approval, and a write that would change one is refused
//              unless it is the person's (update with { person: true }), which signs a new property. A property with no signature at all
//              (made before signing existed) on an issue the ticket mirror made itself is not foreign: the mirror sets
//              store.owns(project, key), and the first update of such an issue reads the property as the relay's, writes the change and
//              signs it. A wrong signature is still refused, owns or not.
//              approvedAt is stamped when approvedBy becomes you or Lead, and approvedText keeps a hash of the title and the body
//              then. A read whose title or body no longer matches shows the ticket in Triage with no approval and with
//              changedOnJira: { fields }, until it is approved again.
//   notes      a comment that starts with "office-note by NAME" and a "sig HEX" line, signed with the same key and written by the
//              account this store signs in as. A comment by anyone else, or whose text was edited, is not a note, so what a
//              person types in Jira never reaches a brief.
//
//   parent     a part ("2258 part 4: Fix it") is filed under the ticket its title names (2258 part 4 of ticket 2258): in the store the issue with that number in this project, in the mirror the issue the mirror made for it
//              (the write's partParent). Under an Epic the part keeps its type; under any other type it is a Sub-task when the project has that type; else it gets no parent and nothing changes. Once the part has its parent, its summary drops the
//              prefix "2258 part 4: " and the room property keeps it as partPrefix, with the number as part, so the room's title reads the same as before. A parent Jira refuses is no error: the part keeps its prefix. relay/jira-relations.ts.
//   epic       the ticket that was cut into parts is an Epic in Jira (ticket 2258, part 5). When a part is filed under a ticket of another type (a Task, also one the PM closed as cut) and the project has an Epic type, the parent's type is changed to Epic
//              first (a PUT of issuetype; only a ticket of the default type, Task, is changed), so the part keeps its own type and is its child. A project with no Epic type, or a change Jira refuses, falls back to the Sub-task above. When a part is written as done and every child of its parent is Done, a parent
//              that was closed as cut (label b58-rejected) and is not yet in the Done status is moved there and labelled b58-done, and a later write of it as rejected leaves it Done. The check reads the children with one search (parent = KEY) and does nothing when the search has more than 100 children.
//   links      the Duplicate link ("duplicates") from a ticket rejected as replaced or merged to each ticket in closedFor, and its transition to Done carries the resolution Duplicate when the project has it (sent again without it if Jira refuses it).
//              The Relates link ("relates to") from a follow-up to fromTicket, the ticket it came from, and a remote link of that relationship to fromPr, the PR. Each is made once: a link already there is not made again. A project with no such link type
//              (GET /issueLinkType) makes none, and a project with no Blocks type keeps blockedBy in the room's property. A refusal of such a link by Jira (a 4xx) is logged and does not fail the write.
//   attachments  putAttachment(project, id, { name, data }) posts one file (data is base64) to the issue's attachments (ticket 2258, part 7; relay/jira-attachments.ts decides what and how big).
//   PR links   putLink(project, id, { url, title, status, branch, mergeCommit }) posts a remote link (ticket 2258): the GitHub icon, the title, the status of open,
//              merged or closed, with the branch and merge commit in its summary. Its globalId is the PR address, so Jira updates the one link and never makes a second. A url that is not a GitHub PR is refused.
//
// A create that Jira refuses with a 400 for a type other than the default (a type that needs a field the room does not send) is sent once more with the default type.
// A write checks its blockers and its transition before it changes anything, and a create that fails after the issue was made
// deletes the issue, so a failure leaves no half-made ticket.
// list() asks for everything the first time, then only for issues changed in the last minutes since the previous read
// (updated >= -Nm, with two minutes to spare), and asks for everything again every RELAY_JIRA_FULL_READ_MS. It pages.
// A 429 waits for the Retry-After seconds Jira gives (at most 5 minutes) and tries again, up to 5 times in all. A 401 is one clear
// error, and is never tried again.
// An error that means Jira did not answer (no reply or a timeout of RELAY_JIRA_TIMEOUT_MS, 30 seconds; a 5xx; a 429 after the last try; a 408) has down: true,
// so relay/jira-outbox.ts can tell it from an error Jira gave on purpose.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { keepLines, noHidden, oneLine } from '../clean.ts';
import { scrub } from '../scrub.ts';
import { typeFor } from '../jira-types.ts';
import { partOfTitle, linkTypesOf, duplicateOf, parentFor, subtaskType, isSubtask } from '../jira-relations.ts';
import type { LinkTypes } from '../jira-relations.ts';
import * as state from '../state.ts';
import { reader } from '../jira-changes.ts';
import { FACTS, NUMBER_FACTS, namesOf, priorityOf, resolutionFor, componentsOf, factValue, sameName } from '../jira-facts.ts';
import type { Fact } from '../jira-facts.ts';
import { DEFAULT_MAP, STATUSES, STAGES, KEYS, resolve, missing, workerLabel } from '../jira-columns.ts';

const PRIORITIES = ['high', 'normal', 'low'];
const LABEL = 'b58-';
const TEST_LABEL = 'b58-test';
const PROP = 'b58';
const ISSUE = /^([A-Z][A-Z0-9_]*)-[1-9]\d{0,9}$/;
const NOTE = /^office-note by ([^\n]{1,60})\nsig ([0-9a-f]{32})\n([\s\S]*)$/;
const NATIVE = ['_desc', 'partParent', 'changedOnJira', 'id', 'title', 'body', 'status', 'priority', 'blockedBy', 'notes', 'createdAt', 'updatedAt', 'issueUrl'];
const WORKLOG = 'Time from start to merge, logged by the room.';
const jiraTime = (ms: number) => new Date(ms).toISOString().replace('Z', '+0000');
const BASE_FIELDS = 'summary,description,priority,labels,status,issuelinks,created,updated,comment,issuetype,parent';
const MAX_TRIES = 5, MAX_WAIT_MS = 5 * 60 * 1000, MAX_NOTE = 2000;
const approves = (by) => by === 'you' || by === 'Lead';
const clean = (v) => noHidden(keepLines(v));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const number = (key) => Number(String(key).split('-')[1]);

const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)/g;
const marked = (n) => { const l = (n.marks || []).find((m) => m.type === 'link' && m.attrs && m.attrs.href); return l ? '[' + (n.text || '') + '](' + l.attrs.href + ')' : n.text || ''; };
function inline(n) {
  if (!n) return '';
  if (n.type === 'text') return marked(n);
  if (n.type === 'hardBreak') return '\n';
  if (n.attrs && (n.attrs.text || n.attrs.url)) return n.attrs.text || n.attrs.url;
  return (n.content || []).map(inline).join('');
}
function lines(n, out) {
  if (!n) return;
  if (n.type === 'doc' || n.type === 'blockquote' || n.type === 'listItem') { for (const c of n.content || []) lines(c, out); return; }
  if (n.type === 'bulletList' || n.type === 'orderedList') {
    const first = Number(n.attrs && n.attrs.order) || 1;
    (n.content || []).forEach((item, i) => {
      const sub = [];
      lines(item, sub);
      sub.forEach((l, j) => out.push((j ? '  ' : n.type === 'bulletList' ? '- ' : (first + i) + '. ') + l));
    });
    return;
  }
  if (n.type === 'heading') { out.push(...('#'.repeat(Math.min(6, Math.max(1, Number(n.attrs && n.attrs.level) || 1))) + ' ' + inline(n)).split('\n')); return; }
  if (n.type === 'codeBlock') { out.push('```' + ((n.attrs && n.attrs.language) || ''), ...inline(n).split('\n').filter((l, i, all) => all.length > 1 || l !== ''), '```'); return; }
  out.push(...inline(n).split('\n'));
}
const fromAdf = (doc) => {
  if (!doc) return '';
  if (typeof doc === 'string') return doc;
  const out = [];
  lines(doc, out);
  return out.join('\n');
};
function runs(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index > at) out.push({ type: 'text', text: text.slice(at, m.index) });
    out.push({ type: 'text', text: m[1], marks: [{ type: 'link', attrs: { href: m[2] } }] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ type: 'text', text: text.slice(at) });
  return out;
}
const block = (type, text, attrs?) => Object.assign({ type }, attrs ? { attrs } : {}, text ? { content: runs(text) } : {});
const plain = (text) => ({ type: 'doc', version: 1, content: text.split('\n').map((l) => block('paragraph', l)) });
function toAdf(text) {
  if (!text) return null;
  const doc = shaped(text);
  return fromAdf(doc) === text ? doc : plain(text);
}
const PART_NAMES = ['What to build', 'Acceptance criteria', 'Blocked by', 'Out of scope'];
const PART_LINE = /^\s*(?:#{1,6}\s+|\*\*|__)?\s*(What to build|Acceptance criteria|Blocked by|Out of scope)(?:\*\*|__)?\s*(?::\s*(.*)|$)/i;
const INLINE = /\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)|`([^`\n]+)`|(https?:\/\/[^\s<>()[\]`]*[^\s<>()[\]`.,;:!?'"])/g;
function spans(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push({ type: 'text', text: text.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ type: 'text', text: m[1], marks: [{ type: 'link', attrs: { href: m[2] } }] });
    else if (m[3] !== undefined) out.push({ type: 'text', text: m[3], marks: [{ type: 'code' }] });
    else out.push({ type: 'text', text: m[4], marks: [{ type: 'link', attrs: { href: m[4] } }] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ type: 'text', text: text.slice(at) });
  return out;
}
const item = (row) => ({ type: 'listItem', content: [{ type: 'paragraph', content: spans(row.replace(/^(- |\d+\. )/, '')) }] });
function describeBody(text) {
  const rows = String(text || '').split('\n'), content = [];
  let para = [];
  const flush = () => {
    if (!para.length) return;
    const kids = [];
    para.forEach((l, i) => { if (i) kids.push({ type: 'hardBreak' }); kids.push(...spans(l)); });
    content.push({ type: 'paragraph', content: kids });
    para = [];
  };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let m;
    if (!row.trim()) { flush(); continue; }
    if ((m = /^```([\w+#.-]*)\s*$/.exec(row))) {
      const end = rows.findIndex((r, j) => j > i && r.trim() === '```');
      if (end > 0) {
        flush();
        const code = rows.slice(i + 1, end).join('\n');
        content.push({ type: 'codeBlock', ...(m[1] ? { attrs: { language: m[1] } } : {}), ...(code ? { content: [{ type: 'text', text: code }] } : {}) });
        i = end;
        continue;
      }
    }
    if ((m = PART_LINE.exec(row))) {
      flush();
      const name = PART_NAMES.find((n) => n.toLowerCase() === m[1].toLowerCase());
      content.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: name }] });
      if (m[2] && m[2].trim()) rows[i] = m[2].trim(); else continue;
      i--;
      continue;
    }
    if ((m = /^(#{1,6})\s+(.+)$/.exec(row))) { flush(); content.push({ type: 'heading', attrs: { level: m[1].length }, content: spans(m[2].trim()) }); continue; }
    const bullet = /^\s*[-*] (.+)$/.test(row), numbered = /^\s*\d{1,9}[.)] (.+)$/.test(row);
    if (bullet || numbered) {
      flush();
      const pattern = bullet ? /^\s*[-*] (.+)$/ : /^\s*\d{1,9}[.)] (.+)$/;
      const items = [];
      let j = i;
      for (; j < rows.length && pattern.test(rows[j]); j++) items.push(item(rows[j].trim().replace(/^(\d+)\) /, '$1. ').replace(/^\* /, '- ')));
      content.push(Object.assign({ type: bullet ? 'bulletList' : 'orderedList', content: items }, numbered ? { attrs: { order: Number(row.trim().split(/[.)]/)[0]) } } : {}));
      i = j - 1;
      continue;
    }
    para.push(row.trim());
  }
  flush();
  return { type: 'doc', version: 1, content };
}
const WHO = { you: 'the person', pm: 'the PM', 'the relay': 'the relay' };
const filedBy = (createdBy) => 'Filed by ' + (WHO[String(createdBy || '').toLowerCase()] || oneLine(createdBy, 60) || 'the room') + '.';
function describe(text, createdBy?) {
  const doc = describeBody(text);
  if (createdBy !== undefined) doc.content.unshift({ type: 'paragraph', content: [{ type: 'text', text: filedBy(createdBy) }] });
  return doc.content.length ? doc : null;
}
function shaped(text) {
  const rows = text.split('\n'), content = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let m;
    if ((m = /^```([\w+#.-]*)$/.exec(row))) {
      const end = rows.indexOf('```', i + 1);
      if (end > 0) {
        const code = rows.slice(i + 1, end).join('\n');
        content.push({ type: 'codeBlock', ...(m[1] ? { attrs: { language: m[1] } } : {}), ...(code ? { content: [{ type: 'text', text: code }] } : {}) });
        i = end;
        continue;
      }
    }
    if ((m = /^(#{1,6}) (.+)$/.exec(row))) { content.push(block('heading', m[2], { level: m[1].length })); continue; }
    const kind = /^- (.+)$/.test(row) ? 'bulletList' : /^\d{1,9}\. (.+)$/.test(row) ? 'orderedList' : null;
    if (kind) {
      const pattern = kind === 'bulletList' ? /^- (.+)$/ : /^\d{1,9}\. (.+)$/;
      const items = [];
      let j = i;
      for (; j < rows.length && pattern.test(rows[j]) && (kind === 'bulletList' || Number(rows[j].split('.')[0]) === Number(row.split('.')[0]) + j - i); j++) items.push({ type: 'listItem', content: [block('paragraph', rows[j].replace(/^(- |\d+\. )/, ''))] });
      content.push(Object.assign({ type: kind, content: items }, kind === 'orderedList' ? { attrs: { order: Number(row.split('.')[0]) } } : {}));
      i = j - 1;
      continue;
    }
    content.push(block('paragraph', row));
  }
  return { type: 'doc', version: 1, content };
}

function projects(spec) {
  const out = new Map();
  for (const part of String(spec || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [channel, key] = part.includes('=') ? part.split('=').map((s) => s.trim()) : ['office', part];
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error('RELAY_JIRA_PROJECT: ' + key + ' is not a project key such as KEY');
    out.set(channel, key);
  }
  return out;
}

function open(options?) {
  const o = options || {};
  const pick = (v, env) => String(v !== undefined ? v : process.env[env] || '').trim();
  const url = pick(o.url, 'RELAY_JIRA_URL').replace(/\/+$/, ''), user = pick(o.user, 'RELAY_JIRA_USER'), token = pick(o.token, 'RELAY_JIRA_TOKEN');
  const keys = projects(pick(o.project, 'RELAY_JIRA_PROJECT'));
  for (const [what, v] of [['RELAY_JIRA_URL', url], ['RELAY_JIRA_USER', user], ['RELAY_JIRA_TOKEN', token], ['RELAY_JIRA_PROJECT', keys.size ? 'x' : '']]) if (!v) throw new Error(what + ' is not set. The Jira store needs RELAY_JIRA_URL, RELAY_JIRA_PROJECT, RELAY_JIRA_USER and RELAY_JIRA_TOKEN.');
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error('RELAY_JIRA_URL must start with https://, since the token goes with every call.');
  let given = o.statusMap;
  if (given === undefined && process.env.RELAY_JIRA_STATUS_MAP) {
    try { given = JSON.parse(process.env.RELAY_JIRA_STATUS_MAP); } catch (e) { throw new Error('RELAY_JIRA_STATUS_MAP is not JSON: ' + e.message); }
  }
  const explicit = Object.assign({}, given || {});
  for (const k of Object.keys(explicit)) if (!KEYS.includes(k) || typeof explicit[k] !== 'string' || !explicit[k]) throw new Error('RELAY_JIRA_STATUS_MAP: ' + k + ' is not a room status (' + KEYS.join(', ') + ') with a Jira status name');
  const NAMES = namesOf(process.env, Object.assign({}, o.fieldNames, o.agentField !== undefined ? { agent: o.agentField } : {}));
  const START_FIELD = pick(o.startField, 'RELAY_JIRA_START_FIELD') || 'Start date';
  const TYPE = pick(o.issueType, 'RELAY_JIRA_ISSUE_TYPE') || 'Task', JAM = pick(o.jamType, 'RELAY_JIRA_JAM_TYPE');
  const msOf = (v, env, def) => { const n = Number(v !== undefined ? v : process.env[env] || def); return Number.isFinite(n) && n >= 0 ? n : def; };
  const BOARD = Number(o.board !== undefined ? o.board && o.board.id : process.env.RELAY_JIRA_BOARD) || 0;
  const BOARD_SPRINTS = o.board !== undefined ? !!(o.board && o.board.sprints) : process.env.RELAY_JIRA_BOARD_SPRINTS === '1';
  const TTL = msOf(o.cacheMs, 'RELAY_JIRA_CACHE_MS', 10000), FULL_EVERY = msOf(o.fullReadMs, 'RELAY_JIRA_FULL_READ_MS', 5 * 60 * 1000);
  const clock = o.now || Date.now;
  const TIMEOUT = msOf(o.timeoutMs, 'RELAY_JIRA_TIMEOUT_MS', 30000) || 30000;
  const doFetch = o.fetch || fetch;
  const sleep = o.sleep || ((ms) => new Promise((done) => setTimeout(done, ms)));
  const auth = 'Basic ' + Buffer.from(user + ':' + token).toString('base64');
  const KEY_FILE = o.keyFile || state.file('jira-store.key', 'RELAY_TICKET_KEY_FILE');
  const ENV_KEY = String(o.key !== undefined ? o.key : process.env.RELAY_TICKET_KEY || '');
  let secret = ENV_KEY ? crypto.createHash('sha256').update('office-ticket-key\n' + ENV_KEY).digest() : null;
  function keyNow() {
    if (secret) return secret;
    try { secret = fs.readFileSync(KEY_FILE); } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
      try { fs.writeFileSync(KEY_FILE, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch (e2) { if (e2.code !== 'EEXIST') throw e2; }
      secret = fs.readFileSync(KEY_FILE);
    }
    return secret;
  }
  const mac = (...parts) => crypto.createHmac('sha256', keyNow()).update(parts.join('\n')).digest('hex').slice(0, 32);
  const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v));
  const roomSign = (room, key) => mac('room', key, canon(room));
  const noteSign = (key, by, text) => mac('note', key, by, text);
  const fits = (a, b) => typeof a === 'string' && /^[0-9a-f]{32}$/.test(a) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const trustedRoom = (prop, key) => {
    if (!prop || typeof prop !== 'object' || Array.isArray(prop)) return null;
    const { _sig, ...rest } = prop;
    return fits(_sig, roomSign(rest, key)) ? rest : null;
  };
  const hashOf = (text) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 32);
  const textHashes = (t) => ({ title: hashOf(t.title), body: hashOf(t.body) });
  const differing = (hashes, t) => (hashes && typeof hashes === 'object' ? ['title', 'body'].filter((k) => hashes[k] !== hashOf(t[k])) : []);
  const keyOf = (project) => keys.get(project) || null;
  const idOf = (project, id) => { const k = keyOf(project); const m = ISSUE.exec(String(id)); return k && m && m[1] === k ? String(id) : null; };

  async function call(method, path, body?, allow?, form?: FormData) {
    for (let tries = 1; ; tries++) {
      let res;
      try {
        const headers: Record<string, string> = { authorization: auth, accept: 'application/json', ...(form ? { 'x-atlassian-token': 'no-check' } : { 'content-type': 'application/json' }) };
        res = await doFetch(url + (path.startsWith('/rest/') ? '' : '/rest/api/3') + path, { method, headers, body: form || (body === undefined ? undefined : JSON.stringify(body)), signal: AbortSignal.timeout(TIMEOUT) });
      } catch (e) {
        throw Object.assign(new Error('Jira did not answer ' + method + ' ' + path.split('?')[0] + ': ' + oneLine(e && e.message, 200)), { down: true });
      }
      if (res.status === 429 && tries < MAX_TRIES) {
        const after = Number(res.headers.get('retry-after'));
        await sleep(Math.min(MAX_WAIT_MS, Number.isFinite(after) && after >= 0 ? after * 1000 : 5000));
        continue;
      }
      if (res.ok) { const text = await res.text(); return text ? JSON.parse(text) : null; }
      if (allow && allow.includes(res.status)) return null;
      if (res.status === 401) throw Object.assign(new Error('Jira refused the sign-in (401). Check RELAY_JIRA_USER and RELAY_JIRA_TOKEN. Nothing was tried again.'), { status: 401 });
      let said = '';
      try { const j = JSON.parse(await res.text()); said = [].concat(j.errorMessages || [], Object.values(j.errors || {}), j.message ? [j.message] : []).join('; '); } catch (e) { said = ''; }
      throw Object.assign(new Error('Jira said ' + res.status + ' to ' + method + ' ' + path.split('?')[0] + (said ? ': ' + oneLine(said, 300) : '')), { status: res.status, down: res.status >= 500 || res.status === 429 || res.status === 408 });
    }
  }

  const factFields = new Map<Fact, { id: string; type: string }>();
  let me = null, agentId = null, agentLooked = false, linkTypes: LinkTypes | null | undefined, resolutions: string[] | null = null;
  const checked = new Map(), projectTypes = new Map<string, string[]>(), resolved = new Map<string, { base: Record<string, string>; stage: Record<string, string> }>();
  const fallback = resolve(explicit, []);
  const columnsOf = (key) => resolved.get(String(key).split('-')[0]) || fallback;
  let startId: string | null = null, timeOn = false, timingLooked = false;
  const FIELDS = () => BASE_FIELDS + (agentId ? ',' + agentId : '') + (startId ? ',' + startId : '');
  async function lookAgent() {
    if (!Object.keys(NAMES).length || agentLooked) return;
    const all = (await call('GET', '/field')) || [];
    const find = (name, types) => (Array.isArray(all) ? all : []).find((x) => x && x.custom && sameName(x.name, name) && (!x.schema || types.includes(x.schema.type)));
    const hit = NAMES.agent ? find(NAMES.agent, ['string']) : null;
    agentId = hit ? String(hit.id) : null;
    for (const k of FACTS) {
      const f = NAMES[k] && k !== 'agent' ? find(NAMES[k], [NUMBER_FACTS.includes(k) ? 'number' : 'string']) : null;
      if (f) factFields.set(k, { id: String(f.id), type: f.schema ? f.schema.type : 'string' });
    }
    agentLooked = true;
  }
  async function lookTiming() {
    if (timingLooked) return;
    let all: any = [];
    try { all = (await call('GET', '/field')) || []; } catch (e) { if (e && (e.down || e.status === 401)) throw e; }
    const hit = (Array.isArray(all) ? all : []).find((x) => x && sameName(x.name, START_FIELD) && x.schema && x.schema.type === 'date');
    startId = hit ? String(hit.id) : null;
    try { const c = await call('GET', '/configuration'); timeOn = !!c && c.timeTrackingEnabled === true; } catch (e) { if (e && (e.down || e.status === 401)) throw e; timeOn = false; }
    timingLooked = true;
  }
  async function lookLinkTypes() {
    if (linkTypes !== undefined) return;
    try {
      const found = await call('GET', '/issueLinkType');
      linkTypes = found && Array.isArray(found.issueLinkTypes) ? linkTypesOf(found.issueLinkTypes) : null;
      if (linkTypes === null) linkTypes = undefined;
    } catch (e) {
      if (e && (e.down || e.status === 401)) throw e;
    }
  }
  const blocksName = () => (linkTypes && linkTypes.blocks) || 'Blocks';
  const canBlock = () => !linkTypes || !!linkTypes.blocks;
  async function check(project) {
    const key = keyOf(project);
    if (!key) throw new Error('No Jira project keeps the tickets of channel ' + project + '. Set RELAY_JIRA_PROJECT.');
    if (!me) me = (await call('GET', '/myself')).accountId;
    await lookAgent();
    await lookTiming();
    await lookLinkTypes();
    if (!checked.has(key)) {
      const found = await call('GET', '/project/' + key + '/statuses');
      const names: string[] = [...new Set<string>((found || []).flatMap((t) => (t.statuses || []).map((s) => s.name)))];
      const got = resolve(explicit, names), lacks = missing(explicit, names);
      if (lacks.length) throw new Error('RELAY_JIRA_STATUS_MAP names a status the Jira project ' + key + ' does not have: ' + lacks.join(', ') + '. The project\'s statuses are: ' + names.join(', ') + '.');
      resolved.set(key, got);
      projectTypes.set(key, [...new Set<string>((found || []).map((t) => String(t.name || '')).filter(Boolean))]);
      checked.set(key, true);
    }
  }

  const jiraNames = (status, cols) => (status === 'started' ? [cols.base.started, ...STAGES.map((s) => cols.stage[s])] : [cols.base[status]]);
  const statusOf = (labels, jira, key) => {
    const cols = columnsOf(key);
    const mine = labels.map((l) => l.slice(LABEL.length)).find((s, i) => labels[i].startsWith(LABEL) && STATUSES.includes(s));
    if (mine && jiraNames(mine, cols).some((n) => same(n, jira))) return mine;
    return STATUSES.find((s) => jiraNames(s, cols).some((n) => same(n, jira))) || 'triage';
  };
  const workerOf = (ticket) => (ticket.status === 'started' && typeof ticket.worker === 'string' ? ticket.worker : null);
  const typeOf = (project, ticket) => typeFor(ticket, projectTypes.get(keyOf(project)) || [], { fallback: TYPE, jam: JAM });
  const labelsOf = (project, ticket, labels) => {
    const dev = workerLabel(workerOf(ticket));
    const extra = typeOf(project, ticket).label;
    const kept = labels.filter((l) => !l.startsWith(LABEL) || l === TEST_LABEL);
    return (extra && !kept.includes(extra) ? kept.concat(extra) : kept).concat(LABEL + ticket.status, LABEL + 'priority-' + ticket.priority, dev ? [dev] : []);
  };
  const stageOf = (ticket) => (ticket.status === 'started' ? (STAGES.includes(ticket.stage) ? ticket.stage : 'building') : null);
  const blockerKeys = (f) => (f.issuelinks || []).filter((l) => canBlock() && l.type && l.inwardIssue && same(l.type.name, blocksName())).map((l) => ({ id: l.id, key: l.inwardIssue.key }));
  function notesOf(f, key) {
    return ((f.comment && f.comment.comments) || []).filter((c) => c.author && c.author.accountId === me).flatMap((c) => {
      const m = NOTE.exec(fromAdf(c.body));
      return m && fits(m[2], noteSign(key, m[1], m[3])) ? [{ by: oneLine(m[1], 60), text: clean(m[3]).slice(0, MAX_NOTE), at: new Date(c.created).toISOString() }] : [];
    });
  }
  const written = (d, doc) => (d && typeof d.body === 'string' && d.flat === hashOf(fromAdf(doc)) ? d.body : clean(fromAdf(doc)));
  function ticketOf(issue): Record<string, any> {
    const f = issue.fields, labels = f.labels || [];
    const room = trustedRoom(issue.properties && issue.properties[PROP], issue.key) || {};
    const priority = PRIORITIES.find((p) => labels.includes(LABEL + 'priority-' + p)) || 'normal';
    const keysIn = blockerKeys(f).map((b) => b.key);
    const rest: Record<string, any> = {};
    for (const [k, v] of Object.entries(room)) if (!NATIVE.includes(k)) rest[k] = v;
    const text = { title: (typeof room.partPrefix === 'string' ? oneLine(room.partPrefix) + ' ' : '') + oneLine(f.summary), body: written(room._desc, f.description) };
    const status = statusOf(labels, f.status && f.status.name, issue.key);
    const changed = status === 'triage' || status === 'ready' ? differing(rest.approvedText, text) : [];
    return Object.assign(rest, text, {
      id: issue.key, status: changed.length ? 'triage' : status, priority,
      blockedBy: keysIn.concat((Array.isArray(room.blockedBy) ? room.blockedBy : []).map(String)),
      notes: notesOf(f, issue.key), createdAt: new Date(f.created).toISOString(), updatedAt: new Date(f.updated).toISOString(), issueUrl: url + '/browse/' + issue.key
    }, changed.length ? { approvedBy: 'none', changedOnJira: { fields: changed } } : {});
  }
  const unsigned = (issue) => { const prop = issue.properties && issue.properties[PROP]; return !!prop && typeof prop === 'object' && !Array.isArray(prop) && Object.keys(prop).length > 0 && !('_sig' in prop); };
  const foreignRoom = (issue) => { const prop = issue.properties && issue.properties[PROP]; return !!prop && Object.keys(prop).length > 0 && !trustedRoom(prop, issue.key); };
  const copy = (t) => JSON.parse(JSON.stringify(t));
  const roomOf = (ticket) => {
    const out = {};
    for (const [k, v] of Object.entries(ticket)) if (!NATIVE.includes(k) && k !== '_sig' && v !== undefined) out[k] = v;
    const rest = (ticket.blockedBy || []).map(String).filter((b) => !canBlock() || !ISSUE.test(b));
    return rest.length ? Object.assign(out, { blockedBy: rest }) : out;
  };
  const fresh = (t) => {
    const ticket = Object.assign({ priority: 'normal', status: 'triage', blockedBy: [] }, t);
    ticket.title = oneLine(ticket.title, 255) || 'Untitled';
    ticket.body = clean(ticket.body || '').trim().slice(0, 30000);
    if (!STATUSES.includes(ticket.status)) throw new Error('Status ' + ticket.status + ' is not one of ' + STATUSES.join(', ') + '.');
    if (!PRIORITIES.includes(ticket.priority)) ticket.priority = 'normal';
    return ticket;
  };
  const readOne = (key, allow?) => call('GET', '/issue/' + key + '?fields=' + FIELDS() + ',components' + '&properties=' + PROP, undefined, allow);

  let priorities: string[] | null = null;
  async function namesAt(path) {
    try { const all = await call('GET', path); return (Array.isArray(all) ? all : []).map((r) => String(r && r.name || '')).filter(Boolean); } catch (e) { if (e && (e.down || e.status === 401)) throw e; return []; }
  }
  async function resolutionOf(name) {
    if (!name) return null;
    if (!resolutions) {
      try { const all = await call('GET', '/resolution'); resolutions = (Array.isArray(all) ? all : []).map((r) => String(r && r.name || '')).filter(Boolean); } catch (e) { if (e && (e.down || e.status === 401)) throw e; resolutions = []; }
    }
    return resolutions.find((r) => sameName(r, name)) || null;
  }
  async function transition(key, status, stage, current?, resolution?) {
    const cols = columnsOf(key);
    const want = status === 'started' ? cols.stage[stageOf({ status, stage }) as string] : cols.base[status];
    if (current && same(current, want)) return null;
    const found = await call('GET', '/issue/' + key + '/transitions');
    const hit = ((found && found.transitions) || []).find((t) => t.to && same(t.to.name, want));
    if (!hit) throw new Error('Jira has no transition for ' + key + ' to "' + want + '" (room status ' + status + (stage && status === 'started' ? ', ' + stage : '') + ').');
    const named = resolution ? await resolutionOf(resolution) : null;
    const post = (body) => call('POST', '/issue/' + key + '/transitions', body);
    if (!named) return () => post({ transition: { id: hit.id } });
    return () => post({ transition: { id: hit.id }, fields: { resolution: { name: named } } }).catch((e) => {
      if (e && e.status === 400) return post({ transition: { id: hit.id } });
      throw e;
    });
  }
  const refusedFor = (e) => !!e && Number.isInteger(e.status) && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
  const tolerate = async (what, fn) => {
    try { await fn(); return true; } catch (e) {
      if (!refusedFor(e)) throw e;
      console.error('Jira refused ' + oneLine(scrub(what), 200) + ': ' + oneLine(scrub(e.message), 200));
      return false;
    }
  };
  async function onBoard(key) {
    const agile = '/rest/agile/1.0';
    if (BOARD_SPRINTS) {
      const sprints = await call('GET', agile + '/board/' + BOARD + '/sprint?state=active');
      const active = sprints && Array.isArray(sprints.values) ? sprints.values.find((x) => x && Number.isInteger(x.id)) : null;
      if (active) return call('POST', agile + '/sprint/' + active.id + '/issue', { issues: [key] });
    }
    return call('POST', agile + '/board/' + BOARD + '/issue', { issues: [key] });
  }
  const parentKeyOf = (project, ticket) => {
    if (typeof ticket.partParent === 'string' && ISSUE.test(ticket.partParent)) return ticket.partParent;
    if (self.owns) return null;
    const part = partOfTitle(ticket.title);
    if (!part) return null;
    const k = keyOf(project);
    const id = ISSUE.test(part.of) ? part.of : k + '-' + part.of;
    return idOf(project, id);
  };
  async function howOf(want, up, types) {
    const name = up.fields.issuetype && up.fields.issuetype.name;
    const how = parentFor(name, types), epic = types.find((t) => same(t, 'Epic'));
    if (how === 'child' || !same(name, TYPE) || !epic) return how;
    return (await tolerate('the type of ' + want + ' to Epic', () => call('PUT', '/issue/' + want, { fields: { issuetype: { name: epic } } }))) ? 'child' : how;
  }
  async function subtaskOf(project, ticket) {
    const want = parentKeyOf(project, ticket);
    const types = projectTypes.get(keyOf(project)) || [];
    const type = subtaskType(types);
    if (!want || !type) return null;
    const up = await readOne(want, [404]);
    return up && (await howOf(want, up, types)) === 'subtask' ? { type, parent: want } : null;
  }
  async function closeEpic(parent) {
    const up = await readOne(parent, [404]);
    if (!up || !up.fields.issuetype || !same(up.fields.issuetype.name, 'Epic') || !(up.fields.labels || []).includes(LABEL + 'rejected')) return;
    const done = columnsOf(parent).base.done;
    if (same(up.fields.status && up.fields.status.name, done)) return;
    const kids = await call('GET', '/search/jql?jql=' + encodeURIComponent('parent = ' + parent) + '&fields=status&maxResults=100');
    const list = (kids && kids.issues) || [];
    if (!kids || kids.isLast === false || !list.length || !list.every((k) => k.fields && k.fields.status && same(k.fields.status.name, done))) return;
    const move = await transition(parent, 'done', undefined, up.fields.status && up.fields.status.name, 'Done');
    if (!move) return;
    await move();
    await call('PUT', '/issue/' + parent, { fields: { labels: up.fields.labels.filter((l) => l !== LABEL + 'rejected').concat(LABEL + 'done') } });
  }
  async function linkOnce(key, type, other, f, { outward, symmetric }) {
    if (!type || !other || other === key || !ISSUE.test(other)) return;
    const there = (f && f.issuelinks || []).some((l) => l.type && same(l.type.name, type) && ((l.inwardIssue && l.inwardIssue.key === other) || (l.outwardIssue && l.outwardIssue.key === other)) && (symmetric || (outward ? !!l.outwardIssue : !!l.inwardIssue)));
    if (there) return;
    if (!(await readOne(other, [404]))) return;
    await tolerate('the ' + type + ' link of ' + key + ' to ' + other, () => call('POST', '/issueLink', { type: { name: type }, inwardIssue: { key: outward ? other : key }, outwardIssue: { key: outward ? key : other } }));
  }
  async function remoteLink(key, link, relationship, globalPrefix) {
    const url = String(link.url || '');
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d{0,9}$/.test(url)) throw Object.assign(new Error('The remote link is not a GitHub PR address.'), { status: 400 });
    const words = [link.status && 'PR ' + oneLine(link.status, 20), link.branch && 'branch ' + oneLine(link.branch, 200), link.mergeCommit && 'merge commit ' + oneLine(link.mergeCommit, 40)].filter(Boolean).join(', ');
    await call('POST', '/issue/' + key + '/remotelink', {
      globalId: globalPrefix + url,
      application: { type: 'com.github', name: 'GitHub' },
      relationship,
      object: { url, title: oneLine(link.title, 255) || url, summary: words, icon: { url16x16: 'https://github.com/favicon.ico', title: 'GitHub' }, ...(link.status ? { status: { resolved: link.status === 'merged' || link.status === 'closed', icon: { title: oneLine(link.status, 20) } } } : {}) }
    });
  }
  async function putFacts(project, key, link) {
    const put = (what, fields) => tolerate(what + ' of ' + key, () => call('PUT', '/issue/' + key, { fields }));
    const facts: Record<string, any> = Object.assign({}, link.facts && typeof link.facts === 'object' ? link.facts : {}, { prLink: link.url, mergeCommit: link.mergeCommit });
    for (const [k, field] of factFields) {
      const value = factValue(k, facts[k], field);
      if (value !== undefined) await put('the field ' + k, { [field.id]: value });
    }
    const wanted = componentsOf(link.files);
    if (wanted.length) {
      const have = await namesAt('/project/' + keyOf(project) + '/components');
      const names = wanted.map((w) => have.find((h) => sameName(h, w))).filter(Boolean) as string[];
      const now = await readOne(key, [404]);
      const kept = ((now && now.fields.components) || []).map((c) => String(c && c.name || '')).filter((c) => c && !names.includes(c));
      if (names.length) await put('the components', { components: kept.concat(names).map((name) => ({ name })) });
    }
    const version = oneLine(scrub(String(facts.fixVersion || '')), 100);
    if (version) {
      const hit = (await namesAt('/project/' + keyOf(project) + '/versions')).find((v) => sameName(v, version));
      if (hit) await put('the fix version', { fixVersions: [{ name: hit }] });
    }
  }
  async function blockersCheck(project, ticket, now) {
    const want = canBlock() ? (ticket.blockedBy || []).map(String).filter((b) => ISSUE.test(b)) : [];
    const add = want.filter((b) => !now.some((n) => n.key === b)), drop = now.filter((n) => !want.includes(n.key));
    for (const b of add) if (!(await readOne(b, [404]))) throw new Error('Blocker ' + b + ' is not an issue in Jira.');
    return { add, drop };
  }
  async function linkBlockers(key, { add, drop }) {
    for (const b of add) await call('POST', '/issueLink', { type: { name: blocksName() }, inwardIssue: { key }, outwardIssue: { key: b } });
    for (const d of drop) await call('DELETE', '/issueLink/' + d.id);
  }

  const caches = new Map();
  const cacheOf = (project) => { if (!caches.has(project)) caches.set(project, { tickets: new Map(), listedAt: 0, fullAt: 0, busy: null }); return caches.get(project); };
  const sorted = (c) => [...c.tickets.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || number(a.id) - number(b.id)).map(copy);
  async function refresh(project, c) {
    await check(project);
    const began = clock(), full = !c.listedAt || began - c.fullAt >= FULL_EVERY;
    const jql = 'project = ' + keyOf(project) + (full ? '' : ' AND updated >= -' + (Math.ceil((began - c.listedAt) / 60000) + 2) + 'm') + ' ORDER BY created ASC';
    const got = [];
    for (let token = null; ;) {
      const page = await call('GET', '/search/jql?jql=' + encodeURIComponent(jql) + '&maxResults=100&fields=' + FIELDS() + '&properties=' + PROP + (token ? '&nextPageToken=' + encodeURIComponent(token) : ''));
      got.push(...(page.issues || []));
      if (page.isLast || !page.nextPageToken) break;
      token = page.nextPageToken;
    }
    if (full) c.tickets.clear();
    for (const issue of got) c.tickets.set(issue.key, ticketOf(issue));
    c.listedAt = began;
    if (full) c.fullAt = began;
  }
  const keep = (project, t) => { cacheOf(project).tickets.set(t.id, t); return copy(t); };

  async function write(project, key, ticket, issue, person?, repair?) {
    const f = issue ? issue.fields : null;
    const before = issue ? ticketOf(issue) : null;
    const now = f ? blockerKeys(f) : [];
    const foreign = !person && issue && foreignRoom(issue);
    if (foreign) {
      const held = Object.keys(ticket).filter((k) => !NATIVE.includes(k) && JSON.stringify(ticket[k]) !== JSON.stringify(before[k]));
      if (held.length) throw Object.assign(new Error('Issue ' + key + ' has a property this relay\'s key did not sign, so its ' + held.join(', ') + ' cannot change. Check RELAY_TICKET_KEY_FILE, or take the property out of the issue.'), { refused: true });
    }
    const links = await blockersCheck(project, ticket, now);
    if (ticket.status === 'rejected' && f && f.issuetype && same(f.issuetype.name, 'Epic') && (f.labels || []).includes(LABEL + 'done') && same(f.status && f.status.name, columnsOf(key).base.done)) ticket.status = 'done';
    const dupOf = duplicateOf(ticket);
    const move = await transition(key, ticket.status, ticket.stage, f && f.status.name, resolutionFor(ticket));
    if (move) await move();
    await linkBlockers(key, links);
    let parent = (f && f.parent && f.parent.key) || null;
    const want = parentKeyOf(project, ticket);
    if (want && want !== key && want !== parent && (projectTypes.get(keyOf(project)) || []).some((t) => same(t, 'Epic') || subtaskType([t]))) {
      const up = await readOne(want, [404]);
      const type = f && f.issuetype && f.issuetype.name;
      const how = up && await howOf(want, up, projectTypes.get(keyOf(project)) || []);
      if (how === 'child' || (how === 'subtask' && isSubtask(type))) {
        if (await tolerate('the parent ' + want + ' of ' + key, () => call('PUT', '/issue/' + key, { fields: { parent: { key: want } } }))) parent = want;
      }
    }
    if (parent && ticket.status === 'done' && partOfTitle(ticket.title)) await tolerate('the closing of ' + parent, () => closeEpic(parent));
    const part = parent ? partOfTitle(ticket.title) : null;
    if (part) Object.assign(ticket, { partPrefix: part.prefix.trim(), part: part.n }); else { delete ticket.partPrefix; delete ticket.part; }
    const summary = part ? part.rest : ticket.title;
    if (dupOf && ticket.closedAs && linkTypes && linkTypes.duplicate) for (const other of (ticket.closedFor || []).map(String)) await linkOnce(key, linkTypes.duplicate, other, f, { outward: true, symmetric: false });
    if (linkTypes && linkTypes.relates && typeof ticket.fromTicket === 'string') await linkOnce(key, linkTypes.relates, ticket.fromTicket, f, { outward: false, symmetric: true });
    if (typeof ticket.fromPr === 'string' && /^https:\/\/github\.com\//i.test(ticket.fromPr)) {
      const there = await call('GET', '/issue/' + key + '/remotelink');
      const id = 'b58-from=' + ticket.fromPr;
      if (!(Array.isArray(there) ? there : []).some((l) => l && l.globalId === id)) await tolerate('the link of ' + key + ' to PR ' + oneLine(ticket.fromPr, 100), () => remoteLink(key, { url: ticket.fromPr, title: 'PR ' + ticket.fromPr.split('/').pop() }, 'relates to', 'b58-from='));
    }
    const labels = labelsOf(project, ticket, (f && f.labels) || []);
    const fields: Record<string, any> = {};
    if (!f || oneLine(f.summary) !== summary) fields.summary = summary;
    const kept = issue && trustedRoom(issue.properties && issue.properties[PROP], key);
    let desc = (kept && kept._desc) || null;
    if (!before || before.body !== ticket.body) {
      const doc = describe(ticket.body, ticket.createdBy);
      fields.description = doc;
      desc = doc && ticket.body.length < 12000 ? { flat: hashOf(fromAdf(doc)), body: ticket.body } : null;
    }
    if (!f || JSON.stringify(labels.slice().sort()) !== JSON.stringify(f.labels.slice().sort())) fields.labels = labels;
    if (agentId) {
      const want = workerOf(ticket), have = (f && typeof f[agentId] === 'string' && f[agentId]) || null;
      if (have !== want) fields[agentId] = want;
    }
    if (ticket.startedAt && !Number.isFinite(Date.parse(ticket.startedAt))) delete ticket.startedAt;
    if (ticket.status === 'started' && !ticket.startedAt) ticket.startedAt = new Date(clock()).toISOString();
    if (Object.keys(fields).length) await call('PUT', '/issue/' + key, { fields });
    if (startId && ticket.status === 'started' && !(f && f[startId])) await tolerate('the start date of ' + key, () => call('PUT', '/issue/' + key, { fields: { [startId as string]: String(ticket.startedAt).slice(0, 10) } }));
    if (timeOn && ticket.status === 'done' && ticket.startedAt && !ticket.workLogged) {
      const spent = Math.max(60, Math.round((clock() - Date.parse(ticket.startedAt)) / 60000) * 60);
      const logged = await tolerate('the work logged on ' + key, async () => {
        const there = await call('GET', '/issue/' + key + '/worklog');
        if (!((there && there.worklogs) || []).some((w) => w && w.comment && fromAdf(w.comment).startsWith(WORKLOG))) await call('POST', '/issue/' + key + '/worklog', { timeSpentSeconds: spent, started: jiraTime(Date.parse(ticket.startedAt)), comment: toAdf(WORKLOG) });
      });
      if (logged) ticket.workLogged = true;
    }
    if (!priorities) priorities = await namesAt('/priority');
    const named = priorities.length ? priorities.find((n) => sameName(n, priorityOf(ticket.priority))) : priorityOf(ticket.priority);
    if (named && !(f && f.priority && (f.labels.includes(LABEL + 'priority-' + ticket.priority) || sameName(f.priority.name, named)))) await tolerate('the priority of ' + key, () => call('PUT', '/issue/' + key, { fields: { priority: { name: named } } }));
    const room = Object.assign(roomOf(ticket), desc ? { _desc: desc } : {});
    const was = Object.assign(before ? roomOf(before) : {}, kept && kept._desc ? { _desc: kept._desc } : {});
    if (!foreign && (!before || repair || foreignRoom(issue) || JSON.stringify(was) !== JSON.stringify(room))) await call('PUT', '/issue/' + key + '/properties/' + PROP, Object.assign({}, room, { _sig: roomSign(room, key) }));
    return keep(project, ticketOf(await readOne(key)));
  }

  const readers = new Map();
  const self: any = {
    name: 'jira',
    owns: null,
    check,
    async account(project) { await check(project); return me; },
    async changes(project, since?, room?) {
      await check(project);
      if (!readers.has(project)) readers.set(project, reader({ call, project: keyOf(project) as string, since, now: clock, room, text: fromAdf }));
      return readers.get(project);
    },
    async list(project) {
      if (!keyOf(project)) return [];
      const c = cacheOf(project);
      if (!c.listedAt || clock() - c.listedAt >= TTL) {
        if (!c.busy) c.busy = refresh(project, c).finally(() => { c.busy = null; });
        await c.busy;
      }
      return sorted(c);
    },
    triaged(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.status === 'triage').map((t) => ({ id: t.id, title: t.title })); },
    held(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.mark === 'hold' && t.holdUntil).map((t) => ({ id: t.id, title: t.title, status: t.status, mark: t.mark, holdReason: t.holdReason, holdUntil: t.holdUntil })); },
    parked(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.status === 'parked' && t.wake).map((t) => ({ id: t.id, title: t.title, status: t.status, parkedReason: t.parkedReason, wake: t.wake })); },
    statusOf(project, id) { const t = [...cacheOf(project).tickets.values()].find((x) => x.id === id); return t ? t.status : null; },
    readyCount(project) { const c = cacheOf(project); if (!c.listedAt) return null; return [...c.tickets.values()].filter((t) => t.status === 'ready').length; },
    async get(project, id) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      const issue = await readOne(key, [404]);
      if (!issue) { cacheOf(project).tickets.delete(key); return null; }
      return keep(project, ticketOf(issue));
    },
    async create(project, fields) {
      await check(project);
      const ticket = fresh(fields);
      for (const k of ['id', 'createdAt', 'updatedAt', 'notes']) delete ticket[k];
      if (approves(ticket.approvedBy)) Object.assign(ticket, { approvedAt: new Date(clock()).toISOString(), approvedText: textHashes(ticket) });
      const fieldsOf = (type, parent?) => ({ fields: { project: { key: keyOf(project) }, summary: ticket.title, issuetype: { name: type }, labels: labelsOf(project, ticket, []), ...(parent ? { parent: { key: parent } } : {}) } });
      const type = typeOf(project, ticket).type;
      const sub = await subtaskOf(project, ticket);
      const again = () => call('POST', '/issue', fieldsOf(type)).catch((e) => {
        if (e && e.status === 400 && type !== TYPE) return call('POST', '/issue', fieldsOf(TYPE));
        throw e;
      });
      const made = await (sub ? call('POST', '/issue', fieldsOf(sub.type, sub.parent)).catch((e) => { if (e && e.status === 400) return again(); throw e; }) : again());
      try {
        const issue = await readOne(made.key);
        const written = await write(project, made.key, ticket, Object.assign({}, issue, { fields: Object.assign({}, issue.fields, { labels: [] }) }));
        if (BOARD) await tolerate('the place of ' + made.key + ' on the board', () => onBoard(made.key));
        return written;
      } catch (e) {
        const gone = await call('DELETE', '/issue/' + made.key).then(() => true, () => false);
        throw gone || !e || typeof e !== 'object' ? e : Object.assign(e, { made: made.key });
      }
    },
    async addNote(project, id, note) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      if (!(await readOne(key, [404]))) return null;
      const by = oneLine(note.by, 60), text = clean(note.text).trim().slice(0, MAX_NOTE);
      await call('POST', '/issue/' + key + '/comment', { body: toAdf('office-note by ' + by + '\nsig ' + noteSign(key, by, text) + '\n' + text) });
      return keep(project, ticketOf(await readOne(key)));
    },
    async putLink(project, id, link) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      if (!(await readOne(key, [404]))) return null;
      await remoteLink(key, link, 'pull request', 'b58-pr=');
      await putFacts(project, key, link);
      return { ok: true };
    },
    async putAttachment(project, id, file) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      if (!(await readOne(key, [404]))) return null;
      const name = oneLine(file && file.name, 120).replace(/[\\/]/g, '_');
      if (!name || !file || typeof file.data !== 'string') throw Object.assign(new Error('The attachment has no name or no data.'), { status: 400 });
      const form = new FormData();
      form.append('file', new Blob([Buffer.from(file.data, 'base64')]), name);
      await call('POST', '/issue/' + key + '/attachments', undefined, undefined, form);
      return { ok: true };
    },
    async update(project, id, changes, options?) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      let issue = await readOne(key, [404]);
      if (!issue) return null;
      const repair = unsigned(issue) && !!self.owns && !!self.owns(project, key);
      if (repair) issue = { ...issue, properties: { ...issue.properties, [PROP]: { ...issue.properties[PROP], _sig: roomSign(issue.properties[PROP], key) } } };
      const { id: _id, createdAt: _at, updatedAt: _up, notes: _notes, ...rest } = changes;
      const before = ticketOf(issue);
      const ticket = fresh(Object.assign({}, before, rest));
      if (before.changedOnJira) { delete ticket.approvedText; delete ticket.approvedAt; }
      if ('approvedBy' in rest && rest.approvedBy !== before.approvedBy) {
        ticket.approvedAt = approves(rest.approvedBy) ? new Date(clock()).toISOString() : null;
        if (approves(rest.approvedBy)) ticket.approvedText = textHashes(ticket); else delete ticket.approvedText;
      } else if (ticket.approvedText && ('title' in rest || 'body' in rest)) ticket.approvedText = textHashes(ticket);
      return write(project, key, ticket, issue, !!(options && options.person), repair);
    }
  };
  return self;
}
export { open, fromAdf, toAdf, describe, describeBody, filedBy, DEFAULT_MAP };
