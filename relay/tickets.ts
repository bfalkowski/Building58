// Tickets: work that exists before anyone starts on it. Anyone can file one. What an agent files
// waits in Triage for a person; what a person files is Ready. Starting a ticket makes a task
// (relay/tasks.ts), which brings the checkout and the worker. One exception to Triage, the red-main rule (relay/main-red-plan.ts
// namedBy): while main is red, a session's ticket of kind jam or flaky that names a test, or the file of a test, that the newest
// red run on the ticket's repo and base failed is Ready and approved, with a note that says so, and Autopilot starts it first.
// See relay/test/main-red-rule.test.ts.
// A ticket in an open epic (relay/epic-plan.ts, relay/epic-store.ts) has epic, its base is the epic branch (setBase), and once its task merged into that branch it has mergedToEpic and stays Started: listAll
// keeps it out of Done until the epic's landing PR merges, and a blocker with mergedToEpic is settled for a sibling in the same epic (relay/blockers.ts). See relay/test/epic-plan.test.ts.
// A second exception, The PM may approve (setting pmMayApprove, empty by default): the standing PM moves a Triage ticket of a listed kind
// to Ready through POST /tickets/{id}/pm-approve, as the person approves it (approvedBy you) with approvedVia PM, a note and a history step.
// startByAssignee (a Jira store with RELAY_JIRA_ROOM_USER set, relay/jira-assign.ts) moves a ticket a person assigned to the room's user to Ready, approvedVia assignee, with a note.
// approveByItself (Autopilot's setting Approve Triage tickets by itself, relay/auto-approve.ts) does the same with approvedVia auto and autoApprovedAt, once for each ticket. renewApproval gives a low ticket whose approval is over 14 days old a fresh one (approvedVia auto) after the PM check said start (relay/autopilot.ts renewOld).
// relay/pm-approve.ts holds the refusals. Sending the ticket back to Rejected or Triage clears approvedVia. See relay/test/pm-approve.test.ts.
//
// A Triage or Ready ticket with no repo has heldBack "This ticket has no repo, so nothing can start it." (view), and the person sets its repo with the edit route (repo, a git folder; a session's token gets 403).
// A ticket may carry parent (a container of the room or a Jira epic key, not itself) and noParentWhy (one line): only the person and the standing PM set them, on a Triage or Ready ticket, at create or by the edit route (relay/ticket-parent.ts). While Jira is the store or the mirror a create by the person or the PM with neither is refused (400 no_parent); a container is exempt on edit.
// A hold the person sets has a reason and a look again day (holdReason, holdUntil, relay/ticket-hold.ts): a day with none given is 7 days on, and on that day Needs you gets one item (hold-look). The standing PM may clear a hold, with a why, only from that day on (the edit route with mark null alone). A ticket marked container (the person only) is an epic: heldBack says so, and no start, Autopilot's or the person's, takes it.
//
// A ticket that holds (a proposal waits for the person, or the person marked it hold) has a row in the work table (relay/waits.ts): the ticket store's update writes or drops it in the same save, and the first list of a channel adds the rows of holds found at start.
//
// A session's create is not a filing: for a Dev, a reviewer or the Lead, file() adds a proposal to relay/proposals.ts and answers 202 with
// "Proposed to the PM as P<n>". The PM decides it through POST /proposals/{id} (decideProposal): file (Ready for a kind The PM may approve allows,
// Triage otherwise, as the PM, with a note), note (on a named ticket) or drop, each with a reason, and the relay tells the proposing session (delivery).
// Not proposed: the person's own create, the PM's, the manager's, the relay's, a jam, and a ticket the red-main rule files. RELAY_PROPOSALS=0 turns it off for the tests.
// A proposal the PM leaves past its limit is filed in Triage by the relay (sweepProposals). // Each new proposal wakes the PM, and relay/proposal-wait.ts puts one with no decision on Needs you after 30 minutes.
// The PM files a session's proposal only in the ticket form (relay/ticket-form.ts): decide file takes the rewritten body, and a body that lacks a part is refused with 400 needs_form and the form. A proposal of the relay's own is exempt until its templates fill the parts (ticket 2431). See relay/test/proposals.test.ts.
//
// Parked: a ticket that waits, from Triage or Ready, with a reason (parkedReason, one line). It keeps its approval, priority, order
// and blockers, still blocks what waits for it, and nothing starts it: the start routes take a Ready ticket only. Only the person
// parks a ticket or takes it out (to triage, ready or rejected); a session's token gets 403. See relay/test/parked.test.ts.
// The person may park it with a wake condition (wake: { kind, target }, a date, a PR merging, a run passing or a ticket closing): when it is met, Needs you gets one item and the ticket stays Parked. See relay/wake.ts and relay/test/wake-route.test.ts.
//
// In the GitHub store a started ticket has builtFrom: { at, changed }, the time of the text its Dev was briefed
// with and which of title and body the issue has changed since. POST /tickets/{id}/send-change (the person only)
// reads the issue again, keeps that text as the one built from, and saves a message with it for the Dev's session.
//
// The status a ticket with a task should have, when a list follows its tasks, is relay/ticket-follow-plan.ts. A cleaned task prints SETTLED ticket:cleaned:<id> when its ticket is done.
//
// With RELAY_TICKET_STORE=jira (or a path to relay/ticket-stores/jira.ts) the store is wrapped by relay/jira-outbox.ts, which keeps the room working and queues writes while Jira does not answer.
// Jira comments for evidence (when the PR opens and at each reviewed head), each review verdict (hooks.reviewVerdict) and the CI line at the merge are sent by the same commentOnJira (ticket 2257, part 2).
// With the Jira store the room also comments on the ticket at each change of its task's state (relay/jira-comments.ts) and puts the PR on the issue as a remote link (relay/jira-links.ts), and also while Jira is the mirror (RELAY_TICKET_MIRROR=jira), through the mirror queue.
// A started ticket with a Jira key (the id with the Jira store, the mirror's id with the mirror) gets the key in its branch name and at the start of its PR title (relay/jira-key.ts, ticket 2258 part 2); with none, as before.
// With RELAY_TICKET_MIRROR=jira each write to the store is also queued for a second store (relay/ticket-mirror.ts, ticket 2150). The room reads only the first.
//
// Where tickets are kept is up to the store: see relay/ticket-stores/local.ts. RELAY_TICKET_STORE may still name a
// store by its .js name from before the move to TypeScript: when that file is gone and a .ts file is beside it,
// storeFile loads the .ts file.
// The store is loaded with createRequire, not import, because it is a file named at run time and the relay needs it
// before its first request: an import() would give it only later.
import * as ticketsModule from './tickets.ts';
import * as ticketMirror from './ticket-mirror.ts';
import * as ticketParent from './ticket-parent.ts';
import * as jiraKeys from './jira-key.ts';
import * as jiraStart from './jira-start.ts';
import * as jiraOutbox from './jira-outbox.ts';
import * as jiraComments from './jira-comments.ts';
import * as jiraLinks from './jira-links.ts';
import { samePr } from './desk.ts';
import * as jiraAttachments from './jira-attachments.ts';
import * as jiraBoard from './jira-board.ts';
import * as ticketCompare from './ticket-compare.ts';
import * as ticketCutover from './ticket-cutover.ts';
import * as storeHealth from './store-health.ts';
import * as kindLabel from './kind-label.ts';
import { closeComment } from './close-comment.ts';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { keepLines, oneLine, noHidden } from './clean.ts';
import { jiraSite } from './scrub.ts';
import path from 'path';
import fs from 'fs';
import { execFile } from 'child_process';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as tasks from './tasks.ts';
import * as checkouts from './checkouts.ts';
import * as chat from './chat.ts';
import * as history from './ticket-history.ts';
import * as config from './config.ts';
import * as pmNotes from './pm-notes.ts';
import { pmBrief, standingBrief, ideaForSeat, proposalBrief } from './pm-brief.ts';
import * as ticketForm from './ticket-form.ts';
import * as wakeModule from './wake.ts';
import { wakeFrom } from './wake.ts';
import { holdFrom, lookAgainOf, pmMayClear, containerWhy } from './ticket-hold.ts';
import { boardOrder, firstRank, lastRank, placeNear } from './ticket-order.ts';
import { heldBack, approvalOld, proposalWords, allowed as allowedByOnly, NO_REPO_WHY } from './autopilot-plan.ts';
import { likelyTwins } from './ticket-twins.ts';
import * as filingPlan from './filing-plan.ts';
import { writeLine } from './needs-you-plan.ts';
import * as notes from './ticket-notes.ts';
import * as askSession from './ask-session.ts';
import * as metrics from './metrics.ts';
import * as trust from './pm-trust.ts';
import * as pmApproveModule from './pm-approve.ts';
import * as autoApprove from './auto-approve.ts';
import * as blockers from './blockers.ts';
import * as jiraAssign from './jira-assign.ts';
import * as pmCheck from './pm-check.ts';
import { ANSWERS } from './pm-check-brief.ts';
import * as parts from './parts.ts';
import { mergedAtOf } from './merged-at.ts';
import * as replacedMarks from './replaced-marks.ts';
import * as waits from './waits.ts';
import * as mainRedPlan from './main-red-plan.ts';
import { localOnly } from './local-only.ts';
import * as hooks from './hooks.ts';
import * as proposals from './proposals.ts';
import * as waitLadder from './wait-ladder.ts';
import * as proposalWait from './proposal-wait.ts';
import * as mainCi from './main-ci.ts';
import * as pipeline from './pipeline.ts';
import * as followPlan from './ticket-follow-plan.ts';
import * as epicStore from './epic-store.ts';
import * as epicPlan from './epic-plan.ts';
import { settled } from './settled.ts';
import * as needsYouModule from './needs-you.ts';
import * as mainRedModule from './main-red.ts';
import * as metricsModule from './metrics.ts';
import * as ghModule from './gh.ts';
import * as failuresModule from './failures.ts';
import * as jamsModule from './jams.ts';
import * as skillsModule from './skills.ts';
import * as rulesModule from './rules.ts';
import * as lessonsModule from './lessons.ts';
import { githubOf } from './github-repo.ts';
import * as seatReceipt from './seat-receipt.ts';
import * as receipt from './receipt.ts';
import { keeper } from './brief-parts.ts';
import type { Piece } from './brief-parts.ts';
import * as chatModule from './chat.ts';
import * as autopilotModule from './autopilot.ts';
import * as floorModule from './floor.ts';
import * as headToHead from './head-to-head.ts';
import * as words from './words.ts';
import { keepTyped } from './typed-line.ts';
import { isTicketId } from './ticket-id.ts';

const STATUSES = ['triage', 'ready', 'parked', 'started', 'done', 'rejected'];
const PRIORITIES = ['high', 'normal', 'low'];
const KINDS = ['docs', 'tests', 'bug', 'feature', 'jam'];
const JAM = 'jam';
const KIND = /^[a-z][a-z0-9-]{0,23}$/;
const kindsOf = (all) => [...new Set(KINDS.concat(all.map((t) => t.kind).filter((k) => typeof k === 'string' && k)))];
function kindFrom(value, all, agent) {
  const kind = clean(value).toLowerCase();
  if (!kind) return { kind: null };
  if (!KIND.test(kind)) return { error: [400, { ok: false, error: 'bad_kind', message: 'A kind is one short word: a lowercase letter, then letters, digits or dashes, up to 24 in all, such as docs or tests.' }] };
  const known = kindsOf(all);
  if (agent && !known.includes(kind)) return { error: [400, { ok: false, error: 'bad_kind', message: 'Kind is one of: ' + known.join(', ') + '. Only the person adds a new kind.' }] };
  return { kind };
}
const NON_DEV = ['pm', 'coo', 'security', 'manager', 'reviewer', 'relay'];
const isDev = (agent) => !!agent && !agent.lead && !agent.reviewOf && !NON_DEV.includes(agent.role);
const sourceOf = (agent) => (!agent ? null : agent.lead ? 'lead' : agent.reviewOf || agent.role === 'reviewer' ? 'reviewer' : isDev(agent) ? 'dev' : String(agent.role));
function taskKeyOf(channel, agent) {
  if (!agent || agent.lead) return null;
  const reviewed = agent.reviewOf || (sourceOf(agent) === 'reviewer' && agent.pr);
  if (reviewed) return 'review ' + String(reviewed).toLowerCase();
  const own = isDev(agent) && tasks.list(channel).find((x) => x.owner && x.owner.terminal === agent.id);
  return own ? 'task ' + own.id : null;
}
const FOLLOW_UPS = /^follow-ups of PR #?(\d+)$/i;
const followUpsTitle = (n) => 'Follow-ups of PR ' + n;
const STANDING = [
  { title: 'Follow-ups', asked: /^follow-ups(?: of PR #?\d+)?$/i },
  { title: 'Hand checks', asked: /^hand checks?(?: of PR #?\d+)?$/i },
  { title: 'Constitution catch-up', asked: /^(?:constitution catch-up|CLAUDE\.md and constitution updates(?: for .*)?)$/i },
];
const standingOf = (title) => STANDING.find((s) => s.asked.test(title)) || null;
const SPLIT_AT = 15;
const MAX_LABELS = 5;
const labelsOf = (all) => [...new Set(all.flatMap((t) => (Array.isArray(t.labels) ? t.labels : [])))].sort();
function labelsFrom(value, all, agent) {
  if (value === undefined || value === null) return { labels: [] };
  const list = Array.isArray(value) ? value : String(value).split(',');
  const labels = [...new Set(list.map((l) => clean(l).toLowerCase()).filter(Boolean))];
  if (labels.some((l) => !KIND.test(l))) return { error: [400, { ok: false, error: 'bad_label', message: 'A label is one short word: a lowercase letter, then letters, digits or dashes, up to 24 in all, such as flaky or follow-up.' }] };
  if (labels.length > MAX_LABELS) return { error: [400, { ok: false, error: 'bad_label', message: 'A ticket has at most ' + MAX_LABELS + ' labels.' }] };
  const known = labelsOf(all), unknown = labels.filter((l) => !known.includes(l) && !(agent && agent.role === 'manager' && l === 'manager'));
  if (agent && unknown.length) return { error: [400, { ok: false, error: 'bad_label', message: 'No ticket has the label ' + unknown.join(', ') + ' yet. ' + (known.length ? 'Labels are: ' + known.join(', ') + '. ' : '') + 'Only the person adds a new label.' }] };
  return { labels };
}
const MOVES = { triage: ['ready', 'parked', 'rejected', 'done'], ready: ['parked', 'rejected', 'done'], parked: ['triage', 'ready', 'rejected'], started: ['ready'], rejected: ['triage'] };
const MAX_REASON = 300;
const PR_LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d{0,9}$/;
const MAX_TITLE = 80, MAX_BODY = 8000, MAX_TRIAGE = 100;
const PM_PARTS = ['What to build', 'Acceptance criteria', 'Blocked by', 'Out of scope'];
const partsMissing = (text) => PM_PARTS.filter((part) => !new RegExp('^[\\s#*_>|\\d.)-]*' + part + '\\b', 'im').test(text));
const CLI = path.join(import.meta.dirname, 'ticket.ts');

const storeFile = (file) => (file.endsWith('.js') && !fs.existsSync(file) && fs.existsSync(file.slice(0, -3) + '.ts') ? file.slice(0, -3) + '.ts' : file);

function openStore() {
  const spec = process.env.RELAY_TICKET_STORE || 'local';
  if (spec === 'jira') return require('./ticket-stores/jira.ts').open();
  return require(spec === 'local' ? './ticket-stores/local.ts' : storeFile(path.resolve(spec))).open();
}
const firstStore = openStore();
const secondStore = ticketMirror.open(process.env.RELAY_TICKET_MIRROR, { load: require, resolve: (p) => storeFile(path.resolve(p)) });
const cutover = ticketCutover.open();
const swapped = secondStore ? cutover.settle(ticketMirror.fileOf()) : false;
const chosen = swapped ? secondStore : firstStore;
const outbox = !swapped && jiraStart.isJira(process.env.RELAY_TICKET_STORE) ? jiraOutbox.wrap(chosen) : null;
const store = outbox || chosen;
if (outbox) { storeHealth.setTicketStore(outbox); outbox.kick(); }
function commentOnJira(sink) {
  const links = jiraLinks.create({ sink });
  const reviews = jiraLinks.reviewsKept();
  const attachments = jiraAttachments.create({ sink });
  const comments = jiraComments.create({ store: sink, who: (channel, task) => jiraBoard.workerOf(task, terminal.all(channel)) });
  const comment = (kind) => (channel, task) => { comments.observe(channel, task, kind, kind === 'state' && task.state === 'done' && !!task.pr && tasks.prMerged(channel, task)).catch(() => {}); };
  const prOf = async (task) => {
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d{0,9}$/.test(task.pr || '')) return null;
    try { const got = await gh(['pr', 'view', task.pr, '--json', 'body,headRefOid,statusCheckRollup,title,state,headRefName,mergeCommit,files'], task.repo); return got.out ? JSON.parse(got.out) : null; } catch (e) { return null; }
  };
  const link = async (channel, task) => {
    const pr = await prOf(task);
    await links.observe(channel, task, { merged: task.state === 'done' && tasks.prMerged(channel, task), ...(pr ? { title: pr.title, state: pr.state, branch: pr.headRefName, mergeCommit: pr.mergeCommit, files: (pr.files || []).map((f) => f && f.path) } : {}), facts: reviews.factsOf(task, metrics.tokensOn(task.ticket)) });
  };
  const evidence = async (channel, task, head?) => { const pr = await prOf(task); if (pr) { await comments.evidence(channel, task, { body: pr.body, head: head || pr.headRefOid }); await attachments.observe(channel, task, { body: pr.body }); } };
  const merged = async (channel, task) => {
    const pr = await prOf(task);
    if (pr) await comments.ci(channel, task, { checks: pr.statusCheckRollup, url: ((pr.statusCheckRollup || []).find((c) => c.detailsUrl) || {}).detailsUrl });
  };
  const release = jiraLinks.releaseTick({ channels: () => tasks.channels(), tasksOf: (channel) => tasks.list(channel), git: (repo, args) => tasks.git(repo, args), merged: (channel, t) => tasks.prMerged(channel, t), reviews, link, exists: (r) => fs.existsSync(r) });
  release().catch(() => {});
  setInterval(() => release().catch(() => {}), 60 * 60 * 1000).unref();
  hooks.taskEvents.on('created', comment('created'));
  hooks.taskEvents.on('pr', (channel, task) => { comment('pr')(channel, task); link(channel, task).catch(() => {}); evidence(channel, task).catch(() => {}); });
  hooks.taskEvents.on('state', (channel, task) => { comment('state')(channel, task); if (task.pr) link(channel, task).catch(() => {}); if (task.state === 'done' && task.pr && tasks.prMerged(channel, task)) merged(channel, task).catch(() => {}); });
  hooks.reviewVerdict((channel, pr, v) => {
    const task = tasks.list(channel).find((x) => x.pr === pr);
    if (!task) return;
    reviews.note(pr, v, (terminal.all(channel).filter((t) => samePr(t.reviewOf, pr) && t.who).pop() || {}).who);
    link(channel, task).catch(() => {});
    evidence(channel, task, v.commit).then(() => comments.review(channel, task, v)).catch(() => {});
  });
}
if (outbox) commentOnJira(store);
const updateOf = store.update.bind(store);
store.update = async (project, id, changes, options?) => {
  const closeNote = closeComment(changes, options && options.pr, Date.now());
  const now = await updateOf(project, id, changes, closeNote ? Object.assign({}, options, { closeNote }) : options);
  if (now && changes && ('proposal' in changes || 'mark' in changes || changes.status)) waits.syncTicket(project, now);
  if (now && changes && changes.status === 'done' && now.status === 'done' && now.closedAs !== 'replaced') for (const fn of hooks.ticketDone.fns) { try { fn(project, now, null, Date.now()); } catch (e) { console.error('A ticket done callback failed: ' + e.message); } }
  return now;
};

const mirrorStore = secondStore ? (swapped ? firstStore : secondStore) : null;
const mirror = mirrorStore ? ticketMirror.attach(store, mirrorStore) : null;
if (mirror && !swapped && jiraStart.isJira(process.env.RELAY_TICKET_MIRROR)) commentOnJira({ addNote: async (channel, id, note) => { mirror.comment(channel, id, note); }, putLink: async (channel, id, link) => { mirror.link(channel, id, link); }, putAttachment: async (channel, id, file) => { mirror.attachment(channel, id, file); } });
if (mirror) mirror.kick();
cutover.alias(store);
const mirrorCompare = mirror ? ticketCompare.create(store, mirrorStore, mirror) : null;
if (mirrorCompare) storeHealth.setMirror(mirrorCompare.view, mirror.trouble);
if (mirrorCompare && process.env.RELAY_TICKET_COMPARE !== 'off') mirrorCompare.begin();

const notNeededOf = (t) => !!(t && t.proposal && t.proposal.commit);

const partsHeld = new Map(), partsSince = new Map(), prTexts = new Map();
const partsHeldOf = (channel, now) => parts.needsItems([...partsSince].filter(([key]) => key.startsWith(channel + '/') && partsHeld.has(key)).map(([key, since]) => ({ channel, ticket: key.slice(channel.length + 1), since, line: partsHeld.get(key) })).filter((h) => !/[/]/.test(h.ticket) && (typeof store.statusOf !== 'function' || store.statusOf(channel, h.ticket) === 'started')), now);
async function partsOwed(channel, task, ticket) {
  const key = channel + '/' + ticket.id;
  const link = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d{0,9}$/.test(task.pr || '') ? task.pr : null;
  if (!link) { partsHeld.delete(key); partsSince.delete(key); return null; }
  if (!prTexts.has(link)) {
    const got = await gh(['pr', 'view', link, '--json', 'title,body'], task.repo);
    let text = null;
    try { text = got.out ? parts.prText(JSON.parse(got.out)) : null; } catch (e) { text = null; }
    if (text === null) return null;
    prTexts.set(link, text);
  }
  const all = await store.list(channel), text = prTexts.get(link);
  const line = parts.owed(ticket, all, text);
  if (line) { partsHeld.set(key, line); if (!partsSince.has(key)) partsSince.set(key, Date.parse(mergedAtOf(task)) || Date.now()); askForParts(channel, ticket, parts.missing(ticket, all, text)); } else { partsHeld.delete(key); partsSince.delete(key); dropAsk(channel, ticket); }
  return line;
}
const PARTS_FROM = { role: 'relay', sessionId: null };
const partsTitle = (ticket, m) => 'File the missing later parts of ' + ticket.id + (m ? ' (part ' + m.n + ' of ' + m.of + ')' : '');
function dropAsk(channel, ticket) {
  for (const p of proposals.waiting(channel)) if (p.source === 'relay' && p.title.startsWith(partsTitle(ticket, null) + ' (')) proposals.decide(channel, p.id, { outcome: 'dropped', why: 'The later parts of ' + ticket.id + ' are on the Board now.' });
}
function askForParts(channel, ticket, m) {
  if (!m || !proposals.enabled()) return;
  const title = partsTitle(ticket, m);
  if (proposals.decidedOf(channel).some((p) => p.title === title)) return;
  const text = ticket.id + ' "' + oneLine(ticket.title, 80) + '" merged as part ' + m.n + ' of ' + m.of + ', and ' + m.short + ' of the ' + m.need + ' later parts is not a ticket on the Board. The code is on main, so the tickets it blocks already start. File each missing part as a ticket blocked by the part before it, and ' + ticket.id + ' closes.';
  addProposal(channel, { title, text, priority: ticket.priority || 'normal', repo: ticket.repo, base: ticket.base, blockedBy: [ticket.id], shapes: [], kind: null, labels: [], fromPr: null }, PARTS_FROM);
}
const onJira = [firstStore, secondStore].some((s) => s && s.name === 'jira');
const boardOf = (channel, task): { stage?: string | null; worker?: string | null } => (onJira ? jiraBoard.changeOf(task, terminal.all(channel)) : {});
const boardSent = new Map();
const boardKey = (channel, task) => channel + '/' + task.ticket + ' ' + task.ticketAt;
async function boardSync(channel, task) {
  if (!onJira || !task || !task.ticket || task.state === 'done') return;
  const change = jiraBoard.changeOf(task, terminal.all(channel)), key = boardKey(channel, task), text = JSON.stringify(change);
  if (!change.worker || boardSent.get(key) === text) return;
  boardSent.set(key, text);
  try {
    const t = await store.get(channel, task.ticket);
    if (!t || t.createdAt !== task.ticketAt || t.status !== 'started') { boardSent.delete(key); return; }
    await store.update(channel, t.id, change);
  } catch (e) { boardSent.delete(key); if (!e.waits) console.error('Ticket store (' + store.name + ') could not show who works on ' + task.ticket + ': ' + e.message); }
}
hooks.typedLine((channel, t, text, at) => {
  const task = t.task ? tasks.list(channel).find((x) => x.id === t.task) : null;
  keepTyped({ t, task, text, safe: words.safe, add: (ticket, line) => history.typed(channel, ticket, line, at, t) });
});
hooks.sessionNamed((channel, t) => {
  const task = t.task ? tasks.list(channel).find((x) => x.id === t.task) : (t.reviewOf || t.role === 'reviewer') && (t.reviewOf || t.pr) ? tasks.list(channel).find((x) => x.pr && x.pr === (t.reviewOf || t.pr)) : null;
  boardSync(channel, task);
});
const closeChange = async (channel, task, ticket) => {
  const owes = task.state === 'done' ? await partsOwed(channel, task, ticket) : null;
  return { status: task.state === 'done' && !owes ? 'done' : 'started', codeOnMain: task.state === 'done' && !!owes, ...boardOf(channel, task) };
};

hooks.taskEvents.on('state', async (channel, task) => {
  if (!task.ticket) return;
  if (task.state === 'done' && task.pr && tasks.prMerged(channel, task)) {
    for (const side of headToHead.pairOf(tasks.list(channel), task)) if (side !== task && side.state !== 'done') tasks.setState(channel, side, 'done', 'relay', 'The other side of the head-to-head merged, so this side is closed.');
  }
  try {
    const t = await store.get(channel, task.ticket);
    if (t && t.createdAt === task.ticketAt && !(task.state === 'done' && notNeededOf(t))) {
      const change = await closeChange(channel, task, t);
      await store.update(channel, t.id, change, { pr: task.pr });
      if (onJira) boardSent.set(boardKey(channel, task), JSON.stringify({ stage: change.stage, worker: change.worker }));
    }
  } catch (e) { if (!e.waits) console.error('Ticket store (' + store.name + '): ' + e.message); }
});

hooks.taskClean(async (channel, task) => {
  if (!task.ticket) return;
  try {
    const t = await store.get(channel, task.ticket);
    const prs = [...new Set((task.history || []).filter((h) => h.type === 'pr' && h.pr).map((h) => h.pr).concat(task.pr ? [task.pr] : []))];
    if (!t || t.createdAt !== task.ticketAt || notNeededOf(t)) return;
    await store.update(channel, t.id, { status: 'done' }, { pr: task.pr });
    if (!prs.length) return;
    try { await store.update(channel, t.id, { taskPrs: prs }); } catch (e) { console.error('Ticket store (' + store.name + ') could not keep the PRs of its task on ' + t.id + ', so Merged elsewhere will not refuse them: ' + e.message); }
  } finally { settled('ticket:cleaned:' + task.ticket); }
});

hooks.taskUndo(async (channel, task) => {
  const t = await store.get(channel, task.ticket);
  if (!t || t.createdAt !== task.ticketAt || t.status !== 'started') throw new Error('its ticket is not Started');
  const others = (await store.list(channel)).filter((x) => x.id !== t.id && x.status === 'ready');
  await store.update(channel, t.id, { status: 'ready', rank: firstRank(others, t.priority || 'normal', Date.now()) });
});

hooks.findTicket((channel, id) => store.get(channel, id));
const chatOf = (t) => ({ ticket: t.id, ticketAt: t.createdAt, title: t.title });

const queues = new Map();
function inTurn(channel, fn) {
  const run = (queues.get(channel) || Promise.resolve()).then(fn, fn);
  queues.set(channel, run.catch(() => {}));
  return run;
}

const clean = (v) => jiraSite(noHidden(keepLines(v))).trim();

const blockersOf = (ticket, all, statuses) => (ticket.blockedBy || []).filter((id) => { const b = all.find((x) => x.id === id); return b && statuses.includes(b.status); });
const waitingFor = (ticket, all) => blockersOf(ticket, all, ['triage', 'ready', 'parked', 'started']).filter((id) => !all.find((x) => x.id === id).codeOnMain && !epicPlan.settledIn(ticket, all.find((x) => x.id === id)));
const startedBy = (task) => task.by || ((task.history || []).find((h) => h.type === 'created') || {}).by || 'you';
const changedOnGitHub = (channel) => (typeof store.changedTickets === 'function' ? store.changedTickets(channel) : []);
const triagedOf = (channel) => (typeof store.triaged === 'function' ? store.triaged(channel) : []);
const wakeFacts = (channel) => ({
  pr: (pr) => { const owned = tasks.list(channel).filter((x) => x.pr === pr); if (chat.prMerged(channel, pr) || owned.some((x) => tasks.prMerged(channel, x))) return 'met'; const p = pipeline.of(pr); if (p && p.prState === 'MERGED') return 'met'; return p || chat.prClosed(channel, pr) || owned.length ? 'not-met' : null; },
  run: (id) => mainCi.runOf(id),
  ticket: (id) => { const s = typeof store.statusOf === 'function' ? store.statusOf(channel, id) : null; return s === null || s === undefined ? null : s === 'done' || s === 'rejected' ? 'met' : 'not-met'; }
});
const wakeStateOf = (channel, ticket, now) => (ticket.status === 'parked' && ticket.wake ? wakeModule.stateOf(ticket.wake, wakeFacts(channel), now) : null);
const wakeItemsOf = (channel, now) => wakeModule.itemsOf(typeof store.parked === 'function' ? store.parked(channel) : [], wakeFacts(channel), now);
const holdLookOf = (channel, now) => lookAgainOf(typeof store.held === 'function' ? store.held(channel) : [], now);
const readyCountOf = (channel) => (typeof store.readyCount === 'function' ? store.readyCount(channel) ?? 0 : 0);
const readySampleOf = (channel) => (typeof store.readyCount === 'function' ? store.readyCount(channel) : null);
const changedWords = (fields) => 'the ' + fields.join(' and the ');
const changedLine = (t) => (t.changedOnGitHub ? 'Changed on GitHub after you approved it: ' + changedWords(t.changedOnGitHub.fields) + '. Approve the new text, or reject it.' : null);
const builtFromOf = (t) => (t.status === 'started' && t.builtFrom && t.builtFrom.at ? { at: t.builtFrom.at, changed: t.changedSinceStart ? t.changedSinceStart.fields.slice() : [] } : null);
const unreadNotes = (channel) => (typeof store.unreadNotes === 'function' ? store.unreadNotes(channel) : { count: 0, ids: [], line: null });
const writeErrors = (channel, now) => (typeof store.writeErrors === 'function' ? store.writeErrors(channel) : []).map((w) => Object.assign({}, w, { inMs: w.nextAt - now }));
const needsYouOf = (channel) => needsYouModule.boardOf(channel, Date.now());
async function view(channel, ticket, all, needs?) {
  const task = tasks.ofTicket(channel, ticket);
  const { assignee, history: steps } = history.view(channel, ticket, task);
  const sideBySide = task && task.headToHead ? (await metricsModule.headToHeadOf(channel, ticket))[0] : undefined;
  const board = task && task.state !== 'done' && (needs === undefined ? needsYouOf(channel) : needs);
  const look = board ? board.get(task.id) || { needsYou: null, reviewRuns: false } : null;
  const failed = writeErrors(channel, Date.now()).find((w) => w.id === ticket.id);
  return Object.assign({}, ticket, { wakeState: wakeStateOf(channel, ticket, Date.now()), writeError: failed ? writeLine(failed) : null, changedLine: changedLine(ticket), builtFrom: builtFromOf(ticket), assignee, history: steps, approved: personApproved(ticket), approvedVia: personApproved(ticket) && (ticket.approvedVia === 'PM' || ticket.approvedVia === 'auto' || ticket.approvedVia === 'assignee') ? ticket.approvedVia : null, notes: Array.isArray(ticket.notes) ? ticket.notes : [], proposal: ticket.proposal || undefined, heldBack: partsHeld.get(channel + '/' + ticket.id) || heldBack(ticket, all) || (!ticket.repo && ORDERABLE.includes(ticket.status) ? NO_REPO_WHY : null), waitingFor: waitingFor(ticket, all), rejectedBlockers: blockersOf(ticket, all, ['rejected']), headToHead: sideBySide, task: task ? Object.assign({ id: task.id, state: task.state, branch: task.branch, pr: task.pr, by: startedBy(task), startedAt: task.createdAt, pipeline: task.pipeline, waitsOn: task.waitsOn || null }, look) : null });
}
async function followTasks(channel, list) {
  for (const t of list) {
    if (t.status !== 'started' && t.status !== 'done') continue;
    const task = tasks.ofTicket(channel, t);
    const done = !!task && task.state === 'done' && !notNeededOf(t) && t.status === 'started';
    const change = done ? await closeChange(channel, task, t) : null;
    const should = followPlan.statusOf({ ticketStatus: t.status, hasTask: !!task, taskState: task && task.state, notNeeded: notNeededOf(t), partsOwed: (!!change && change.status === 'started') || (!!task && task.state === 'done' && epicStore.holds(channel, t.id)) });
    if (!should || (should === t.status && !(change && !!change.codeOnMain !== !!t.codeOnMain))) continue;
    try { Object.assign(t, await store.update(channel, t.id, Object.assign({ status: should }, change ? { codeOnMain: change.codeOnMain } : {}), { pr: task && task.pr })); } catch (e) { if (!e.waits) console.error('Ticket store (' + store.name + ') could not move ' + t.id + ' to ' + should + ': ' + e.message); }
  }
  return list;
}
const unmarked = new Set(), heldSeen = new Set();
async function listAll(channel, options?) {
  let list = await store.list(channel, options);
  if (!heldSeen.has(channel) && !options) {
    heldSeen.add(channel);
    waits.reconcileKind(channel, 'ticket', list.map((t) => ({ t, h: waits.ticketHold(t) })).filter((x) => x.h).map(({ t, h }) => ({ id: String(t.id), state: 'held', code: h.code, reason: h.reason })));
  }
  if (!unmarked.has(channel) && list.some((t) => t.mark === 'replaced')) {
    if (await replacedMarks.sweep(channel, list, (c, id, changes) => store.update(c, id, changes))) { unmarked.add(channel); list = await store.list(channel, options); }
  } else unmarked.add(channel);
  return epicStore.decorate(channel, await followTasks(channel, list), (t) => tasks.ofTicket(channel, t));
}

async function create(channel, body, agent) {
  const title = clean(body.title).replace(/\s+/g, ' ');
  if (!title) return [400, { ok: false, error: 'bad_title', message: 'A ticket needs a title.' }];
  if (title.length > MAX_TITLE) return [400, { ok: false, error: 'bad_title', message: 'Keep the title to ' + MAX_TITLE + ' characters.' }];
  const text = clean(body.body);
  if (text.length > MAX_BODY) return [400, { ok: false, error: 'bad_body', message: 'Keep the body to ' + MAX_BODY + ' characters.' }];
  const missing = agent && agent.role === 'pm' ? partsMissing(text) : [];
  if (missing.length) return [400, { ok: false, error: 'bad_body', message: 'A PM ticket\'s body has the parts What to build, Acceptance criteria, Blocked by and Out of scope, each at the start of its own line, such as "Blocked by: none". Missing: ' + missing.join(', ') + '.' }];
  const dev = isDev(agent);
  if (dev && (body.priority === undefined || body.priority === null || body.priority === '')) return [400, { ok: false, error: 'bad_priority', message: 'A Dev gives a priority: --priority ' + PRIORITIES.join(', ') + '. A real bug or jam risk is normal or high. All other follow-ups of one PR go in one ticket titled "Follow-ups of PR <n>", priority low.' }];
  if (dev && !clean(body.kind)) return [400, { ok: false, error: 'bad_kind', message: 'A Dev gives a kind: --kind ' + KINDS.join(', ') + '. A real bug or jam risk is kind bug or jam.' }];
  const priority = body.priority === undefined ? 'normal' : String(body.priority);
  if (!PRIORITIES.includes(priority)) return [400, { ok: false, error: 'bad_priority', message: 'Priority is one of: ' + PRIORITIES.join(', ') + '.' }];
  const followUps = FOLLOW_UPS.exec(title);
  if (dev && followUps && priority !== 'low') return [400, { ok: false, error: 'bad_priority', message: 'A "' + followUpsTitle(followUps[1]) + '" ticket is priority low. A real bug or jam risk gets its own ticket, with its own title.' }];
  const from = agent ? agent.cwd : terminal.expand(body.repo);
  let repo;
  try { repo = await tasks.mainCheckout(from); } catch (e) {
    return [400, { ok: false, error: 'bad_repo', message: e.code === 'ENOENT' ? 'There is no folder ' + from + '.' : 'A ticket needs a git repo: ' + from }];
  }
  let base;
  const pmBase = agent && agent.role === 'pm' ? checkouts.pmBaseOf(agent.channel, from) : null;
  try { base = pmBase || await (agent && agent.role !== 'pm' ? tasks.defaultBranch(repo) : tasks.branchOf(from)); } catch (e) {
    if (e.noBranch) return [400, { ok: false, error: 'no_branch', message: e.message }];
    return [500, { ok: false, error: 'git', message: 'Git could not read the branch of ' + from + ': ' + e.message }];
  }
  const unusable = tasks.baseProblem(base);
  if (unusable) return [400, { ok: false, error: 'bad_base', message: unusable }];
  const strange = agent ? await outsideWarning(channel, repo) : null;
  const [status, out] = await inTurn(channel, async () => {
    const asked = ticketParent.FIELDS.some((k) => body[k] !== undefined);
    const mayNot = asked ? ticketParent.mayAsk(agent, pmCheck.seat(channel) === agent) : null;
    if (mayNot) return [403, { ok: false, error: 'forbidden', message: mayNot }];
    const given = ticketParent.fieldsFrom(body, await listAll(channel), null);
    if (given.error) return given.error;
    if (ticketParent.missing(ticketParent.jiraOn(process.env) && (!agent || agent.role === 'pm'), false, given.parent, given.noParentWhy)) return [400, { ok: false, error: 'no_parent', message: 'While Jira holds the tickets, a ticket names its parent (--parent ID, a container or a Jira epic key) or says why it has none (--no-parent-why "one line").' }];
    return file(channel, { title, text, priority, repo, base, blockedBy: body.blockedBy, shapes: body.shapes, kind: body.kind, labels: body.labels, parent: given.parent, noParentWhy: given.noParentWhy }, agent);
  });
  return [status, strange && status === 201 ? Object.assign(out, { warning: strange }) : out];
}
async function setBase(channel, id, base) {
  return inTurn(channel, async () => {
    const t = (await listAll(channel)).find((x) => x.id === id);
    if (!t) throw new Error('No ticket ' + id + '.');
    if (!['triage', 'ready'].includes(t.status) || tasks.ofTicket(channel, t) || starting.has(channel + '/' + id)) throw new Error(id + ' has started, so its base cannot move.');
    if (t.base === base) return t;
    return Object.assign(t, await store.update(channel, id, { base }));
  });
}
async function ownRepo() { try { return await tasks.mainCheckout(path.join(import.meta.dirname, '..')); } catch (e) { return null; } }
async function outsideWarning(channel, repo) {
  if (repo === await ownRepo() || (await listAll(channel)).some((t) => t.repo === repo)) return null;
  return 'This ticket names ' + repo + ', the folder you work in. The room has no other ticket for that repo, and it is not the room\'s own repo. If the work is for another repo, the ticket will start in the wrong one: run ticket.ts from a session in the right repo, or tell the person.';
}
async function fileAsManager(channel, { title, body, repo }: Record<string, any>) {
  const main = await tasks.mainCheckout(repo);
  const base = await tasks.defaultBranch(main);
  const cut = ticketForm.cutTitle(clean(title), MAX_TITLE);
  return inTurn(channel, () => file(channel, { title: cut.title, text: ticketForm.withLead(cut.lead, clean(body), MAX_BODY), priority: 'normal', repo: main, base, labels: ['manager'] }, { role: 'manager', cwd: main }));
}
async function closeAlert(channel, id, why) {
  const text = oneLine(why, MAX_WHY);
  const made = await inTurn(channel, async () => {
    const all = await listAll(channel), now = all.find((t) => t.id === id);
    if (!now || !ORDERABLE.includes(now.status) || starting.has(channel + '/' + id)) return null;
    const proposal = { action: 'close', ids: [], why: text, by: 'Manager', at: new Date().toISOString() };
    await store.update(channel, id, { proposal });
    history.add(channel, now, { stage: 'proposal', by: 'Manager', action: 'close', ids: [], why: text }, MANAGER);
    return now;
  });
  if (!made) return false;
  const decided = await decide(channel, made, { decision: 'approve' }, 'Manager');
  if (!decided[1].ok) return false;
  await addNote(channel, made, { text: 'The manager closed this alert as not needed: ' + text + ' To bring it back, move it to Triage.' }, MANAGER);
  changed(channel);
  return true;
}
const MANAGER = { role: 'manager', cwd: '' };
const noteAsManager = (channel, id, text) => addNote(channel, { id }, { text }, MANAGER);
async function file(channel, { title, text, priority, repo, base, blockedBy: asked, shapes: askedShapes, kind: askedKind, labels: askedLabels, fromPr: givenPr, direct, counted, parent, noParentWhy }: Record<string, any>, agent) {
  const all = await listAll(channel);
  const { kind, error } = kindFrom(askedKind, all, agent);
  if (error) return error;
  const { labels, error: badLabels } = labelsFrom(askedLabels, all, agent);
  if (badLabels) return badLabels;
  const blockedBy = [...new Set((Array.isArray(asked) ? asked : []).map((id) => String(id).trim()))];
  const spaced = blockedBy.filter((id) => /\s/.test(id));
  if (spaced.length) return [400, { ok: false, error: 'bad_blocker', message: 'Separate blocker ids with commas, not spaces: --blocked-by ' + blockedBy.flatMap((id) => id.split(/[\s,]+/)).filter(Boolean).join(',') + '.' }];
  const unknown = blockedBy.filter((id) => !all.some((t) => t.id === id));
  if (unknown.length) return [400, { ok: false, error: 'bad_blocker', message: 'No such ticket: ' + unknown.join(', ') + '. Run ticket.ts list to see the ids, and give each one that exists, separated by commas.' }];
  const { shapes, error: badShapes } = shapesFrom(askedShapes, all, null);
  if (badShapes) return badShapes;
  const live = all.filter((t) => t.status !== 'done' && t.status !== 'rejected');
  const standing = isDev(agent) ? standingOf(title) : null;
  const first = standing && all.find((t) => t.repo === repo && ['triage', 'ready', 'parked'].includes(t.status) && t.title.toLowerCase() === standing.title.toLowerCase());
  if (first) return [409, { ok: false, error: 'standing_exists', ticket: first.id, message: 'Ticket ' + first.id + ' is the standing "' + standing.title + '" ticket. A PR does not file its own: add yours as a note there: ticket.ts note ' + first.id + ' --body - <<\'EOF\'.' }];
  if (standing) { text = clean('From "' + title + '".\n\n' + text); title = standing.title; }
  const partTicket = isDev(agent) ? parts.existingPart(title, text, all, null) : null;
  if (partTicket) {
    const held = await store.get(channel, partTicket.id);
    if (held && (held.notes || []).length >= notes.MAX_NOTES) return [409, { ok: false, error: 'notes_full', ticket: partTicket.id, message: partTicket.id + ' is the ticket for that part and keeps ' + notes.MAX_NOTES + ' notes. Nothing removes a note, so it takes no more. Tell the PM or the Lead in a post on its chat.' }];
    await appendNote(channel, partTicket.id, agent, clean('From the ticket "' + title + '", which a Dev did not file because this part exists.\n\n' + text).slice(0, notes.MAX_NOTE));
    return [200, { ok: true, duplicate: true, noted: true, ticket: await view(channel, partTicket, all) }];
  }
  const same = (agent ? all.filter((t) => t.status !== 'done') : live).find((t) => t.repo === repo && t.title.toLowerCase() === title.toLowerCase() && (!t.base || t.base === base));
  if (same) return [200, { ok: true, duplicate: true, ticket: await view(channel, same, all) }];
  const redTest = agent ? redMainTest(channel, { title, text, kind, repo, base }) : null;
  const source = sourceOf(agent), taskKey = standing ? null : taskKeyOf(channel, agent);
  const filing = filingPlan.plan({ source, redMain: !!redTest, taskKey, filed: all, open: live, ticket: { title, body: text, repo } });
  if (filing.do === 'note') {
    const target = all.find((t) => t.id === filing.ticket);
    const held = await store.get(channel, target.id);
    if (held && (held.notes || []).length >= notes.MAX_NOTES) return [409, { ok: false, error: 'notes_full', ticket: target.id, message: target.id + ' is the ticket that covers this and keeps ' + notes.MAX_NOTES + ' notes. Nothing removes a note, so it takes no more. Tell the PM or the Lead in a post on its chat.' }];
    const why = filing.why === 'same-task' ? 'it is a second ticket from the same ' + (taskKey.startsWith('review') ? 'review' : 'task') : 'it is a close match of this ticket';
    await appendNote(channel, target.id, agent, clean('From the ticket "' + title + '", which the relay did not file because ' + why + '.\n\n' + text).slice(0, notes.MAX_NOTE));
    jamsModule.record(channel, { kind: 'filed-as-note', ticket: target.id, fix: oneLine('A ' + source + ' ticket "' + title + '" became a note on ' + target.id + ': ' + why + '.', 200), by: 'the relay' });
    return [200, { ok: true, duplicate: true, noted: true, notedOn: target.id, why: filing.why, ticket: await view(channel, target, all) }];
  }
  const approvedOnes = agent ? shapes.filter((id) => all.find((t) => t.id === id).status !== 'triage') : [];
  if (approvedOnes.length) return [403, { ok: false, error: 'bad_shapes', message: 'A session names only tickets in Triage with --shapes. ' + approvedOnes.join(', ') + ' left Triage, so only the person can make ' + (approvedOnes.length > 1 ? 'them' : 'it') + ' wait for a design ticket.' }];
  const fromPr = givenPr !== undefined ? givenPr : prOfAgent(channel, agent);
  if (!direct && proposes(agent) && !redTest && kind !== JAM) return addProposal(channel, { title, text, priority, repo, base, blockedBy, shapes, kind, labels, fromPr }, agent);
  const sourceLabel = filingPlan.labelOf(source);
  const allLabels = sourceLabel && !labels.includes(sourceLabel) ? labels.concat(sourceLabel) : labels;
  if (agent && !redTest && all.filter((t) => t.status === 'triage').length >= MAX_TRIAGE) {
    return refused(channel, agent, title, 'triage_full', { ok: false, error: 'triage_full', message: 'Triage already has ' + MAX_TRIAGE + ' tickets waiting for a person. Add this finding as a note on the closest open ticket instead: ticket.ts note <id> --body - <<\'EOF\'.' });
  }
  if (kind === JAM) priority = 'high';
  const rank = kind === JAM ? firstRank(all, priority, Date.now()) : lastRank(all, priority, Date.now());
  const origin = fromPr ? tasks.list(channel).find((x) => x.ticket && typeof x.pr === 'string' && x.pr.toLowerCase() === String(fromPr).toLowerCase()) : null;
  let ticket = await store.create(channel, Object.assign({ title, body: text, priority, rank, repo, base, blockedBy }, fromPr ? { fromPr } : {}, origin ? { fromTicket: String(origin.ticket) } : {}, taskKey ? { fromTask: taskKey } : {}, shapes.length ? { shapes } : {}, kind ? { kind } : {}, allLabels.length ? { labels: allLabels } : {}, ticketForm.needsDetail(text) ? { needsDetail: true } : {}, parent ? { parent } : {}, noParentWhy ? { noParentWhy } : {}, { status: agent && !redTest ? 'triage' : 'ready', createdBy: agent ? agentName(agent) : 'you' }, agent && !redTest ? {} : { approvedBy: 'you' }));
  if (!isTicketId(ticket.id)) {
    await store.update(channel, ticket.id, { status: 'rejected' }).catch(() => null);
    return [502, { ok: false, error: 'bad_id', message: 'The ticket store gave the new ticket the id ' + JSON.stringify(String(ticket.id).slice(0, 80)) + ', which is not safe in a route or a branch name (letters, digits, dashes and underscores, 64 at most, a letter or digit first). The ticket is rejected.' }];
  }
  history.add(channel, ticket, { stage: 'filed', by: ticket.createdBy }, agent || null);
  if (redTest) {
    try { await appendNote(channel, ticket.id, RELAYER, redTest.note); } catch (e) {
      console.error('Ticket ' + ticket.id + ' could not take the red-main note, so it waits in Triage: ' + e.message);
      ticket = (await store.update(channel, ticket.id, { status: 'triage', approvedBy: 'none' })) || ticket;
    }
  }
  filed(channel, ticket, agent, ticket.createdAt);
  metricsModule.noteForm(!ticket.needsDetail);
  if (agent && !counted && source !== 'relay') metricsModule.noteFiled(source);
  return [201, { ok: true, ticket: await view(channel, ticket, all.concat(ticket)), likely: likelyTwins(ticket, live) }];
}
function redMainTest(channel, t) {
  const mainRed = mainRedModule;
  for (const m of mainCi.redOf(channel)) {
    const rec = m.run && m.repo === t.repo && m.branch === t.base ? mainRed.recOf(channel, m.run.url) : null;
    const test = rec && mainRedPlan.namedBy({ title: t.title, body: t.text, kind: t.kind }, rec);
    if (test) return { test, note: mainRedPlan.approval(test, rec.url) };
  }
  return null;
}
function prOfAgent(channel, agent) {
  if (!agent || agent.lead || ['pm', 'coo', 'security', 'manager', 'relay'].includes(agent.role)) return null;
  const own = !agent.reviewOf && !agent.pr && tasks.list(channel).find((x) => x.owner && x.owner.terminal === agent.id && x.pr);
  const pr = agent.reviewOf || agent.pr || (own && own.pr);
  return typeof pr === 'string' && pr ? pr.toLowerCase() : null;
}
function refused(channel, agent, title, limit, out) {
  console.log('Ticket refused by ' + limit + ' from ' + oneLine(agentName(agent), 60) + ': ' + oneLine(title, 120));
  metricsModule.noteRefused(limit);
  return [429, out];
}
const proposes = (agent) => proposals.enabled() && !!agent && !['pm', 'coo', 'security', 'manager', 'relay'].includes(agent.role);
function addProposal(channel, fields, agent) {
  const made = proposals.add(channel, Object.assign({}, fields, { by: agentName(agent), source: sourceOf(agent), terminal: agent.id || null, sessionId: agent.sessionId || null }));
  if (made.full) return [429, { ok: false, error: 'proposals_full', message: 'The PM has ' + made.full + ' proposals to decide. Add this finding as a note on the closest open ticket instead: ticket.ts note <id> --body - <<\'EOF\'.' }];
  const p = made.proposal;
  if (!made.again) metricsModule.noteFiled(sourceOf(agent));
  if (!made.again) chatModule.announce(channel, '@PM A session proposed a ticket, ' + p.id + (p.fromPr ? ', and the review of ' + p.fromPr + ' waits on it, so decide it now' : '') + '. Run ticket.ts proposals, rewrite each body into the ticket form, then decide it with ticket.ts decide.');
  return [202, { ok: true, proposed: true, again: !!made.again, proposal: proposals.view(p), message: 'Proposed to the PM as ' + p.id + '; it will be filed, added to a ticket or dropped, with a reason.' }];
}
const agentName = (t) => (t.role === 'manager' ? 'Manager' : t.role === 'pm' ? 'PM' : t.role === 'coo' ? 'COO' : t.role === 'relay' ? 'The relay' : t.lead ? 'Lead' : t.title ? 'Worker on ' + t.title : 'Session ' + t.sessionId.slice(0, 8)).slice(0, 60);

async function moveBlockers(channel, all, oldId, targets) {
  const moved = [];
  for (const d of all) {
    if (d.id === oldId || !ORDERABLE.includes(d.status) || !(d.blockedBy || []).includes(oldId)) continue;
    const add = targets.filter((id) => id !== d.id && !waitsOn(id, d.id, all, new Set()));
    await store.update(channel, d.id, { blockedBy: [...new Set((d.blockedBy || []).filter((b) => b !== oldId).concat(add))] });
    moved.push(d.id);
  }
  return moved;
}
async function move(channel, ticket, body, agent) {
  const to = String(body.to || '');
  const pr = clean(body.pr);
  const mayMove = !starting.has(channel + '/' + ticket.id) && !tasks.ofTicket(channel, ticket) && (MOVES[ticket.status] || []).includes(to);
  const asked = !!agent && to === 'done' && mayMove && PR_LINK.test(pr);
  const doubt = asked && await prDoubt(ticket, pr);
  if (doubt) return [409, { ok: false, error: doubt[0], message: doubt[1] }];
  return inTurn(channel, async () => {
    const all = await store.list(channel);
    const now = all.find((t) => t.id === ticket.id) || ticket;
    if (starting.has(channel + '/' + now.id)) return [409, { ok: false, error: 'started', message: 'This ticket is starting. Once it has, move its task instead.' }];
    const replacedBy = body.replacedBy === undefined || body.replacedBy === null || body.replacedBy === '' ? null : clean(body.replacedBy);
    if (replacedBy) {
      if (agent) return [403, { ok: false, error: 'forbidden', message: 'Only the person rejects a ticket as replaced. A PM or Lead proposes to replace it.' }];
      const target = all.find((t) => t.id === replacedBy);
      if (to !== 'rejected') return [400, { ok: false, error: 'bad_replaced', message: '"replacedBy" goes with "to": "rejected".' }];
      if (replacedBy === now.id || !target || target.status === 'rejected') return [400, { ok: false, error: 'bad_replaced', message: replacedBy === now.id ? 'A ticket cannot replace itself.' : !target ? 'No such ticket: ' + replacedBy + '.' : replacedBy + ' was rejected, so it cannot replace ' + now.id + '.' }];
    }
    if ((to === 'done' || now.status === 'started') && tasks.ofTicket(channel, now)) return [409, { ok: false, error: 'started', message: now.status === 'started' ? 'This ticket has a task. Move its task instead.' : 'This ticket has a task. It is done when its task is.' }];
    if (agent && (to === 'parked' || now.status === 'parked')) return [403, { ok: false, error: 'forbidden', message: 'Only the person parks a ticket or takes it out of Parked.' }];
    if (agent && now.status === 'started' && to === 'ready') return [403, { ok: false, error: 'forbidden', message: 'Only the person moves a started ticket back to Ready.' }];
    if (!(MOVES[now.status] || []).includes(to)) return [409, { ok: false, error: 'bad_move', message: 'A ' + now.status + ' ticket cannot move to ' + (to || 'nothing') + ' from here.' }];
    if (to === 'done' && !PR_LINK.test(pr)) return [400, { ok: false, error: 'bad_pr', message: 'To mark a ticket done without a task, give the link of the PR that merged it, such as https://github.com/owner/repo/pull/12.' }];
    if (agent && to === 'done' && !asked) return [409, { ok: false, error: 'changed', message: now.id + ' changed while this move waited, so the relay did not check ' + pr + ' with gh. Move it again.' }];
    const owner = to === 'done' && prOwner(channel, pr, now, all);
    if (owner) return [409, { ok: false, error: 'pr_taken', message: pr + ' is already the PR of ' + owner + ', so it cannot mark ' + now.id + ' done. Give the PR that delivered ' + now.id + '.' }];
    const reason = to === 'parked' ? oneLine(body.reason, MAX_REASON) : '';
    if (to === 'parked' && !reason) return [400, { ok: false, error: 'bad_reason', message: 'To park a ticket, say why it waits, in "reason".' }];
    const woken = to === 'parked' ? wakeFrom(body) : { wake: null };
    if (!woken.error && woken.wake && woken.wake.kind === 'ticket' && woken.wake.target === now.id) return [400, { ok: false, error: 'bad_wake', message: 'A ticket cannot wait for itself.' }];
    if (woken.error) return [400, { ok: false, error: woken.error.code, message: woken.error.message }];
    const keepsApproval = to === 'parked' || (now.status === 'parked' && to === 'ready');
    const changes = Object.assign({ status: to }, now.codeOnMain ? { codeOnMain: false } : {}, now.approvedVia && (to === 'triage' || to === 'rejected') ? { approvedVia: null } : {}, to === 'parked' ? { parkedReason: reason, wake: woken.wake } : now.status === 'parked' ? { parkedReason: null, wake: null } : {}, now.proposal && (to === 'rejected' || to === 'done') ? { proposal: null } : {}, now.closedAs && to === 'triage' ? { closedAs: null, closedFor: null } : {}, replacedBy ? { closedAs: 'replaced', closedFor: [replacedBy] } : {}, to === 'done' ? { pr } : {}, to === 'ready' && now.status === 'started' ? {} : keepsApproval ? (to === 'ready' && !personApproved(now) ? { approvedBy: 'you' } : {}) : to === 'ready' ? { approvedBy: agent ? 'Lead' : 'you', approvedVia: null } : now.status === 'ready' || now.status === 'parked' ? { approvedBy: 'none' } : {});
    const moved = await store.update(channel, now.id, changes, { person: !agent });
    if (!agent && to === 'rejected' && typeof body.reason === 'string') words.record('reject', now.id, body.reason);
    if (to === 'done' || to === 'rejected') chat.deleteTicketRoom(channel, now.id, now.createdAt, to === 'done' ? 'the ticket moved to Done' : 'the ticket was rejected');
    history.add(channel, now, to === 'ready' && now.status !== 'started' && now.status !== 'parked' ? { stage: 'approved', by: agent ? 'Lead' : 'you' } : { stage: 'moved', from: now.status, to, by: agent ? 'Lead' : 'you' }, agent || null);
    const movedBlockers = replacedBy && body.moveBlockers === true ? await moveBlockers(channel, all, now.id, [replacedBy]) : [];
    const fresh = movedBlockers.length ? await listAll(channel) : all;
    return [200, Object.assign({ ok: true, ticket: await view(channel, moved, fresh) }, replacedBy ? { movedBlockers } : {})];
  });
}

const gh = (args, cwd) => ghModule.exec(args, { cwd, timeout: 20000 }).then((r) => (r.err ? { err: String(r.stderr || r.err.message).trim().split('\n')[0] } : { out: r.stdout }));
const run = (cmd, args, cwd) => new Promise<any>((done) => execFile(cmd, args, { cwd, timeout: 20000, env: Object.assign({}, process.env, { GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' }) }, (err, out, errOut) => done(err ? { err: String(errOut || err.message).trim().split('\n')[0] } : { out })));
const ownerRepo = (link) => { const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(link) || /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\//i.exec(link); return m ? (m[1] + '/' + m[2]).toLowerCase() : null; };
async function prDoubt(ticket, pr) {
  if (!ticket.repo || !fs.existsSync(ticket.repo)) return ['pr_unchecked', ticket.id + ' names no repo on this computer, so the relay cannot check that ' + pr + ' merged there. Ask the person to mark it Done.'];
  const view = await gh(['pr', 'view', pr, '--json', 'state,url'], ticket.repo);
  let got = null;
  try { got = view.out && JSON.parse(view.out); } catch (e) { got = null; }
  if (!got || !got.state) return ['pr_unchecked', 'gh could not read ' + pr + (view.err ? ': ' + view.err : '') + '. Check the link, or ask the person to mark ' + ticket.id + ' Done.'];
  if (got.state !== 'MERGED') return ['pr_not_merged', pr + ' has not merged: it is ' + String(got.state).toLowerCase() + '. Mark ' + ticket.id + ' Done once it merges.'];
  const remotes = await run('git', ['remote', '-v'], ticket.repo);
  const here = [...new Set(String(remotes.out || '').split('\n').map((l) => ownerRepo(l.split(/\s+/)[1] || '')).filter(Boolean))];
  const at = ownerRepo(got.url || pr);
  if (!here.includes(at) && !here.includes(ownerRepo(pr))) return ['pr_elsewhere', pr + ' is in ' + at + ', not in ' + (here.join(' or ') || 'a GitHub repo') + ', the repo of ' + ticket.id + '. Give the PR that delivered ' + ticket.id + '.'];
  return null;
}

function prOwner(channel, pr, ticket, all) {
  const same = (x) => typeof x === 'string' && x.toLowerCase() === pr.toLowerCase();
  const task = tasks.list(channel).find((x) => same(x.pr) || (x.history || []).some((h) => h.type === 'pr' && same(h.pr)));
  if (task) return 'task ' + task.id + (task.ticket ? ' (' + task.ticket + ')' : '') + ' · ' + task.title;
  const other = all.find((t) => t.id !== ticket.id && (same(t.pr) || (t.taskPrs || []).some(same)));
  return other ? 'ticket ' + other.id + ' · ' + other.title : null;
}

function shapesFrom(value, all, self) {
  if (value === undefined || value === null) return { shapes: [] };
  if (!Array.isArray(value) || value.some((x) => typeof x !== 'string' && typeof x !== 'number')) return { error: [400, { ok: false, error: 'bad_shapes', message: '"shapes" is a list of ticket ids.' }] };
  const shapes = [...new Set(value.map((x) => clean(x)).filter(Boolean))];
  if (self && shapes.includes(self)) return { error: [400, { ok: false, error: 'bad_shapes', message: 'A ticket cannot shape itself.' }] };
  const unknown = shapes.filter((id) => !all.some((t) => t.id === id));
  if (unknown.length) return { error: [400, { ok: false, error: 'bad_shapes', message: 'No such ticket: ' + unknown.join(', ') + '.' }] };
  return { shapes };
}
const ORDERABLE = ['triage', 'ready'];
const notReady = (agent, what, state) => [agent ? 403 : 409, { ok: false, error: 'not_ready', message: 'Only a ticket in Triage or Ready can change its ' + what + '. This one is ' + state + '.' }];
const setBy = (agent, what) => ({ orderedBy: !agent ? 'you' : agent.lead ? 'Lead' : 'PM', orderedWhat: what });
const NOT_YOURS = 'Only the person sets a ticket\'s priority and place in the work order, and a PM or Lead they let set it.';
function leadMayOrder(channel, id) {
  if (config.get('leadOrder')) return null;
  const off = 'The person has not let the Lead set priority. They turn it on with Let the Lead set priority in Settings. Until then, recommend an order and let them set it.';
  if (!config.get('leadUnstick') || !id) return off;
  const why = failuresModule.ticketMay(channel, id);
  return why ? off + ' Let the Lead unstick the board allows it only for a ticket linked to an open failure channel, while no blocked Dev runs. ' + why : null;
}
function sessionMayOrder(channel, agent, id) {
  if (agent.lead) return leadMayOrder(channel, id);
  if (agent.role !== 'pm') return NOT_YOURS;
  if (!trust.may(trust.ORDER)) return 'The person has not let the PM set the order. They raise PM trust to Order in Settings. Until then, recommend an order and let them set it.';
  if (pmCheck.seat(channel) !== agent) return 'Another PM is running, and only the standing PM, or else the newest running PM, may set the order.';
  return null;
}
function orderOff(channel, agent, id) {
  const no = agent && sessionMayOrder(channel, agent, id);
  return no ? [403, { ok: false, error: 'forbidden', message: no }] : null;
}
const noteBy = (agent) => (!agent ? 'you' : agent.role === 'relay' ? 'the relay' : agent.role === 'reviewer' || agent.reviewOf ? 'Reviewer' : oneLine(agentName(agent), 60));
async function appendNote(channel, id, agent, text) {
  const note = { by: noteBy(agent), role: agent ? oneLine(history.roleOf(agent) || '', 12) || null : null, at: new Date().toISOString(), text };
  if (typeof store.addNote === 'function') { await store.addNote(channel, id, note); return; }
  const now = await store.get(channel, id);
  await store.update(channel, id, { notes: ((now && now.notes) || []).concat(note) });
}
function addNote(channel, ticket, body, agent) {
  const text = clean(body.text);
  if (!text) return [400, { ok: false, error: 'bad_note', message: 'A note needs words.' }];
  if (text.length > notes.MAX_NOTE) return [400, { ok: false, error: 'bad_note', message: 'Keep the note to ' + notes.MAX_NOTE + ' characters.' }];
  return inTurn(channel, async () => {
    const now = await store.get(channel, ticket.id);
    if (!now) return [404, { ok: false, error: 'no_ticket', message: 'No such ticket on this channel.' }];
    if ((now.notes || []).length >= notes.MAX_NOTES) return [409, { ok: false, error: 'notes_full', message: now.id + ' keeps ' + notes.MAX_NOTES + ' notes. Nothing removes a note, so it takes no more. Put what the next session needs in a post on the ticket chat, or tell the person or the Lead, who can fold it into the body.' }];
    const note = { by: noteBy(agent), role: agent ? oneLine(history.roleOf(agent) || '', 12) || null : null, at: new Date().toISOString(), text };
    const noted = typeof store.addNote === 'function' ? await store.addNote(channel, now.id, note) : await store.update(channel, now.id, { notes: (now.notes || []).concat(note) });
    if (!noted) return [404, { ok: false, error: 'no_ticket', message: 'No such ticket on this channel.' }];
    if (!agent) words.record('note', now.id, text);
    const all = await listAll(channel);
    if (STANDING.some((s) => s.title === noted.title) && (noted.notes || []).length === SPLIT_AT) {
      chatModule.announce(channel, '@PM ' + noted.id + ' "' + noted.title + '" now holds ' + SPLIT_AT + ' notes. Read them and propose splitting them into buildable tickets, each with its own acceptance criteria.', noted.id);
    }
    return [200, { ok: true, ticket: await view(channel, noted, all.map((t) => (t.id === noted.id ? noted : t))) }];
  });
}
function askEarlier(channel, ticket, body, agent) {
  if ((ticket.notes || []).length >= notes.MAX_NOTES) return [409, { ok: false, error: 'notes_full', message: ticket.id + ' keeps ' + notes.MAX_NOTES + ' notes and takes no more, so there is nowhere to put an answer. Nothing was asked.' }];
  return askSession.run({ ticket: ticket.id, question: body.question, sessions: history.devSessions(channel), asked: metrics.asksOn, spend: metrics.noteAsk, add: (text) => addNote(channel, ticket, { text }, agent) });
}
const PROPOSALS = ['replace', 'merge', 'close', 'blockers'];
const CLOSED_AS = { replace: 'replaced', merge: 'merged', close: 'closed' };
const MAX_WHY = 500;
function proposalFrom(body): any {
  const bad = (message) => ({ error: [400, { ok: false, error: 'bad_proposal', message }] });
  const action = String(body.action || '');
  if (!PROPOSALS.includes(action)) return bad('A proposal is one of: ' + PROPOSALS.join(', ') + '.');
  const given = body.ids === undefined || body.ids === null ? [] : body.ids;
  if (!Array.isArray(given) || given.some((x) => typeof x !== 'string' && typeof x !== 'number')) return bad('"ids" is a list of ticket ids.');
  const ids = [...new Set(given.map((x) => clean(x)).filter(Boolean))];
  if (action === 'replace' && !ids.length) return bad('Name the tickets that replace it.');
  if (action === 'merge' && ids.length !== 1) return bad('Name the one ticket it merges into.');
  if (action === 'close' && ids.length) return bad('Closing names no other ticket. To point at the tickets that take its place, propose replace.');
  const why = oneLine(body.why || '');
  if (why.length > MAX_WHY) return bad('Keep the reason to ' + MAX_WHY + ' characters.');
  return { proposal: { action, ids, why } };
}
function waitsOn(from, target, all, seen) {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const t = all.find((x) => x.id === from);
  return !!t && (t.blockedBy || []).some((b) => waitsOn(b, target, all, seen));
}
function proposalProblem(now, p, all) {
  if (p.ids.includes(now.id)) return p.action === 'blockers' ? 'A ticket cannot block itself.' : 'A ticket cannot go into itself.';
  const unknown = p.ids.filter((id) => !all.some((t) => t.id === id));
  if (unknown.length) return 'No such ticket: ' + unknown.join(', ') + '.';
  const gone = p.ids.filter((id) => all.find((t) => t.id === id).status === 'rejected');
  if (gone.length) return gone.join(', ') + (gone.length > 1 ? ' were' : ' was') + ' rejected, so ' + now.id + (p.action === 'blockers' ? ' cannot wait for ' : ' cannot go into ') + (gone.length > 1 ? 'them' : 'it') + '.';
  if (p.action !== 'blockers') return null;
  const loop = p.ids.find((id) => waitsOn(id, now.id, all, new Set()));
  return loop ? loop + ' already waits for ' + now.id + ', so ' + now.id + ' cannot wait for it.' : null;
}
const hasPr = (task) => !!task.pr || (task.history || []).some((h) => h.type === 'pr');
const SHA = /^[0-9a-f]{7,40}$/i;
const endAfter = new Set();
const ownTaskOf = (channel, ticket, agent) => (agent && !agent.lead && !['pm', 'coo', 'security', 'manager', 'reviewer'].includes(agent.role) && !agent.reviewOf && tasks.list(channel).find((x) => x.ticket === ticket.id && x.ticketAt === ticket.createdAt && x.owner && x.owner.terminal === agent.id)) || null;
async function proposeNotNeeded(channel, ticket, body, agent, task) {
  const no = (code, error, message) => [code, { ok: false, error, message }];
  if (String(body.action || 'close') !== 'close') return no(403, 'forbidden', 'The Dev of a task proposes only to close its ticket as not needed. The PM and the Lead propose the rest.');
  if (task.state === 'done') return no(409, 'bad_move', 'This task is already done.');
  if (hasPr(task)) return no(409, 'has_pr', 'This task has a PR, so it is done when the PR merges.');
  const commit = clean(body.commit);
  const why = oneLine(body.why || '');
  if (!SHA.test(commit)) return no(400, 'bad_commit', 'Give the commit that did the work, with --commit and its hash (7 to 40 hex digits).');
  if (!why) return no(400, 'bad_why', 'Give the reason in one line, with --why.');
  if (why.length > MAX_WHY) return no(400, 'bad_why', 'Keep the reason to ' + MAX_WHY + ' characters.');
  const checked = await tasks.checkRemote(task.repo, task.base);
  if (['unpushed', 'unreachable'].includes(checked.state)) return no(409, 'not_on_main', 'The relay cannot check the commit ' + commit + ' against ' + checked.remote + '/' + task.base + ' (' + task.base + ' is ' + (checked.state === 'unpushed' ? 'not on ' + checked.remote + ' yet' : checked.remote + ' could not be reached') + '), so it cannot take it as the work.');
  const home = checked.remote ? 'refs/remotes/' + checked.remote + '/' + task.base : task.base;
  const homeName = checked.remote ? checked.remote + '/' + task.base : task.base;
  let full;
  try {
    full = await tasks.git(task.repo, ['rev-parse', '--verify', '--quiet', commit + '^{commit}']);
    await tasks.git(task.repo, ['merge-base', '--is-ancestor', full, home]);
  } catch (e) { return no(409, 'not_on_main', 'The commit ' + commit + ' is not on ' + homeName + ', so the relay cannot take it as the work. Open a PR for the work instead.'); }
  const made = await inTurn(channel, async () => {
    if (task.state === 'done' || !tasks.list(channel).includes(task)) return no(409, 'bad_move', 'This task is already done.');
    if (hasPr(task)) return no(409, 'has_pr', 'This task has a PR, so it is done when the PR merges.');
    const now = (await listAll(channel)).find((t) => t.id === ticket.id) || ticket;
    if (now.status !== 'started') return no(409, 'not_started', now.id + ' is ' + now.status + ', so there is no task of it to end.');
    const proposal = { action: 'close', ids: [], why, commit: full, by: 'Dev', at: new Date().toISOString() };
    await store.update(channel, now.id, { proposal });
    try {
      tasks.setState(channel, task, 'done', 'Dev', 'Not needed: the work is on ' + task.base + ' in commit ' + full.slice(0, 10) + '. ' + why);
    } catch (e) {
      await store.update(channel, now.id, { proposal: null }).catch(() => {});
      throw e;
    }
    history.add(channel, now, { stage: 'proposal', by: 'Dev', action: 'close', ids: [], why: oneLine('Not needed, commit ' + full.slice(0, 10) + '. ' + why, MAX_WHY) }, agent);
    jamsModule.record(channel, { kind: 'not-needed', ticket: now.id, fix: oneLine('The Dev proposed to close it as not needed: commit ' + full.slice(0, 10) + ' on ' + task.base + '. ' + why, 200), by: 'the relay' });
    return [200, { now }];
  });
  if (made[0] !== 200) return made;
  const { now } = made[1];
  endAfter.add(agent);
  try {
    await addNote(channel, now, { text: 'The Dev proposes to close this as not needed. The work is on ' + task.base + ' in commit ' + full.slice(0, 10) + ': ' + why }, agent);
  } catch (e) { console.error('Ticket store (' + store.name + ') could not note the proposal on ' + now.id + ': ' + e.message); }
  let did = 'proposed';
  if (trust.level() >= trust.MERGE) {
    const decided = await decide(channel, now, { decision: 'approve' }, 'PM');
    if (decided[1].ok) did = 'carried out';
  }
  const fresh = await listAll(channel);
  const words = did === 'proposed' ? 'The proposal to close ' + now.id + ' as not needed waits for the person. Your task is done and your session ends.' : 'PM trust is Close and merge, so the relay approved it: ' + now.id + ' is closed as not needed. Your session ends.';
  return [200, { ok: true, did, message: words, ticket: await view(channel, fresh.find((t) => t.id === now.id) || now, fresh) }];
}
async function propose(channel, ticket, body, agent) {
  const own = ownTaskOf(channel, ticket, agent);
  if (own) return proposeNotNeeded(channel, ticket, body, agent, own);
  if (agent && !agent.lead && agent.role !== 'pm') return [403, { ok: false, error: 'forbidden', message: 'Only the PM and the Lead propose to replace, merge or close a ticket, or to change its blockers. File a ticket instead. The Dev of a ticket\'s own task can propose its close as not needed.' }];
  const { proposal, error } = proposalFrom(body);
  if (error) return error;
  return inTurn(channel, async () => {
    const all = await listAll(channel);
    const now = all.find((t) => t.id === ticket.id) || ticket;
    const state = starting.has(channel + '/' + now.id) ? 'starting' : now.status;
    if (!ORDERABLE.includes(state)) return [agent ? 403 : 409, { ok: false, error: 'not_ready', message: 'Only a ticket in Triage or Ready takes a proposal. This one is ' + state + '.' }];
    const problem = proposalProblem(now, proposal, all);
    if (problem) return [400, { ok: false, error: 'bad_proposal', message: problem }];
    const by = !agent ? 'you' : agent.lead ? 'Lead' : 'PM';
    Object.assign(proposal, { by, at: new Date().toISOString() });
    const changed = await store.update(channel, now.id, { proposal });
    history.add(channel, now, { stage: 'proposal', by, action: proposal.action, ids: proposal.ids, why: proposal.why || null }, agent || null);
    const message = (by === 'you' ? 'You propose' : 'The ' + by + ' proposes') + ' to ' + proposalWords(proposal, now.id) + '. Nothing changes until the person approves or declines it on the Board.';
    return [200, { ok: true, message, ticket: await view(channel, changed, all.map((t) => (t.id === now.id ? changed : t))) }];
  });
}
async function parkAsRelay(channel, id, reason) {
  const ticket = (await listAll(channel)).find((t) => t.id === String(id));
  if (!ticket || !['triage', 'ready'].includes(ticket.status)) return { ok: false };
  const [code] = await move(channel, ticket, { to: 'parked', reason }, null);
  if (code !== 200) return { ok: false };
  await addNote(channel, ticket, { text: 'The relay parked this ticket: ' + reason }, RELAYER);
  return { ok: true };
}

async function holdByRelay(channel, ticket, hold) {
  const made = await inTurn(channel, async () => {
    const all = await listAll(channel);
    const now = all.find((t) => t.id === ticket.id) || ticket;
    if (!ORDERABLE.includes(starting.has(channel + '/' + now.id) ? 'starting' : now.status) || now.proposal) return null;
    const { proposal, error } = proposalFrom({ action: hold.action, ids: hold.ids, why: hold.why });
    if (error || proposalProblem(now, proposal, all)) return null;
    Object.assign(proposal, { by: 'relay', at: new Date().toISOString() });
    await store.update(channel, now.id, { proposal });
    history.add(channel, now, { stage: 'proposal', by: 'relay', action: proposal.action, ids: proposal.ids, why: proposal.why || null });
    jamsModule.record(channel, { kind: 'pm-check-held', ticket: now.id, fix: oneLine('The relay held it before the PM check, with no PM turn: ' + proposal.why, 200), by: 'the relay' });
    return now;
  });
  if (!made) return { ok: false, did: null };
  await addNote(channel, made, { text: 'The relay checked this before the PM and holds it: ' + hold.why + ' A proposal to ' + proposalWords(hold, made.id) + ' waits for the person.' }, RELAYER);
  if (trust.level() < trust.MERGE || hold.proposeOnly) return { ok: true, did: 'proposed' };
  const decided = await decide(channel, made, { decision: 'approve' }, 'relay');
  if (!decided[1].ok) return { ok: true, did: 'proposed' };
  await addNote(channel, made, { text: 'PM trust is Close and merge, so the relay carried it out. To bring it back, move it to Triage.' }, RELAYER);
  return { ok: true, did: 'carried out' };
}
function decide(channel, ticket, body, by = 'you') {
  const decision = String((body && body.decision) || '');
  if (!['approve', 'decline'].includes(decision)) return [400, { ok: false, error: 'bad_param', message: '"decision" is approve or decline.' }];
  return inTurn(channel, async () => {
    const all = await listAll(channel);
    const now = all.find((t) => t.id === ticket.id) || ticket;
    const p = now.proposal;
    if (!p) return [409, { ok: false, error: 'no_proposal', message: 'No proposal waits on ' + now.id + '.' }];
    const step = { by, action: p.action, ids: p.ids, from: p.by };
    if (decision === 'decline') {
      const changed = await store.update(channel, now.id, { proposal: null });
      const idle = p.commit && tasks.list(channel).find((x) => x.ticket === now.id && x.ticketAt === now.createdAt && x.state === 'done');
      if (idle) tasks.setState(channel, idle, 'building', by, 'The proposal to close it as not needed was declined, so the work goes on. Bring the Dev back.');
      history.add(channel, now, Object.assign({ stage: 'proposal-declined' }, step));
      return [200, { ok: true, ticket: await view(channel, changed, all.map((t) => (t.id === now.id ? changed : t))) }];
    }
    const state = starting.has(channel + '/' + now.id) ? 'starting' : now.status;
    if (!ORDERABLE.includes(state) && !(p.commit && state === 'started')) return [409, { ok: false, error: 'not_ready', message: now.id + ' is ' + state + ' now, so the proposal no longer fits. Decline it.' }];
    const problem = p.commit ? null : proposalProblem(now, p, all);
    if (problem) return [409, { ok: false, error: 'stale', message: problem + ' Decline the proposal, or change the Board first.' }];
    const changes = p.commit ? { status: 'done', closedAs: 'not-needed', closedFor: [], notNeeded: { commit: p.commit, why: p.why, by: p.by }, proposal: null }
      : p.action === 'blockers' ? { blockedBy: p.ids, proposal: null }
      : Object.assign({ status: 'rejected', closedAs: CLOSED_AS[p.action], closedFor: p.ids, proposal: null }, now.status === 'ready' ? { approvedBy: 'none' } : {});
    const changed = await store.update(channel, now.id, changes);
    const movedBlockers = body && body.moveBlockers === true && ['replace', 'merge'].includes(p.action) && !p.commit ? await moveBlockers(channel, all, now.id, p.ids) : [];
    if (movedBlockers.length) all.splice(0, all.length, ...(await listAll(channel)));
    history.add(channel, now, Object.assign({ stage: 'proposal-approved' }, step));
    if (changes.status === 'rejected') chat.deleteTicketRoom(channel, now.id, now.createdAt, 'the ticket was ' + CLOSED_AS[p.action]);
    else if (p.commit) chat.deleteTicketRoom(channel, now.id, now.createdAt, 'the ticket was closed as not needed');
    return [200, { ok: true, movedBlockers, ticket: await view(channel, changed, all.map((t) => (t.id === now.id ? changed : t))) }];
  });
}

async function leadMergesTwin(channel, ticket, body) {
  const failures = failuresModule, into = Array.isArray(body.ids) ? body.ids[0] : null;
  return body.action === 'merge' && config.get('leadUnstick') && !!into && failures.bothLinked(channel, ticket.id, into);
}
async function carryOut(channel, ticket) {
  const decided = await decide(channel, ticket, { decision: 'approve' }, 'Lead');
  if (!decided[1].ok) return decided;
  const note = await addNote(channel, ticket, { text: 'Let the Lead unstick the board is on, and both tickets are linked to one failure channel, so the relay merged this one into ' + (decided[1].ticket.closedFor || []).join(', ') + '. To bring it back, move it to Triage.' }, RELAYER);
  return [200, Object.assign({ ok: true, message: 'Merged ' + ticket.id + ' into ' + (decided[1].ticket.closedFor || []).join(', ') + '.' }, note[1].ok ? { ticket: note[1].ticket } : { ticket: decided[1].ticket })];
}
const OPEN_STATUS = ['triage', 'ready', 'started'];
const RELAYER = { role: 'relay', who: 'the relay', sessionId: 'relay' };
async function closeForFailure(channel, ids, pr, others, key) {
  const n = (link) => '#' + String(link).split('/').pop();
  for (const id of ids) {
    const closed = await inTurn(channel, async () => {
      const all = await listAll(channel), now = all.find((t) => t.id === id);
      if (!now || !ORDERABLE.includes(now.status) || starting.has(channel + '/' + id)) return null;
      await store.update(channel, id, Object.assign({ status: 'rejected', closedAs: 'closed', closedFor: [], proposal: null }, now.status === 'ready' ? { approvedBy: 'none' } : {}));
      history.add(channel, now, { stage: 'moved', from: now.status, to: 'rejected', by: 'relay', pr });
      chat.deleteTicketRoom(channel, id, now.createdAt, 'PR ' + n(pr) + ' fixed the failure ' + key);
      return now;
    });
    if (closed) await addNote(channel, closed, { text: 'The check ' + key + ' was fixed by PR ' + n(pr) + ', which merged, so the relay closed this ticket.' + (others.length ? ' It also blocked ' + others.map(n).join(', ') + '.' : '') }, RELAYER);
  }
  changed(channel);
}
const ADVICE_WORDS = { start: 'start', first: 'another first', 'not-needed': 'not needed', duplicate: 'a duplicate', 'part-of': 'part of another ticket', later: 'not startable until another is done' };
const HOLDS = { 'not-needed': 'close', duplicate: 'merge', 'part-of': 'merge' };
function adviceFrom(body): any {
  const bad = (message) => ({ error: [400, { ok: false, error: 'bad_advice', message }] });
  const answer = String(body.answer || '');
  if (!ANSWERS.includes(answer)) return bad('The answer is one of: ' + ANSWERS.join(', ') + '.');
  const why = oneLine(body.why || '');
  if (!why) return bad('Give the reason in one or two sentences, with --why.');
  if (why.length > MAX_WHY) return bad('Keep the reason to ' + MAX_WHY + ' characters.');
  const of = clean(body.of);
  if (answer !== 'start' && answer !== 'not-needed' && !of) return bad('Name the other ticket with --of.');
  if ((answer === 'start' || answer === 'not-needed') && of) return bad('"' + answer + '" names no other ticket.');
  return { advice: { answer, why, of: of || null } };
}
function advise(channel, ticket, body, agent) {
  if (!agent || agent.role !== 'pm') return [403, { ok: false, error: 'forbidden', message: 'Only the PM answers the check of a ticket.' }];
  if (!trust.may(trust.ADVISE)) return [403, { ok: false, error: 'forbidden', message: 'PM trust is Off, so the PM does not check tickets.' }];
  if (pmCheck.seat(channel) !== agent) return [403, { ok: false, error: 'forbidden', message: 'Another PM is running, and only the standing PM, or else the newest running PM, may answer the check.' }];
  const { advice, error } = adviceFrom(body);
  if (error) return error;
  return inTurn(channel, async () => {
    const all = await listAll(channel);
    const now = all.find((t) => t.id === ticket.id) || ticket;
    const state = starting.has(channel + '/' + now.id) ? 'starting' : now.status;
    if (!ORDERABLE.includes(state)) return [403, { ok: false, error: 'not_ready', message: 'Only a ticket in Triage or Ready takes advice. This one is ' + state + '.' }];
    const other = advice.of && all.find((t) => t.id === advice.of);
    if (advice.of && (!other || other.id === now.id)) return [400, { ok: false, error: 'bad_advice', message: 'No other ticket ' + advice.of + ' to name.' }];
    return [200, { advice, now }];
  }).then(async (checked) => {
    if (checked[0] !== 200) return checked;
    const { now } = checked[1];
    const rung = trust.level();
    const text = 'PM check, ' + ADVICE_WORDS[advice.answer] + (advice.of ? ' (' + advice.of + ')' : '') + ': ' + advice.why;
    const noted = await addNote(channel, now, { text }, agent);
    if (!noted[1].ok && noted[1].error !== 'notes_full') return noted;
    history.add(channel, now, { stage: 'pm-advice', by: 'PM', answer: advice.answer, of: advice.of, why: advice.why, rung }, agent);
    let did = 'advised';
    if (rung >= trust.HOLD && HOLDS[advice.answer]) {
      const proposed = await propose(channel, now, { action: HOLDS[advice.answer], ids: advice.of ? [advice.of] : [], why: advice.why }, agent);
      if (!proposed[1].ok) {
        pmCheck.answered(channel, now.id, advice, 'advised');
        return [proposed[0], Object.assign({}, proposed[1], { message: 'Your advice is on the ticket, but the proposal was refused: ' + proposed[1].message })];
      }
      did = 'proposed';
      if (rung >= trust.MERGE) {
        const decided = await decide(channel, now, { decision: 'approve' }, 'PM');
        if (!decided[1].ok) {
          pmCheck.answered(channel, now.id, advice, 'proposed');
          return [decided[0], Object.assign({}, decided[1], { message: 'Your advice is on the ticket and the proposal waits for the person, but carrying it out failed: ' + decided[1].message })];
        }
        did = 'carried out';
        const carried = HOLDS[advice.answer] === 'merge' ? 'merged it into ' + advice.of : 'closed it';
        await addNote(channel, now, { text: 'PM trust is Close and merge, so the PM ' + carried + ': ' + advice.why + ' To bring it back, move it to Triage.' }, agent);
      }
    }
    if (advice.answer === 'later' && rung >= trust.HOLD) {
      const problem = proposalProblem(now, { action: 'blockers', ids: [advice.of], why: advice.why }, await listAll(channel));
      if (problem) {
        pmCheck.answered(channel, now.id, advice, 'advised');
        return [409, { ok: false, error: 'bad_advice', message: 'Your advice is on the ticket, but ' + now.id + ' cannot wait for ' + advice.of + ': ' + problem }];
      }
      await store.update(channel, now.id, { blockedBy: [...new Set((now.blockedBy || []).concat(advice.of))] });
      await addNote(channel, now, { text: 'The relay recorded this ticket as blocked by ' + advice.of + ', so it starts by itself when ' + advice.of + ' is done. Not rejected.' }, RELAYER);
      did = 'blocked';
    }
    pmCheck.answered(channel, now.id, advice, did);
    const fresh = await listAll(channel);
    const words = did === 'blocked' ? 'Advice saved on ' + now.id + ', and it is blocked by ' + advice.of + ' now: it starts by itself when ' + advice.of + ' is done.' : did === 'advised' ? 'Advice saved on ' + now.id + '.' : did === 'proposed' ? 'Advice saved on ' + now.id + ', and a proposal waits for the person, so it does not start.' : 'Advice saved on ' + now.id + ', and the relay carried it out.';
    return [200, { ok: true, did, answer: advice.answer, message: words, ticket: await view(channel, fresh.find((t) => t.id === now.id) || now, fresh) }];
  });
}

function setPlace(channel, ticket, body, agent) {
  const before = body.before === undefined ? null : String(body.before), after = body.after === undefined ? null : String(body.after);
  if ((before === null) === (after === null)) return [400, { ok: false, error: 'bad_param', message: 'Give one of "before" or "after": the id of the ticket to go next to.' }];
  const otherId = before === null ? after : before;
  return inTurn(channel, async () => {
    const off = orderOff(channel, agent, ticket.id);
    if (off) return off;
    const all = await listAll(channel);
    const stateOf = (t) => (starting.has(channel + '/' + t.id) ? 'starting' : t.status);
    const movable = (t) => ORDERABLE.includes(stateOf(t));
    const now = all.find((t) => t.id === ticket.id) || ticket;
    if (!movable(now)) return notReady(agent, 'place', stateOf(now));
    const other = all.find((t) => t.id === otherId);
    if (!other || other.id === now.id) return [400, { ok: false, error: 'bad_ticket', message: 'No other ticket ' + otherId + ' to go next to.' }];
    if (!movable(other)) return [409, { ok: false, error: 'not_ordered', message: other.id + ' is ' + stateOf(other) + '. Only Triage and Ready tickets are in the work order.' }];
    if ((other.priority || 'normal') !== (now.priority || 'normal')) return [409, { ok: false, error: 'other_priority', message: other.id + ' has ' + (other.priority || 'normal') + ' priority and ' + now.id + ' has ' + (now.priority || 'normal') + '. Change the priority first.' }];
    const writes = placeNear(all, now, other, after !== null, movable);
    await writeRanks(channel, all, writes, now.id, setBy(agent, 'place'));
    if (!writes.some(([id]) => id === now.id)) await store.update(channel, now.id, setBy(agent, 'place'));
    const fresh = await listAll(channel);
    return [200, { ok: true, ticket: await view(channel, fresh.find((t) => t.id === now.id), fresh) }];
  });
}
async function writeRanks(channel, all, writes, markId, mark) {
  const done = [];
  try {
    for (const [id, rank] of writes) { await store.update(channel, id, Object.assign({ rank }, id === markId ? mark : {})); done.push(id); }
  } catch (e) {
    const stuck = [];
    for (const id of done.reverse()) {
      try { await store.update(channel, id, { rank: all.find((t) => t.id === id).rank }); } catch (e2) { stuck.push(id); }
    }
    throw Object.assign(new Error('Moving the ticket failed partway: ' + e.message + (stuck.length ? ' The ranks of ' + stuck.join(', ') + ' could not be put back, so the order may be mixed. Move a ticket again to set it.' : ' The order is as it was before the move.')), { refused: !!e.refused });
  }
}

const unsettled = blockers.unsettled;
const personApproved = (t) => ('approvedBy' in t ? t.approvedBy === 'you' : t.createdBy === 'you');
const leadStarting = new Set();
const running = (channel, task) => { const w = terminal.find(channel, task.owner && task.owner.terminal); return !!(w && !w.exited); };
const unbriefedLeadTask = (channel) => tasks.list(channel).find((x) => x.by === 'Lead' && !x.briefed && running(channel, x)) || null;
function nextForLead(channel, all, self) {
  return boardOrder(all.filter((t) => t.status === 'ready' && t.repo && personApproved(t) && !unsettled(t, all).length && !heldBack(t, all) && !tasks.ofTicket(channel, t) && (t.id === self || !starting.has(channel + '/' + t.id))))[0] || null;
}
function leadMayStart(channel, ticket, all, agent) {
  if (ticket.status !== 'ready') return [409, { ok: false, error: 'not_ready', message: 'You can start only a Ready ticket. This one is ' + ticket.status + '.' }];
  if (!personApproved(ticket)) return [409, { ok: false, error: 'not_approved', message: 'No person approved ' + ticket.id + ' into Ready, so a person starts it.' }];
  const open = waitingFor(ticket, all);
  if (open.length) return [409, { ok: false, error: 'blocked', message: 'Waiting for ' + open.join(', ') + '.' }];
  const held = heldBack(ticket, all);
  if (held) return [409, { ok: false, error: 'held_back', message: ticket.id + ': ' + held + ' Only the person starts it.' }];
  const doubtful = unsettled(ticket, all);
  if (doubtful.length) return [409, { ok: false, error: 'blocker_not_done', message: doubtful.join(', ') + ' is not on the Board, so a person decides whether ' + ticket.id + ' still goes ahead.' }];
  const unbriefed = unbriefedLeadTask(channel);
  if (unbriefed) return [409, { ok: false, error: 'one_at_a_time', message: 'The worker on ' + (unbriefed.ticket || 'task ' + unbriefed.id) + ' has not picked up its brief yet. Start the next one after it has.' }];
  const over = tasks.leadRefusal(channel, agent);
  if (over) return over;
  const next = nextForLead(channel, all, ticket.id);
  if (next && next.id !== ticket.id) return [409, { ok: false, error: 'not_next', message: 'Start ' + next.id + ' first: it comes before ' + ticket.id + ' on the Board.' }];
  return null;
}

const starting = new Set<string>();
let holder: Function = () => null;
const holdStarts = (fn) => { holder = fn; };
const heldWhy = (channel) => holder(channel);
async function start(channel, ticket, body, ctx) {
  const agent = ctx.agent;
  if (!agent) return startTicket(channel, ticket, body, ctx);
  const held = heldWhy(channel);
  if (held) return [409, { ok: false, error: 'held', message: held }];
  if (leadStarting.has(channel)) return [409, { ok: false, error: 'one_at_a_time', message: 'You are already starting a ticket. Start the next one after its worker has picked up its brief.' }];
  leadStarting.add(channel);
  try { return await startTicket(channel, ticket, body, ctx, agent); } finally { leadStarting.delete(channel); }
}
const jiraKeyOf = (channel, id) => jiraKeys.keyOf({ id, jiraStore: store.name === 'jira', mirrorId: mirror && !swapped && jiraStart.isJira(process.env.RELAY_TICKET_MIRROR) ? mirror.mirrorId(channel, id) : null });
const taskBody = (channel, ticket, by) => ({ title: ticket.title, brief: notes.withNotes(ticket.body, ticket.notes) + (store.name === 'github' ? '\n\n' + notes.COMMENTS : ''), repo: ticket.repo, base: ticket.base, ticket: ticket.id, ticketAt: ticket.createdAt, jiraKey: jiraKeyOf(channel, ticket.id), kind: ticket.kind, by, approved: personApproved(ticket) });
const pairSide = (p, n) => headToHead.sideOf(p, n);
async function startTicket(channel, ticket, body, ctx, agent?, by?) {
  const key = channel + '/' + ticket.id;
  let pair = null, trial = null;
  if (body.headToHead !== undefined) {
    if (agent) return [403, { ok: false, error: 'forbidden', message: 'Only the person starts a head-to-head: it costs two Devs and two reviews for one ticket.' }];
    const p = headToHead.plan(body.headToHead);
    if (!p.ok) return [p.status, { ok: false, error: p.error, message: p.message }];
    if (p.role === 'reviewer') trial = headToHead.trialOf(p);
    else if (tasks.building(channel) + 2 > tasks.wipLimit()) return [409, { ok: false, error: 'wip_limit', message: 'A head-to-head starts two Devs, and the WIP limit of ' + tasks.wipLimit() + ' leaves room for fewer. Finish a task first, or raise the limit in Settings.' }];
    else pair = p;
  }
  if (tasks.ofTicket(channel, ticket)) return [409, { ok: false, error: 'started', message: 'This ticket already has a task.' }];
  if (ticket.status !== 'ready' && ticket.status !== 'started') return [409, { ok: false, error: 'not_ready', message: 'Only a Ready ticket can start. This one is ' + ticket.status + '.' }];
  if (ticket.container === true) return [409, { ok: false, error: 'container', message: ticket.id + ': ' + containerWhy }];
  if (!ticket.repo) return [409, { ok: false, error: 'no_repo', message: 'This ticket names no repo to work in.' }];
  if (starting.has(key)) return [409, { ok: false, error: 'started', message: 'This ticket is already starting.' }];
  starting.add(key);
  try {
    let all, refused;
    [all, ticket, refused] = await inTurn(channel, async () => {
      const live = typeof store.get === 'function' ? await store.get(channel, ticket.id, { fresh: true }) : null;
      const list = (await listAll(channel)).map((t) => (live && t.id === live.id ? live : t));
      const now = list.find((t) => t.id === ticket.id) || ticket;
      if (!isTicketId(now.id)) return [list, now, [409, { ok: false, error: 'bad_id', message: 'The id ' + JSON.stringify(String(now.id).slice(0, 80)) + ' is not safe in a branch name or a route, so this ticket does not start.' }]];
      if (now.status !== 'ready' && now.status !== 'started') return [list, now, [409, { ok: false, error: 'not_ready', message: 'Only a Ready ticket can start. This one is ' + now.status + '.' }]];
      const open = waitingFor(now, list);
      if (open.length) return [list, now, [409, { ok: false, error: 'blocked', message: 'Waiting for ' + open.join(', ') + '.' }]];
      const no = agent && leadMayStart(channel, now, list, agent);
      if (no) return [list, now, no];
      await store.update(channel, now.id, Object.assign({ status: 'started' }, now.proposal ? { proposal: null } : {}, store.name === 'github' ? { builtFrom: { title: now.title, body: now.body } } : {}));
      if (now.proposal) history.add(channel, now, { stage: 'proposal-dropped', by: by || (agent ? 'Lead' : 'you'), action: now.proposal.action, ids: now.proposal.ids, from: now.proposal.by }, agent || null);
      return [list, now, null];
    });
    if (refused) return refused;
    const settledNote = blockers.startNote(ticket, all);
    const made = (extra) => tasks.create(channel, { ...taskBody(channel, ticket, by || (agent ? 'Lead' : 'you')), lead: agent || undefined, cols: body.cols, rows: body.rows, ...extra }, ctx);
    let [status, out] = await made(pair ? { skillSet: pair.sets[0], headToHead: pairSide(pair, 0) } : trial ? { reviewTrial: trial } : {});
    let second = null;
    if (pair && status < 400) {
      [status, second] = await made({ skillSet: pair.sets[1], headToHead: pairSide(pair, 1) });
      if (status >= 400) {
        const first = tasks.list(channel).find((t) => t.id === out.task.id);
        await tasks.abandon(channel, first).catch((e) => ctx.log('Could not take back the first head-to-head task ' + first.id + ': ' + e.message));
        out = { ...second, message: 'The second Dev did not start, so the first was taken back: ' + second.message };
      }
    }
    if (status >= 400) {
      const baseGone = out.error === 'no_base' && ticket.base;
      await store.update(channel, ticket.id, { status: baseGone ? 'ready' : ticket.status });
      return [status, baseGone ? { ...out, message: out.message + ' Change this ticket\'s base on the Board, then press Start again.' } : out];
    }
    if (settledNote) await addNote(channel, ticket, { text: settledNote }, RELAYER);
    return [200, { ok: true, ticket: await view(channel, await store.get(channel, ticket.id), all), task: out.task, ...(second ? { tasks: [out.task, second.task] } : {}) }];
  } finally { starting.delete(key); }
}

async function pmGround(from): Promise<any> {
  let top, base;
  try { top = await tasks.git(from, ['rev-parse', '--show-toplevel']); } catch (e) { return [400, { ok: false, error: 'bad_repo', message: 'The PM needs a git repo: ' + from }]; }
  try { base = await tasks.branchOf(top); } catch (e) {
    if (e.noBranch) return [400, { ok: false, error: 'no_branch', message: e.message }];
    return [500, { ok: false, error: 'git', message: 'Git could not read the branch of ' + top + ': ' + e.message }];
  }
  const unusable = tasks.baseProblem(base);
  if (unusable) return [400, { ok: false, error: 'bad_base', message: unusable }];
  let repo;
  try { repo = await tasks.mainCheckout(top); } catch (e) { return [500, { ok: false, error: 'git', message: 'Git could not find the main checkout of ' + top + ': ' + e.message }]; }
  return [null, { top, base, repo }];
}

let ideaSeq = 0;
const owedIdeas = new Map();
hooks.sessionEnd((channel, t, code, closing) => {
  if (closing) return;
  for (const [key, o] of [...owedIdeas]) {
    if (o.terminal !== t.id) continue;
    owedIdeas.delete(key);
    delivery.drop(channel, key);
    o.lost('the PM ended first');
  }
});
async function askPm(channel, body, ctx) {
  const idea = clean(body.idea).replace(/\s+/g, ' ');
  if (!idea) return [400, { ok: false, error: 'bad_idea', message: 'Tell the PM what the idea is.' }];
  if (idea.length > MAX_BODY) return [400, { ok: false, error: 'bad_idea', message: 'Keep the idea to ' + MAX_BODY + ' characters.' }];
  const [bad, ground] = await pmGround(terminal.expand(body.repo));
  if (bad) return [bad, ground];
  const { top, base, repo } = ground;
  const pmSkills = skillsModule, first = pmSkills.slash('pm', pmSkills.TO_TICKETS);
  const sink: Piece[] = [], kept = keeper(sink);
  const lessonHolder: { lessonBriefs?: any[] } = {};
  const lessons = lessonsModule.blockFor('pm', lessonHolder, { repo: githubOf(repo), text: idea }, sink);
  const keep = (t) => { if (t && lessonHolder.lessonBriefs) t.lessonBriefs = (t.lessonBriefs || []).concat(lessonHolder.lessonBriefs).slice(-20); };
  const args = { idea, mayOrder: trust.may(trust.ORDER), notes: pmNotes.brief(repo), cli: CLI, skills: kept('skills', pmSkills.brief('pm', { started: first })) + kept('rules', rulesModule.brief()), lessons, sink };
  const seat = terminal.all(channel).find((t) => t.role === 'pm' && t.standing && !t.exited && !t.stopped);
  if (seat) {
    ideaSeq += 1;
    const key = 'idea ' + seat.id + ' ' + ideaSeq;
    const lost = (why) => { const said = 'The standing PM did not get the idea "' + idea.slice(0, 60) + '": ' + why + '.'; ctx.log(said); chatModule.announce(channel, said); };
    owedIdeas.set(key, { channel, terminal: seat.id, lost });
    const text = pmSkills.startWith(first, ideaForSeat({ ...args, repo }));
    keep(seat);
    seatReceipt.record(seat.sessionId, 'pm', sink);
    delivery.save(channel, { key, terminal: seat.id, sessionId: seat.sessionId, text, on: (what, why) => { receipt.delivered(seat.sessionId, what === 'delivered', why); if (owedIdeas.delete(key) && what !== 'delivered') lost(why || what); } });
    return [201, { ok: true, terminal: seat.id }];
  }
  const [status, started] = await checkouts.forPm(channel, { top, base, title: 'PM: ' + idea.slice(0, 70), cols: body.cols, rows: body.rows }, ctx);
  if (status >= 400) return [status, started];
  const typed = pmSkills.startWith(first, pmBrief(args));
  keep(terminal.all(channel).find((t) => t.id === started.id));
  seatReceipt.record(started.sessionId, 'pm', sink, { repo: started.cwd });
  delivery.promptOnce(channel, started.id, typed, seatReceipt.done(started.sessionId, (problem) => { if (problem) ctx.log('The PM was not briefed: ' + problem); }));
  return [201, { ok: true, terminal: started.id }];
}

async function seatPm(channel, from, ctx) {
  const [bad, ground] = await pmGround(from);
  let status, started, notes = '';
  if (bad) {
    ctx.log('The PM reads ' + from + ' itself, with no checkout of its own: ' + ground.message);
    const r = terminal.start(channel, { cwd: from, title: 'PM', role: 'pm' }, ctx, undefined, { standing: true });
    [status, started] = [r.status, r.body];
  } else {
    [status, started] = await checkouts.forPm(channel, { top: ground.top, base: ground.base, title: 'PM', standing: true }, ctx);
    notes = pmNotes.brief(ground.repo);
  }
  if (status >= 400) return [status, started];
  const sink: Piece[] = [];
  const typed = pmStanding(notes, sink, { holder: terminal.all(channel).find((t) => t.id === started.id), repo: githubOf(bad ? from : ground.repo) });
  seatReceipt.record(started.sessionId, 'pm', sink);
  delivery.promptOnce(channel, started.id, typed, seatReceipt.done(started.sessionId, (problem) => { if (problem) ctx.log('The PM was not briefed: ' + problem); }));
  return [201, { ok: true, terminal: started.id }];
}
const pmStanding = (notes, sink?: Piece[], seat?: { holder: any; repo: string | null }) => { const kept = keeper(sink); return standingBrief({ mayOrder: trust.may(trust.ORDER), notes, cli: CLI, skills: kept('skills', skillsModule.brief('pm')) + kept('rules', rulesModule.brief()), lessons: lessonsModule.blockFor('pm', seat ? seat.holder : null, { repo: seat ? seat.repo : null }, sink), sink }); };
async function briefPmAgain(channel, t) {
  const [bad, ground] = await pmGround(t.from || t.cwd);
  if (bad) console.error('The PM is briefed again without its notes file, since its repo could not be read: ' + ground.message);
  const sink: Piece[] = [];
  const typed = pmStanding(bad ? '' : pmNotes.brief(ground.repo), sink, { holder: t, repo: githubOf(bad ? (t.from || t.cwd) : ground.repo) });
  seatReceipt.record(t.sessionId, 'pm', sink);
  delivery.promptOnce(channel, t.id, typed, seatReceipt.done(t.sessionId, (problem) => { if (problem) console.error('The PM was not briefed again after its refresh: ' + problem); }));
}
hooks.sessionMoved((channel, t, was) => {
  if (t.role !== 'pm' || !t.standing || !t.refresh || t.sessionId === was) return;
  terminal.owePrompt(t, 'The PM brief, after its refresh');
  briefPmAgain(channel, t).catch((e) => { terminal.owePrompt(t, null); console.error('The PM was not briefed again after its refresh: ' + e.message); });
});

function approveReady(channel, body) {
  const ids = body && body.ids;
  if (ids !== undefined && (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string'))) return [400, { ok: false, error: 'bad_param', message: '"ids" is a list of ticket ids.' }];
  return inTurn(channel, async () => {
    const all = await store.list(channel), approved = [];
    const wanted = (t) => t.status === 'ready' && (!personApproved(t) || approvalOld(t)) && !starting.has(channel + '/' + t.id) && (!ids || ids.includes(t.id));
    for (const t of all.filter(wanted)) { await store.update(channel, t.id, Object.assign({ approvedBy: 'you' }, personApproved(t) ? { approvedAt: new Date().toISOString() } : {}), { person: true }); history.add(channel, t, { stage: personApproved(t) ? 'renewed' : 'approved', by: 'you' }); approved.push(t.id); }
    return [200, { ok: true, approved }];
  });
}

async function board(channel) {
  const all = await listAll(channel), needs = needsYouOf(channel);
  const lead = terminal.leadOf(channel);
  return { ok: true, store: store.name, wipLimit: tasks.wipLimit(), leadStarts: lead ? lead.starts || 0 : 0, leadStartsLeft: lead ? lead.startsLeft || 0 : 0, statuses: STATUSES, kinds: kindsOf(all), labels: labelsOf(all), tickets: await Promise.all(boardOrder(all).map((t) => view(channel, t, all, needs))) };
}
const changeWatchers = [];
const onChange = (fn) => changeWatchers.push(fn);
const filedWatchers = hooks.ticketFiled.fns;
const onFiled = hooks.ticketFiled;
const filed = (channel, ticket, agent, at) => filedWatchers.forEach((fn) => { try { fn(channel, ticket, agent || null, at); } catch (e) { console.error('A watcher of filed tickets failed: ' + e.message); } });
const changed = (channel) => changeWatchers.forEach((fn) => fn(channel));

const EDITABLE = ['title', 'body', 'priority', 'kind', 'labels', 'mark', 'holdReason', 'holdUntil', 'container', 'shapes', 'base', 'wake', 'repo', 'parent', 'noParentWhy'];
const PERSON_ONLY = ['kind', 'labels', 'mark', 'holdReason', 'holdUntil', 'container', 'shapes', 'base', 'wake', 'repo'];
const setsKind = (body, agent) => !!agent && agent.role === 'pm' && Object.keys(body).filter((k) => EDITABLE.includes(k) && body[k] !== undefined).join() === 'kind';
function pmKindOff(channel, agent, now, kind) {
  const no = (message) => [403, { ok: false, error: 'forbidden', message }];
  if (!trust.may(trust.MERGE)) return no('The person has not let the PM set a kind. They raise PM trust to Close and merge in Settings. Until then, the person sets it.');
  if (pmCheck.seat(channel) !== agent) return no('Another PM is running, and only the standing PM, or else the newest running PM, may set a kind.');
  if (now.status !== 'triage') return no('The PM sets a kind only on a ticket in Triage. ' + now.id + ' is ' + now.status + '.');
  if (now.kind) return no(now.id + ' already has kind ' + now.kind + '. Only the person changes it.');
  if (!kind || kind === JAM) return no(kind ? 'The PM does not give kind jam: it changes the priority. The person does.' : 'The PM gives a kind and does not clear one.');
  return null;
}
const clearsHold = (body, agent) => !!agent && agent.role === 'pm' && Object.keys(body).filter((k) => EDITABLE.includes(k) && body[k] !== undefined).join() === 'mark' && (body.mark === null || body.mark === '');
async function edit(channel, ticket, body, agent) {
  const asked = EDITABLE.filter((k) => body[k] !== undefined);
  if (!asked.length) return [400, { ok: false, error: 'bad_param', message: 'Give at least one of ' + EDITABLE.map((k) => '"' + k + '"').join(', ') + '.' }];
  const pmClears = clearsHold(body, agent);
  const pmKind = setsKind(body, agent);
  const theirs = agent && !pmClears && !pmKind ? asked.filter((k) => PERSON_ONLY.includes(k)) : [];
  if (theirs.length) return [403, { ok: false, error: 'forbidden', message: 'Only the person changes a ticket\'s ' + theirs.join(', ') + '. A PM or Lead edits its title, body and priority.' }];
  if (agent && asked.some((k) => ticketParent.FIELDS.includes(k))) { const no = ticketParent.mayAsk(agent, pmCheck.seat(channel) === agent); if (no) return [403, { ok: false, error: 'forbidden', message: no }]; }
  if (agent && body.priority !== undefined) { const off = orderOff(channel, agent, ticket.id); if (off) return off; }
  const want: Record<string, any> = {};
  if (body.title !== undefined) {
    want.title = clean(body.title).replace(/\s+/g, ' ');
    if (!want.title) return [400, { ok: false, error: 'bad_title', message: 'A ticket needs a title.' }];
    if (want.title.length > MAX_TITLE) return [400, { ok: false, error: 'bad_title', message: 'Keep the title to ' + MAX_TITLE + ' characters.' }];
  }
  if (body.body !== undefined) {
    want.body = clean(body.body);
    if (want.body.length > MAX_BODY) return [400, { ok: false, error: 'bad_body', message: 'Keep the body to ' + MAX_BODY + ' characters.' }];
  }
  if (body.priority !== undefined) {
    want.priority = String(body.priority);
    if (!PRIORITIES.includes(want.priority)) return [400, { ok: false, error: 'bad_priority', message: 'Priority is one of: ' + PRIORITIES.join(', ') + '.' }];
  }
  if (body.mark !== undefined) {
    want.mark = body.mark === null || body.mark === '' ? null : String(body.mark);
    if (want.mark !== null && want.mark !== 'hold') return [400, { ok: false, error: 'bad_mark', message: 'The one mark is hold, or null to clear it. To say a ticket is replaced, reject it with "replacedBy" on its move.' }];
  }
  if (body.repo !== undefined) {
    const from = typeof body.repo === 'string' ? terminal.expand(clean(body.repo)) : '';
    if (!from) return [400, { ok: false, error: 'bad_repo', message: 'Name the repo folder to work in.' }];
    try { want.repo = await tasks.mainCheckout(from); } catch (e) {
      return [400, { ok: false, error: 'bad_repo', message: e.code === 'ENOENT' ? 'There is no folder ' + from + '.' : 'A ticket needs a git repo: ' + from }];
    }
  }
  if (body.base !== undefined) {
    want.base = clean(body.base);
    if (!want.base) return [400, { ok: false, error: 'bad_base', message: 'Name the branch to start from.' }];
    const unusable = tasks.baseProblem(want.base);
    if (unusable) return [400, { ok: false, error: 'bad_base', message: unusable }];
    if (!(await tasks.hasBranch(want.repo || ticket.repo, want.base))) return [400, { ok: false, error: 'no_base', message: 'There is no local branch ' + want.base + ' with any commits in ' + (want.repo || ticket.repo) + '.' }];
  }
  return inTurn(channel, async () => {
    const all = await listAll(channel);
    const now = all.find((t) => t.id === ticket.id) || ticket;
    const state = starting.has(channel + '/' + now.id) ? 'starting' : now.status;
    const open = ORDERABLE.includes(state);
    if ((body.title !== undefined || body.body !== undefined) && !open) return [agent ? 403 : 409, { ok: false, error: 'not_ready', message: 'Only a ticket in Triage or Ready can be edited. This one is ' + state + '.' }];
    if (body.priority !== undefined && !open) return notReady(agent, 'priority', state);
    if (body.kind !== undefined && !open) return notReady(agent, 'kind', state);
    if (ticketParent.FIELDS.some((k) => body[k] !== undefined) && !open) return notReady(agent, 'parent', state);
    if (body.base !== undefined && !open) return notReady(agent, 'base', state);
    if (body.repo !== undefined && !open) return notReady(agent, 'repo', state);
    if (want.repo && now.base && body.base === undefined && !(await tasks.hasBranch(want.repo, now.base))) return [400, { ok: false, error: 'no_base', message: 'There is no local branch ' + now.base + ' with any commits in ' + want.repo + '. Set the base too.' }];
    if (pmClears && now.mark === 'hold') {
      if (pmCheck.seat(channel) !== agent) return [403, { ok: false, error: 'forbidden', message: 'Another PM is running, and only the standing PM, or else the newest running PM, may clear a hold.' }];
      const no = pmMayClear(now, Date.now());
      if (no) return [403, { ok: false, error: 'forbidden', message: no }];
      if (!oneLine(body.why, MAX_WHY)) return [400, { ok: false, error: 'bad_why', message: 'Say in "why" why the reason for the hold is gone, in one line of up to ' + MAX_WHY + ' characters.' }];
    }
    if ((body.holdReason !== undefined || body.holdUntil !== undefined) && body.mark !== 'hold' && now.mark !== 'hold') return [409, { ok: false, error: 'not_on_hold', message: 'holdReason and holdUntil go with mark "hold". This ticket is not on hold.' }];
    if (body.container !== undefined && body.container !== true && body.container !== false && body.container !== null) return [400, { ok: false, error: 'bad_container', message: 'container is true, or false to clear it.' }];
    if (body.container === true && (starting.has(channel + '/' + now.id) || tasks.ofTicket(channel, now))) return [409, { ok: false, error: 'started', message: now.id + ' is starting or has a task, so it is work and not a container.' }];
    if (body.container === true && !open) return [409, { ok: false, error: 'not_ready', message: 'Only a ticket in Triage or Ready can be marked a container. This one is ' + state + '.' }];
    if (want.mark && !open) return [409, { ok: false, error: 'not_ready', message: 'Only a ticket in Triage or Ready can be marked. This one is ' + state + '.' }];
    if (body.shapes !== undefined && !['triage', 'ready', 'started'].includes(now.status)) return [409, { ok: false, error: 'not_ready', message: 'Only a ticket in Triage, Ready or Started can change what it shapes. This one is ' + now.status + '.' }];
    if (body.kind !== undefined) { const r = kindFrom(body.kind, all, pmKind ? agent : null); if (r.error) return r.error; want.kind = r.kind; }
    if (pmKind) { const off = pmKindOff(channel, agent, now, want.kind); if (off) return off; if (!oneLine(body.why, MAX_WHY)) return [400, { ok: false, error: 'bad_why', message: 'Say in "why" why this kind, in one line of up to ' + MAX_WHY + ' characters.' }]; }
    if (body.labels !== undefined) { const r = labelsFrom(body.labels, all, null); if (r.error) return r.error; want.labels = r.labels; }
    if (body.shapes !== undefined) { const r = shapesFrom(body.shapes, all, now.id); if (r.error) return r.error; want.shapes = r.shapes; }
    if (body.wake !== undefined) {
      if (now.status !== 'parked') return [409, { ok: false, error: 'not_parked', message: 'A wake condition goes with Parked. This ticket is ' + state + '.' }];
      const w = wakeFrom(body);
      if (w.error) return [400, { ok: false, error: w.error.code, message: w.error.message }];
      if (w.wake && w.wake.kind === 'ticket' && w.wake.target === now.id) return [400, { ok: false, error: 'bad_wake', message: 'A ticket cannot wait for itself.' }];
      want.wake = w.wake;
    }
    const settingHold = body.mark === 'hold' && now.mark !== 'hold';
    if (settingHold || (now.mark === 'hold' && want.mark !== null && (body.holdReason !== undefined || body.holdUntil !== undefined))) {
      const h = holdFrom({ holdReason: body.holdReason !== undefined ? body.holdReason : now.holdReason, holdUntil: body.holdUntil }, Date.now());
      if (h.error) return [400, { ok: false, error: h.error.code, message: h.error.message }];
      want.holdReason = h.reason;
      want.holdUntil = settingHold || body.holdUntil !== undefined ? h.until : now.holdUntil;
    }
    if (body.container !== undefined) want.container = body.container === true;
    const givenParent = ticketParent.fieldsFrom(body, all, now.id);
    if (givenParent.error) return givenParent.error;
    Object.assign(want, givenParent);
    if (ticketParent.FIELDS.some((k) => body[k] !== undefined) && ticketParent.missing(ticketParent.jiraOn(process.env), want.container !== undefined ? want.container : now.container === true, want.parent !== undefined ? want.parent : now.parent, want.noParentWhy !== undefined ? want.noParentWhy : now.noParentWhy)) return [400, { ok: false, error: 'no_parent', message: 'While Jira holds the tickets, a ticket keeps a parent or a noParentWhy. Set the other before you clear this one.' }];
    const kindNow = want.kind !== undefined ? want.kind : now.kind;
    if (kindNow === JAM) {
      if (want.priority !== undefined && want.priority !== 'high') return [409, { ok: false, error: 'jam_priority', message: 'A jam ticket stays high priority: stuck work holds other PRs. Close it, or leave its priority.' }];
      if (want.priority === undefined && want.kind === JAM && now.kind !== JAM && (now.priority || 'normal') !== 'high') want.priority = 'high';
    }
    const had = (k) => (k === 'parent' || k === 'noParentWhy' ? (now[k] || null) : k === 'priority' ? (now.priority || 'normal') : k === 'container' ? now.container === true : k === 'labels' || k === 'shapes' ? (Array.isArray(now[k]) ? now[k] : []).join(',') : k === 'mark' || k === 'kind' ? (now[k] || null) : (now[k] || ''));
    const what = Object.keys(want).filter((k) => had(k) !== (Array.isArray(want[k]) ? want[k].join(',') : want[k]));
    if (!what.length) return [200, { ok: true, unchanged: true, edited: [], ticket: await view(channel, now, all) }];
    const title = want.title !== undefined ? want.title : now.title, base = want.base !== undefined ? want.base : now.base;
    const repoNow = want.repo !== undefined ? want.repo : now.repo;
    if (what.includes('title') || what.includes('base') || what.includes('repo')) {
      const twin = all.find((t) => t.id !== now.id && t.status !== 'done' && (agent || t.status !== 'rejected') && t.repo === repoNow && t.title.toLowerCase() === title.toLowerCase() && (!t.base || t.base === base));
      if (twin) return [409, { ok: false, error: 'duplicate', message: twin.id + ' already has that title' + (twin.base ? ' on ' + twin.base : ' in this repo') + (twin.status === 'rejected' ? ', and the person rejected it' : '') + (what.includes('title') ? '. Use another title, or that ticket.' : '. Use that ticket, or reject one of them.'), ticket: await view(channel, twin, all) }];
    }
    const changes: Record<string, any> = {};
    for (const k of what) changes[k] = want[k];
    if (want.mark === null && now.mark === 'hold') Object.assign(changes, { holdReason: null, holdUntil: null });
    const others = all.filter((t) => t.id !== now.id);
    if (what.includes('priority')) Object.assign(changes, { rank: want.kind === JAM ? firstRank(others, want.priority, Date.now()) : lastRank(others, want.priority, Date.now()) }, setBy(agent, 'priority'));
    else if (what.includes('kind') && want.kind === JAM && (now.priority || 'normal') === 'high') changes.rank = firstRank(others, 'high', Date.now());
    if (what.includes('body') && now.needsDetail && !ticketForm.needsDetail(want.body)) changes.needsDetail = false;
    const approvalTaken = !!agent && now.status === 'ready' && personApproved(now) && (what.includes('title') || what.includes('body'));
    if (approvalTaken) Object.assign(changes, { approvedBy: 'none', approvedVia: null });
    if (agent && (what.includes('title') || what.includes('body'))) changes.textEditedByAgent = true;
    if (pmKind && what.includes('kind')) changes.kindBy = 'PM';
    const edited = await store.update(channel, now.id, changes);
    if (pmKind && what.includes('kind')) {
      try {
        await appendNote(channel, now.id, agent, 'PM trust is Close and merge, so the PM set the kind to ' + want.kind + '. Why: ' + oneLine(body.why, MAX_WHY));
      } catch (e) {
        await store.update(channel, now.id, { kind: now.kind || null, kindBy: null });
        throw e;
      }
    }
    if (pmClears && what.includes('mark')) {
      try {
        await appendNote(channel, now.id, agent, 'The PM cleared the hold: its look again date, ' + now.holdUntil + ', has come and the reason is gone. Why: ' + oneLine(body.why, MAX_WHY));
      } catch (e) {
        await store.update(channel, now.id, { mark: 'hold', holdReason: now.holdReason, holdUntil: now.holdUntil });
        throw e;
      }
    }
    if (what.includes('title') && chat.roomOf(channel, edited.id)) chat.openTicketRoom(channel, chatOf(edited));
    if (what.includes('kind')) filed(channel, edited, null, new Date().toISOString());
    if (what.some((k) => ['title', 'body', 'priority'].includes(k))) history.add(channel, now, { stage: 'edited', by: !agent ? 'you' : agent.lead ? 'Lead' : 'PM', what: what.filter((k) => ['title', 'body', 'priority'].includes(k)) }, agent || null);
    return [200, Object.assign({ ok: true, edited: what, ticket: await view(channel, edited, all.map((t) => (t.id === now.id ? edited : t))) }, approvalTaken ? { approvalTaken } : {})];
  });
}

async function pmApprove(channel, ticket, body, agent) {
  if (!agent || agent.role !== 'pm') return [403, { ok: false, error: 'forbidden', message: 'Only the PM approves through this route. The person approves on the Board.' }];
  if (pmCheck.seat(channel) !== agent) return [403, { ok: false, error: 'forbidden', message: 'Another PM is running, and only the standing PM, or else the newest running PM, may approve.' }];
  const why = oneLine(body.why, MAX_WHY);
  if (!why) return [400, { ok: false, error: 'bad_why', message: 'Say in "why" why the ticket is needed, in one line of up to ' + MAX_WHY + ' characters.' }];
  if (body.checked !== true) return [400, { ok: false, error: 'not_checked', message: 'Send "checked": true only after you checked that the ticket is not already done on main, not a duplicate and not part of another ticket.' }];
  return inTurn(channel, async () => {
    const all = await store.list(channel);
    const now = all.find((t) => t.id === ticket.id) || ticket;
    const no = starting.has(channel + '/' + now.id) ? now.id + ' is starting.' : tasks.ofTicket(channel, now) ? now.id + ' has a task.' : pmApproveModule.refusal(now);
    if (no) return [403, { ok: false, error: 'forbidden', message: no }];
    const approved = await approveAsPm(channel, now, why, agent);
    return [200, { ok: true, ticket: await view(channel, approved, all.map((t) => (t.id === now.id ? approved : t))) }];
  });
}
async function approveAsPm(channel, now, why, agent) {
  const approved = await store.update(channel, now.id, { status: 'ready', approvedBy: 'you', approvedVia: 'PM' }, { person: true });
  try {
    await appendNote(channel, now.id, agent, 'Approved by the PM, kind ' + now.kind + '. Why it is needed: ' + why + ' Checked: not already done on ' + (now.base || 'main') + ', not a duplicate, not part of another ticket. The person can send it back to Triage.');
  } catch (e) {
    await store.update(channel, now.id, { status: 'triage', approvedBy: 'none', approvedVia: null }, { person: true });
    throw e;
  }
  history.add(channel, now, { stage: 'approved', by: 'PM' }, agent);
  return approved;
}

function githubLogins(channel) {
  const repo = store.repoOf ? store.repoOf(channel) : null, logins = repo ? [String(repo).split('/')[0]] : [];
  try {
    const hosts = fs.readFileSync(path.join(process.env.GH_CONFIG_DIR || path.join(process.env.HOME || '', '.config', 'gh'), 'hosts.yml'), 'utf8');
    const user = /^\s*user:\s*(\S+)\s*$/m.exec(hosts);
    if (user && /\[bot\]$/.test(user[1])) logins.push(user[1]);
  } catch (e) { return logins; }
  return logins;
}
async function approveByItself(channel, only = null) {
  const done = [];
  const opts = { logins: githubLogins(channel), standing: STANDING.map((s) => s.asked) };
  for (const first of autoApprove.eligible((await listAll(channel)).filter((t) => allowedByOnly(t, only)), opts)) {
    await inTurn(channel, async () => {
      const fresh = await listAll(channel);
      const now = fresh.find((t) => t.id === first.id);
      if (!now || autoApprove.refusal(now, { ...opts, all: fresh }) || starting.has(channel + '/' + now.id) || tasks.ofTicket(channel, now)) return;
      await store.update(channel, now.id, { status: 'ready', approvedBy: 'you', approvedVia: 'auto', autoApprovedAt: new Date().toISOString() }, { person: true });
      history.add(channel, now, { stage: 'approved', by: 'Autopilot' });
      done.push(now.id);
    });
  }
  return done;
}

async function leftOutByItself(channel, only = null) {
  const opts = { logins: githubLogins(channel), standing: STANDING.map((s) => s.asked) };
  return autoApprove.leftOut((await listAll(channel)).filter((t) => allowedByOnly(t, only)), opts);
}

async function renewApproval(channel, id) {
  return inTurn(channel, async () => {
    const now = (await listAll(channel)).find((t) => t.id === id);
    if (!now || !approvalOld(now) || starting.has(channel + '/' + id) || tasks.ofTicket(channel, now)) return false;
    await store.update(channel, id, { approvedBy: 'you', approvedVia: 'auto', approvedAt: new Date().toISOString() }, { person: true });
    history.add(channel, now, { stage: 'renewed', by: 'Autopilot' });
    return true;
  });
}

const proposalOf = (p) => '"' + oneLine(p.title, 80) + '"';
function tellProposer(channel, p, text) {
  if (!p.terminal && !p.sessionId) return;
  delivery.save(channel, { key: 'proposal ' + p.id, terminal: p.terminal, sessionId: p.sessionId, text: oneLine('Your proposal ' + p.id + ' ' + proposalOf(p) + ' was decided by the PM. ' + text, 1200) });
}
const deciding = new Set();
async function decideProposal(channel, p, body, agent) {
  if (!agent || agent.role !== 'pm') return [403, { ok: false, error: 'forbidden', message: 'Only the PM decides a proposal.' }];
  if (pmCheck.seat(channel) !== agent) return [403, { ok: false, error: 'forbidden', message: 'Another PM is running, and only the standing PM, or else the newest running PM, may decide a proposal.' }];
  if (p.decided) return [409, { ok: false, error: 'decided', message: p.id + ' was decided already: ' + p.decided.outcome + '.' }];
  const what = String(body.decision || '');
  if (!['file', 'note', 'drop'].includes(what)) return [400, { ok: false, error: 'bad_decision', message: 'Say "decision": file, note or drop.' }];
  const why = oneLine(body.why, MAX_WHY);
  if (!why) return [400, { ok: false, error: 'bad_why', message: 'Say in "why" why you ' + what + ' it, in one line of up to ' + MAX_WHY + ' characters.' }];
  if (what === 'file' && body.checked !== true) return [400, { ok: false, error: 'not_checked', message: 'Send "checked": true only after you checked that the proposal is not already done on main, not a duplicate and not part of another ticket.' }];
  const target = what === 'note' ? String(body.ticket || '').trim() : '';
  if (what === 'note' && !target) return [400, { ok: false, error: 'bad_ticket', message: 'Name the ticket to add the note to in "ticket".' }];
  const key = channel + '/' + p.id;
  if (deciding.has(key)) return [409, { ok: false, error: 'busy', message: p.id + ' is being decided.' }];
  deciding.add(key);
  try {
    let outcome, ticketId = null, said;
    if (what === 'drop') { outcome = 'dropped'; said = 'It was dropped. Why: ' + why; }
    else if (what === 'note') {
      const on = await store.get(channel, target);
      if (!on) return [404, { ok: false, error: 'no_ticket', message: 'No ticket ' + target + ' on this channel.' }];
      const added = await addNote(channel, on, { text: 'Proposed by ' + p.by + ' as ' + p.id + ', and added here by the PM. Why: ' + why + '\n\n' + p.title + '\n\n' + p.text }, agent);
      if (!added[1].ok) return added;
      outcome = 'noted'; ticketId = on.id; said = 'It was added as a note on ' + on.id + '. Why: ' + why;
    } else {
      const text = body.body === undefined ? p.text : String(body.body).trim();
      if (text.length > MAX_BODY) return [400, { ok: false, error: 'bad_body', message: 'Keep the body to ' + MAX_BODY + ' characters.' }];
      const form = ticketForm.formOf(text);
      if (p.source !== 'relay' && !form.ok) return [400, { ok: false, error: 'needs_form', lacking: form.lacking, message: proposalBrief({ id: p.id, cli: CLI, lacking: ticketForm.lackingWords(form) }) }];
      const made = await inTurn(channel, async () => {
        const filed = await file(channel, { title: p.title, text, priority: p.priority, repo: p.repo, base: p.base, blockedBy: p.blockedBy, shapes: p.shapes, kind: p.kind, labels: p.labels, fromPr: p.fromPr || null, direct: true, counted: true }, agent);
        if (filed[0] !== 201) return filed[0] === 200 && filed[1].duplicate ? [409, { ok: false, error: 'duplicate', ticket: filed[1].ticket.id, message: 'Ticket ' + filed[1].ticket.id + ' has this title already. Add the proposal to it as a note, or drop it.' }] : filed;
        const all = await listAll(channel), now = all.find((t) => t.id === filed[1].ticket.id) || filed[1].ticket;
        let ready = false;
        try {
          await appendNote(channel, now.id, agent, 'Proposed by ' + p.by + ' as ' + p.id + ', filed by the PM. Why: ' + why);
          ready = pmApproveModule.refusal(now) === null;
          if (ready) await approveAsPm(channel, now, why, agent);
        } catch (e) { ready = false; console.error('Ticket ' + now.id + ' was filed from ' + p.id + ' but the note or the approval failed, so it waits in Triage: ' + e.message); }
        return [201, { ok: true, ready, ticket: await view(channel, now, all) }];
      });
      if (made[0] !== 201) return made;
      outcome = made[1].ready ? 'filed-ready' : 'filed-triage'; ticketId = made[1].ticket.id;
      said = 'It was filed as ' + ticketId + ', in ' + (made[1].ready ? 'Ready' : 'Triage') + '. Why: ' + why;
    }
    const done = proposals.decide(channel, p.id, { outcome, why, ticket: ticketId });
    if (!done) return [409, { ok: false, error: 'decided', message: p.id + ' was decided already.' }];
    metricsModule.noteProposal(outcome, p.source);
    try { tellProposer(channel, p, said); } catch (e) { console.error('The proposer of ' + p.id + ' was not told: ' + e.message); }
    return [200, { ok: true, proposal: proposals.view(done), message: p.id + ': ' + outcome + (ticketId ? ' ' + ticketId : '') + '.' }];
  } finally { deciding.delete(key); }
}

async function sweepProposals(channel, now = Date.now()) {
  for (const p of proposals.waiting(channel)) {
    const step = waitLadder.stepOf('proposal', { since: p.at, now, askedAt: p.askedAt, defaultAt: p.defaultAt }, { proposalMs: proposalWait.limit() });
    if (step.step === 'ask-session') {
      proposals.mark(channel, p.id, { askedAt: now });
      chatModule.announce(channel, '@PM ' + p.id + ' waited past its limit. Decide it now: if you do not, the relay files it in Triage for the person.');
    } else if (step.step === 'relay-default') {
      const key = channel + '/' + p.id;
      if (deciding.has(key)) continue;
      deciding.add(key);
      try {
        const made = await inTurn(channel, () => file(channel, { title: p.title, text: p.text, priority: p.priority, repo: p.repo, base: p.base, blockedBy: p.blockedBy, shapes: p.shapes, kind: p.kind, labels: p.labels, fromPr: p.fromPr || null, direct: true, counted: true }, RELAYER));
        if (made[0] !== 201) { proposals.mark(channel, p.id, { defaultAt: now }); continue; }
        const why = 'The PM did not decide it in time, so the relay filed it in Triage.';
        const done = proposals.decide(channel, p.id, { outcome: 'filed-triage', why, ticket: made[1].ticket.id });
        if (done) metricsModule.noteProposal('filed-triage', p.source);
        if (done) try { tellProposer(channel, p, 'It was filed as ' + made[1].ticket.id + ', in Triage. Why: ' + why); } catch (e) { console.error('The proposer of ' + p.id + ' was not told: ' + e.message); }
      } catch (e) { console.error('Could not file ' + p.id + ' in Triage: ' + e.message); } finally { deciding.delete(key); }
    }
  }
}

async function handleProposals(req, res, channel, route, ctx) {
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (req.method === 'GET' && !route[1]) {
    if (ctx.agent && ctx.agent.role !== 'pm') { ctx.problem(res, 403, 'forbidden', 'Only the PM and the person read the proposals.'); return true; }
    ctx.send(res, 200, { ok: true, proposals: proposals.waiting(channel).map(proposals.view) });
    return true;
  }
  if (req.method !== 'POST' || !route[1]) { ctx.problem(res, 404, 'not_found', 'Unknown proposal route.'); return true; }
  const p = proposals.get(channel, route[1]);
  if (!p) { ctx.problem(res, 404, 'no_proposal', 'No such proposal on this channel.'); return true; }
  const body = (await ctx.readJson(req)) || {};
  let out;
  try { out = await decideProposal(channel, p, body, ctx.agent); } catch (e) {
    ctx.log('Proposal ' + p.id + ': ' + (e && e.message));
    ctx.problem(res, 502, 'store', 'The ticket store did not answer: ' + (e && e.message));
    return true;
  }
  if (out[1].ok) { ctx.log('The PM decided ' + out[1].message); changed(channel); }
  ctx.send(res, out[0], out[1]);
  return true;
}

async function handle(req, res, channel, rest, ctx) {
  if (rest === '/ticket-mirror/cutover') {
    const deny = localOnly(req, ctx.port);
    if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
    if (req.method !== 'POST') { ctx.problem(res, 404, 'not_found', 'Unknown ticket route.'); return true; }
    if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person cuts over the ticket mirror.'); return true; }
    if (!mirror) { ctx.problem(res, 404, 'no_mirror', 'The ticket mirror is off. Set RELAY_TICKET_MIRROR.'); return true; }
    const sent = (await ctx.readJson(req)) || {};
    if (typeof sent.swapped !== 'boolean') { ctx.problem(res, 400, 'bad_body', 'Send {"swapped": true} to cut over, or {"swapped": false} to go back.'); return true; }
    try {
      const out = await cutover.cutover(sent.swapped, mirror, mirrorCompare);
      if (out.ok) ctx.send(res, 200, out); else ctx.problem(res, 409, out.error, out.message);
    } catch (e) { ctx.problem(res, 502, 'compare_failed', 'The compare could not read a store: ' + oneLine(e.message)); }
    return true;
  }
  if (rest === '/ticket-mirror/compare') {
    const deny = localOnly(req, ctx.port);
    if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
    if (req.method !== 'POST') { ctx.problem(res, 404, 'not_found', 'Unknown ticket route.'); return true; }
    if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person compares the ticket mirror.'); return true; }
    if (!mirrorCompare) { ctx.problem(res, 404, 'no_mirror', 'The ticket mirror is off. Set RELAY_TICKET_MIRROR.'); return true; }
    try { ctx.send(res, 200, { ok: true, ...(await mirrorCompare.run()) }); } catch (e) { ctx.problem(res, 502, 'compare_failed', 'The compare could not read a store: ' + oneLine(e.message)); }
    return true;
  }
  const proposalRoute = rest.match(/^\/proposals(?:\/([\w-]{1,64}))?$/);
  if (proposalRoute) return handleProposals(req, res, channel, proposalRoute, ctx);
  const route = rest.match(/^\/tickets(?:\/(ask|approve-ready)|\/([\w-]{1,64})\/(move|start|order|edit|propose|proposal|note|ask|advice|pm-approve|send-change)|\/([\w-]{1,64}))?$/);
  if (!route) { if (!/^\/tickets(\/|$)/.test(rest)) return false; ctx.problem(res, 404, 'not_found', 'Unknown ticket route.'); return true; }
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (!terminal.ENABLED) { ctx.problem(res, 404, 'terminal_off', 'Tickets need the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  const [, ask, actOn, verb, id] = route;
  const body = req.method === 'POST' ? await ctx.readJson(req) : null;
  let out, closing = null;
  try {
    if (ask === 'approve-ready' && req.method === 'POST') {
      if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person approves tickets.'); return true; }
      out = await approveReady(channel, body || {});
      if (out[1].ok && out[1].approved.length) ctx.log('Approved all Ready: ' + out[1].approved.join(', '));
    } else if (ask === 'ask' && req.method === 'POST') out = await askPm(channel, body, ctx);
    else if (!ask && !actOn && !id && req.method === 'GET') out = [200, await board(channel)]; else if (!ask && !actOn && !id && req.method === 'POST') out = await create(channel, body, ctx.agent);
    else if (actOn || id) {
      const ticket = await store.get(channel, actOn || id);
      if (!ticket) { ctx.problem(res, 404, 'no_ticket', 'No such ticket on this channel.'); return true; }
      if (id && req.method === 'GET') { const all = await listAll(channel); out = [200, { ok: true, ticket: await view(channel, all.find((t) => t.id === id), all) }]; }
      else if (req.method === 'POST' && verb === 'move') {
        const to = String((body && body.to) || ''), refused = ctx.agent && autopilotModule.leadRefusal(channel, to, to === 'done' && floorModule.merged(channel, clean(body.pr)));
        out = refused || await move(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok) ctx.log('The Lead moved ' + ticket.id + ' to ' + out[1].ticket.status + (out[1].ticket.status === 'done' && out[1].ticket.pr ? ' with ' + out[1].ticket.pr : ''));
      }
      else if (req.method === 'POST' && verb === 'start') {
        out = await start(channel, ticket, body || {}, ctx);
        if (ctx.agent && out[1].ok) {
          terminal.useStart(channel, ctx.agent, ticket);
          ctx.log('The Lead started ' + ticket.id + ' (task ' + out[1].task.id + '). ' + (ctx.agent.startsLeft ? ctx.agent.startsLeft + ' starts left.' : 'That was its last start, so it can no longer start tickets.'));
        }
      }
      else if (req.method === 'POST' && verb === 'edit') {
        out = await edit(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok && !out[1].unchanged) ctx.log('The ' + (ctx.agent.lead ? 'Lead' : 'PM') + ' edited ' + ticket.id + ': ' + out[1].edited.join(', ') + (out[1].approvalTaken ? '. It needs your approval again.' : ''));
      }
      else if (req.method === 'POST' && verb === 'note') {
        out = await addNote(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok) ctx.log(noteBy(ctx.agent) + ' added a note to ' + ticket.id);
      }
      else if (req.method === 'POST' && verb === 'ask') {
        out = await askEarlier(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok) ctx.log(noteBy(ctx.agent) + ' asked the earlier session on ' + ticket.id + ' and noted its answer');
      }
      else if (req.method === 'POST' && verb === 'send-change') {
        if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person sends the Dev a change.'); return true; }
        out = await sendChange(channel, ticket);
      }
      else if (req.method === 'POST' && verb === 'propose') {
        out = await propose(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok) ctx.log(out[1].message);
        if (ctx.agent && endAfter.delete(ctx.agent) && out[1].ok) closing = ctx.agent;
        if (ctx.agent && ctx.agent.lead && out[1].ok && await leadMergesTwin(channel, ticket, body || {})) out = await carryOut(channel, ticket);
      }
      else if (req.method === 'POST' && verb === 'advice') {
        out = await advise(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok) ctx.log('The PM advised ' + ticket.id + ': ' + out[1].answer + '. ' + out[1].message);
      }
      else if (req.method === 'POST' && verb === 'pm-approve') {
        out = await pmApprove(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok) ctx.log('The PM approved ' + ticket.id + ' (kind ' + ticket.kind + ').');
      }
      else if (req.method === 'POST' && verb === 'proposal') {
        if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person approves or declines a proposal.'); return true; }
        out = await decide(channel, ticket, body || {});
      }
      else if (req.method === 'POST' && verb === 'order') {
        const refused = ctx.agent && sessionMayOrder(channel, ctx.agent, ticket.id);
        if (refused) { ctx.problem(res, 403, 'forbidden', refused); return true; }
        out = await setPlace(channel, ticket, body || {}, ctx.agent);
        if (ctx.agent && out[1].ok) ctx.log('The ' + (ctx.agent.lead ? 'Lead' : 'PM') + ' set the place of ' + ticket.id);
      }
    }
  } catch (e) {
    ctx.log('Ticket store (' + store.name + '): ' + (e && e.message));
    if (e && e.refused) ctx.problem(res, 409, 'store_refused', e.message); else ctx.problem(res, 502, 'store', 'The ticket store did not answer: ' + (e && e.message));
    return true;
  }
  if (!out) { ctx.problem(res, 404, 'not_found', 'Unknown ticket route.'); return true; }
  if (req.method === 'POST' && out[1].ok) changed(channel);
  ctx.send(res, out[0], out[1]);
  if (closing) terminal.stop(closing);
  return true;
}

const SEND_KEY = (task) => 'issue change ' + task.id;
const changeText = (t) => oneLine('The ticket changed on GitHub since you started. Build from this text now, in place of the text you started from. Title: ' + t.title + '. ' + notes.withNotes(t.body, t.notes) + '\n\n' + notes.COMMENTS, MAX_BODY + notes.MAX_IN_BRIEF + 600);
function sendChange(channel, ticket) {
  return inTurn(channel, async () => {
    const live = typeof store.get === 'function' ? await store.get(channel, ticket.id, { fresh: true }) : null;
    const now = live || ticket;
    const task = tasks.ofTicket(channel, now);
    if (now.status !== 'started' || !task || task.state === 'done' || !task.owner || !task.owner.sessionId) return [409, { ok: false, error: 'no_dev', message: 'Only a started ticket with a Dev can be sent a change.' }];
    if (!builtFromOf(now) || !now.changedSinceStart) return [409, { ok: false, error: 'unchanged', message: 'The issue has not changed since the Dev was briefed.' }];
    await store.update(channel, now.id, { builtFrom: { title: now.title, body: now.body } });
    delivery.save(channel, { key: SEND_KEY(task), terminal: task.owner.terminal, sessionId: task.owner.sessionId, text: changeText(now) });
    const fresh = await listAll(channel);
    return [200, { ok: true, ticket: await view(channel, fresh.find((t) => t.id === now.id) || now, fresh) }];
  });
}

const startingNow = (channel) => leadStarting.has(channel) || [...starting].some((k) => k.startsWith(channel + '/'));
const startBy = (channel, ticket, by, ctx) => startTicket(channel, ticket, {}, ctx, null, by);
const startSwarm = (channel, ticket, n, of, by, ctx) => tasks.create(channel, { ...taskBody(channel, ticket, by), swarm: { n, of } }, ctx);

const fileAsRelay = (channel, { title, text, priority, kind, repo, base, triage }: { title: string; text: string; priority: string; kind: string; repo: any; base: any; triage?: boolean }) => {
  const cut = ticketForm.cutTitle(clean(title), MAX_TITLE);
  return inTurn(channel, () => file(channel, { title: cut.title, text: ticketForm.withLead(cut.lead, clean(text), MAX_BODY), priority, kind, repo, base }, triage ? RELAYER : null));
};

async function noteAsRelay(channel, id, text) {
  const ticket = (await listAll(channel)).find((t) => t.id === id);
  return ticket ? addNote(channel, ticket, { text }, RELAYER) : null;
}
async function raiseByRelay(channel, id) {
  return inTurn(channel, async () => {
    const all = await listAll(channel);
    const now = all.find((t) => t.id === id);
    if (!now || !OPEN_STATUS.includes(now.status) || (now.priority || 'normal') === 'high') return false;
    if (now.orderedBy === 'you' && now.orderedWhat === 'priority') return false;
    await store.update(channel, now.id, { priority: 'high', rank: lastRank(all.filter((t) => t.id !== now.id), 'high', Date.now()) });
    history.add(channel, now, { stage: 'edited', by: 'relay', what: ['priority'] });
    return true;
  });
}
const storeName = store.name;
async function startByAssignee(channel) {
  const room = String(process.env.RELAY_JIRA_ROOM_USER || '').trim();
  if (!room || typeof store.changes !== 'function') return [];
  const me = await store.account(channel);
  const changes = await store.changes(channel, undefined, room);
  return inTurn(channel, () => jiraAssign.run({ store, project: channel, changes, room, me, busy: (t) => starting.has(channel + '/' + t.id) || !!tasks.ofTicket(channel, t), approved: (t) => history.add(channel, t, { stage: 'approved', by: 'Assignee' }) }));
}
export { setBase, taskBody, startByAssignee, mirror, mirrorCompare, cutover, sweepProposals, approveByItself, leftOutByItself, renewApproval, holdByRelay, parkAsRelay, storeFile, storeName, noteAsRelay, raiseByRelay, fileAsRelay, prOfAgent, closeForFailure, seatPm, handle, fileAsManager, closeAlert, noteAsManager, listAll, writeErrors, changedOnGitHub, triagedOf, holdLookOf, partsHeldOf, wakeItemsOf, readyCountOf, readySampleOf, unreadNotes, board, onChange, onFiled, startBy, startSwarm, startingNow, holdStarts, heldWhy, CLI, KINDS, MAX_LABELS };
hooks.taskEvents.on('pr', (channel, task) => { kindLabel.onPr(channel, task, ticketsModule); });
