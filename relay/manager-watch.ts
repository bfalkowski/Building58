// The manager's watch: every managerWatchSeconds (60) the relay reads what it already keeps, looks for the seven signs
// that work is stuck (the rows of relay/manager-rules.ts), and the manager says what it finds. See
//
// What it reads: each task (relay/tasks.ts), its Dev's session and the reviewers' sessions (relay/terminal.ts,
// relay/liveness.ts), each open task PR's checks from the shared lookup (relay/gh.ts), Autopilot's finished runs
// (relay/autopilot.ts) and the tickets in Ready (relay/tickets.ts). It changes no status, session or PR. Its only
// writes are its own file, RELAY_MANAGER_WATCH_FILE, and these:
//   - One item on Needs you for each problem (needsItems), with its key and the tasks, tickets and PRs it is about.
//     It is no ticket and not on the Board. It leaves when the sign is gone: the task is done, the slot has a Dev
//     again, the PR's CI is green, or the ticket is out of Ready.
//   - Once for each hand-over reason with no mechanic row (relay/mechanic-plan.ts), a jam ticket, when a task has waited on
//     the person past managerWaitingMinutes (the waiting-long sign).
//   - The behind sign: the relay runs code behind main for longer than managerBehindMinutes (30), from relay/relay-behind.ts lineOf.
//   - Once, the close as not needed of each alert ticket an older watch filed and left open in Triage or Ready.
//   - Only while Let the manager lower the trust level is on and a stall that work cannot get past lasts, one
//     step down the trust level (relay/trust-brake.ts).
//
// The manager-sign row of relay/wait-ladder.ts (ticket 2007) times each open sign: with no note of the manager that names its key within the limit (managerMs, 60 minutes), one note of kind sign-unanswered wakes the manager once more, and after the fresh session's time the sign's Needs you item says the manager has not explained it. It is kept as askedAt and lateAt in the sign's record.
// The manager's wake turn (relay/manager-wake.ts): after each look the watch asks it to type one turn to the manager when
// a note, a stall that opened or cleared, or the trust level changed since the last turn. What it last told is kept in
// manager-wake.json, so a relay restart does not lose it.
//
// Each problem is one note, kept with a sequence number. The room page reads them (GET /manager), puts each new one
// in Activity, and walks the manager to the desk it is about. A problem that lasts is one note and one item: the
// next look sees the same key and does nothing. When the sign is gone, the key is forgotten, so a problem that comes
// back is new. Answers only the room page on this computer, with the person's key.
import * as state from './state.ts';
import { stepOf } from './wait-ladder.ts';
import { classify, isBad } from './ci-conclusion.ts';
import { oneLine } from './clean.ts';
import { claim } from './lockfile.ts';
import * as plan from './manager-rules.ts';
import * as jams from './jams.ts';
import * as brakePlan from './trust-brake-plan.ts';
import * as noteRefs from './manager-note-refs.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as pause from './pause.ts';
import * as tasks from './tasks.ts';
import * as autopilot from './autopilot.ts';
import * as tickets from './tickets.ts';
import * as pipeline from './pipeline.ts';
import * as config from './config.ts';
import * as gh from './gh.ts';
import * as chat from './chat.ts';
import { livenessOf } from './liveness.ts';
import * as brake from './trust-brake.ts';
import * as jamReview from './manager-jams.ts';
import * as wake from './manager-wake.ts';
import * as delivery from './delivery.ts';
import * as retro from './manager-retro.ts';
import * as relayBehind from './relay-behind.ts';
import * as cooModule from './coo.ts';

const FILE = state.file('manager-watch.json', 'RELAY_MANAGER_WATCH_FILE');
const NOTES_KEPT = 30;
const MAX_FAILED_HEADS = 20;
const EXPLAIN_MS = 24 * 3600 * 1000;
const MAX_EXPLAINS = 5;
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
import { BUILDING } from './building-states.ts';
import { localOnly } from './local-only.ts';
const OLD_ALERT = ['triage', 'ready'];
const ON = () => config.get('managerWatchSeconds') > 0;

const ownsFile = claim(FILE);
let store: Record<string, any> = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOfRecords);
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save the manager\'s watch to ' + FILE + ': ' + e.message); }
}
const chOf = (channel) => {
  const c = store[channel] || (store[channel] = {});
  return Object.assign(c, { open: c.open || {}, notes: c.notes || [], seq: c.seq || 0, checks: c.checks || {}, lowered: c.lowered || [], jams: c.jams || {}, explains: c.explains || [] });
};
let ctx = null;
const log = (text) => { if (ctx) ctx.log('Manager: ' + text); };
const ms = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);

const limits = () => ({
  buildingMs: config.get('managerBuildingMinutes') * 60000, checkFails: config.get('managerCheckFails'), briefMs: config.get('managerBriefMinutes') * 60000,
  slotMs: config.get('managerSlotMinutes') * 60000, handoffs: config.get('managerHandoffs'), waitingMs: config.get('managerWaitingMinutes') * 60000, behindMs: config.get('managerBehindMinutes') * 60000
});
const checkName = (c) => oneLine(c.name || c.context || '', 60);

async function failedChecks(channel, task) {
  const c = chOf(channel).checks;
  if (!PR_URL.test(task.pr || '') || gh.paused()) return { failing: [], green: false };
  let view;
  try { view = await gh.pr(task.pr, task.repo); } catch (e) { return { failing: [], green: false }; }
  const head = String((view && view.headRefOid) || '');
  const mine = c[task.pr] || (c[task.pr] = {});
  const present = new Set(((view && view.statusCheckRollup) || []).map(checkName));
  if (present.size) for (const name of Object.keys(mine)) if (head && !present.has(name)) delete mine[name];
  for (const check of (view && view.statusCheckRollup) || []) {
    const name = checkName(check), result = classify(check);
    if (!name || !head) continue;
    if (isBad(check)) {
      const heads = mine[name] || (mine[name] = []);
      if (!heads.includes(head)) heads.push(head);
      if (heads.length > MAX_FAILED_HEADS) heads.splice(0, heads.length - MAX_FAILED_HEADS);
    } else if (result === 'pass') delete mine[name];
  }
  const rollup = (view && view.statusCheckRollup) || [];
  return { failing: Object.entries<any>(mine).map(([name, heads]) => ({ name, heads: heads.length })), green: plan.green(rollup, Object.keys(mine).length, head) };
}

function waitingOf(channel, t) {
  const w = autopilot.waitReasonOf(channel, t), v = t.pr ? autopilot.verdictOf(channel, t.pr) : null;
  return { reason: w ? w.reason : null, since: (w && w.at) || ms(t.updatedAt) || ms(t.createdAt), verdict: v && v.posted ? v.kind : null };
}
async function boardOf(channel, now) {
  const c = chOf(channel), all = tasks.list(channel).filter((t) => t.state !== 'done');
  const terminals = terminal.all(channel);
  const out = { now, limits: limits(), tasks: [], seats: [], runs: [], behind: relayBehind.lineOf() };
  for (const t of all) {
    const seen = t.state !== 'done' && t.pr ? await failedChecks(channel, t) : { failing: [], green: false };
    const dev = terminal.find(channel, t.owner && t.owner.terminal), lv = dev ? livenessOf(dev, now) : null;
    const p = t.pr ? pipeline.of(t.pr) : null;
    out.tasks.push({
      id: t.id, ticket: t.ticket || null, title: t.title || null, repo: t.repo || null, pr: t.pr || null, state: t.state, slot: BUILDING.includes(t.state) && !t.movedBackByRelay,
      terminal: dev && !dev.exited ? dev.id : null, dev: !lv ? null : lv.state === 'gone' ? 'gone' : lv.state === 'waiting' ? 'waiting' : 'live',
      movedAt: Math.max(ms(t.createdAt), ms(t.updatedAt), dev ? dev.lastActAt || 0 : 0, p ? p.since || 0 : 0), since: ms(t.updatedAt) || ms(t.createdAt),
      checks: seen.failing, ciGreen: seen.green, waiting: t.state === 'waiting_on_you' ? waitingOf(channel, t) : null
    });
  }
  for (const pr of Object.keys(c.checks)) if (!all.some((t) => t.pr === pr)) delete c.checks[pr];
  for (const t of terminals) {
    if (t.stopped || !t.startedAt) continue;
    const task = t.reviewOf ? all.find((x) => x.pr === t.reviewOf) : all.find((x) => x.id === t.task || (x.owner && x.owner.terminal === t.id));
    if (t.reviewOf) out.seats.push({ terminal: t.id, role: 'reviewer', task: task ? task.id : null, ticket: task ? task.ticket || null : null, repo: task ? task.repo || null : null, who: chat.nameOf(t), startedAt: ms(t.startedAt), briefed: !!(t.talked || t.spoke) });
    else if (task && task.owner && task.owner.terminal === t.id) out.seats.push({ terminal: t.id, role: 'Dev', task: task.id, ticket: task.ticket || null, repo: task.repo || null, who: chat.nameOf(t), startedAt: ms(t.startedAt), briefed: task.briefed !== false });
  }
  if (autopilot.isOn(channel)) {
    const repoOf = (id) => (tasks.list(channel).find((x) => x.id === id) || {}).repo || null;
    out.runs = autopilot.endedRuns(channel).map((r) => ({ task: r.task, ticket: r.ticket, repo: repoOf(r.task), outcome: r.outcome }));
  }
  return out;
}

const CLOSED = new Set(['done', 'rejected']);
function prClosed(channel, ref) {
  const task = /^\d+$/.test(ref) ? tasks.list(channel).find((t) => t.pr && t.pr.endsWith('/pull/' + ref)) : null;
  const url = task ? task.pr : ref;
  if (!PR_URL.test(url)) return false;
  const p = pipeline.of(url);
  return chat.prMerged(channel, url) || chat.prClosed(channel, url) || !!(p && p.open === false) || !!(task && tasks.prMerged(channel, task));
}
async function sweep(channel, now) {
  const c = chOf(channel);
  const named = c.explains.some((x) => x.tickets && x.tickets.length);
  let status = null;
  if (named) { try { status = new Map<any, any>((await tickets.listAll(channel)).map((t) => [String(t.id), t.status])); } catch (e) { status = null; } }
  const closed = { ticketClosed: (id) => !!status && CLOSED.has(status.get(String(id))), prClosed: (ref) => prClosed(channel, ref) };
  c.explains = c.explains.filter((x) => now - x.at < EXPLAIN_MS && (!x.tied || c.open[x.key]) && !noteRefs.settled({ tickets: x.tickets || [], prs: x.prs || [] }, closed));
}

function chaseSigns(c, now) {
  for (const [key, rec] of Object.entries<any>(c.open)) {
    const step = stepOf('manager-sign', { since: rec.at, now, askedAt: rec.askedAt, pushedAt: rec.lateAt, answered: c.explains.some((x) => x.key === key) });
    if (step.step === 'ask-session') {
      rec.askedAt = now;
      c.notes.push({ seq: ++c.seq, at: new Date(now).toISOString(), key, kind: 'sign-unanswered', ticket: rec.ticket, reason: oneLine('Nobody has explained "' + rec.reason + '" for ' + Math.round((now - rec.at) / 60000) + ' minutes. Say on Needs you what the person must know.', 300), say: 'unanswered' });
      c.notes = c.notes.slice(-NOTES_KEPT);
    } else if (step.step === 'person' && step.push) rec.lateAt = now;
  }
}
const looked = new Map<any, any>();
let looking = false;
async function look(channel, now) {
  const c = chOf(channel);
  let every = [];
  try { every = await tickets.listAll(channel); } catch (e) { log('Could not read the tickets: ' + e.message); }
  const board = await boardOf(channel, now);
  const found = plan.findings(board);
  for (const old of every.filter((t) => (t.labels || []).includes('manager') && t.alert && t.alert.key && OLD_ALERT.includes(t.status))) {
    try {
      if (await tickets.closeAlert(channel, old.id, 'Manager alerts now live on Needs you, not on the Board.')) log('Closed the old alert ticket ' + old.id + '.');
    } catch (e) { log('Could not close ' + old.id + ': ' + e.message); }
  }
  const keys = new Set(found.map((f) => f.key));
  for (const key of Object.keys(c.open)) if (!keys.has(key)) delete c.open[key];
  for (const f of found) {
    let rec = c.open[f.key];
    const isNew = !rec;
    if (isNew) rec = c.open[f.key] = { at: now, kind: f.kind, say: f.say, reason: f.reason, ticket: f.ticket, tasks: f.about.tasks, tickets: f.about.tickets, prs: f.about.prs };
    if (isNew) {
      c.notes.push({ seq: ++c.seq, at: new Date(now).toISOString(), key: f.key, kind: f.kind, ticket: f.ticket, task: f.task, terminal: f.terminal, reason: f.reason, say: f.say });
      c.notes = c.notes.slice(-NOTES_KEPT);
      log(f.reason);
      jams.record(channel, { kind: f.jam, ticket: f.ticket || undefined, fix: oneLine('The manager saw it: ' + f.say, 200), by: 'room' });
    }
    if (!rec.braked && brake.STALLS.has(f.kind)) {
      rec.braked = true;
      const out = config.get('managerLowersTrust') ? brake.lower(channel, f, c.lowered, now) : null;
      if (out && out.limit) log('Not lowering the trust level for ' + f.key + ': it was lowered ' + brake.PER_DAY + ' times in the last day already. The rest is yours.');
      else if (out) {
        c.notes.push({ seq: ++c.seq, at: new Date(now).toISOString(), key: f.key, kind: 'brake', ticket: f.ticket, task: f.task, terminal: f.terminal, reason: out.entry.said, say: out.entry.say });
        c.notes = c.notes.slice(-NOTES_KEPT);
        log(out.entry.said);
      }
    }
  }
  chaseSigns(c, now);
  for (const f of found.filter((x) => x.kind === 'waiting-long' && !c.open[x.key].jammed)) {
    await fileJam(channel, c, f, board);
  }
  await sweep(channel, now);
  looked.set(channel, { at: now, count: ((looked.get(channel) || {}).count || 0) + 1 });
  save();
  wakeManager(channel, now);
  try { await jamReview.review(channel, now, log); } catch (e) { log('The jam review failed: ' + e.message); }
  try { if (await retro.tick(channel, now, stallsOf(channel, now))) log('Started the weekly retro.'); } catch (e) { log('The weekly retro failed: ' + e.message); }
}
const MECHANIC_REASONS = ['news-untold'];
async function fileJam(channel, c, f, board, file = tickets.fileAsManager) {
  const t = board.tasks.find((x) => x.id === f.task), reason = (t && t.waiting && t.waiting.reason) || 'merge-verdict';
  const rec = c.open[f.key];
  if (MECHANIC_REASONS.includes(reason) || c.jams[reason]) { rec.jammed = true; return false; }
  try {
    await file(channel, { title: 'Jam: a task waits on the person with reason ' + reason + ' and no mechanic row', repo: f.repo,
      body: f.reason + '\n\nThe relay\'s mechanic has no row for the hand-over reason "' + reason + '", so the task waits for the person. Add a row that moves it on its own, or say why only the person may.' });
  } catch (e) { log('Could not file the jam ticket for ' + reason + ': ' + e.message); return false; }
  c.jams[reason] = true;
  rec.jammed = true;
  log('Filed a jam ticket for the hand-over reason ' + reason + '.');
  return true;
}
function wakeManager(channel, now) {
  const manager = terminal.all(channel).find((t) => t.role === 'manager' && !t.exited && !t.stopped);
  if (!manager) return;
  const c = chOf(channel);
  const facts = { notes: c.notes.map((n) => ({ seq: n.seq, reason: oneLine(n.reason, 300) })), open: Object.keys(c.open), level: brake.levelNow(channel) };
  wake.consider({ channel, facts, now, wakeMs: config.get('managerWakeMinutes') * 60000, send: (text, done) => delivery.save(channel, { key: 'manager-wake', terminal: manager.id, sessionId: manager.sessionId, text: oneLine(text, 2000), expiresAt: now + 3600000, on: (what, why) => { const problem = what === 'delivered' ? null : why || 'it was not delivered'; if (problem) log('The manager was not woken: ' + problem); done(problem); } }) });
}
function stallsOf(channel, now) {
  return chOf(channel).notes.filter((n) => now - Date.parse(n.at) < retro.WEEK).reduce((m, n) => Object.assign(m, { [n.kind]: (m[n.kind] || 0) + 1 }), {});
}
async function tick() {
  if (looking || !ctx || !ON() || pause.isPaused()) return;
  looking = true;
  try {
    for (const channel of tasks.channels()) await look(channel, Date.now());
  } catch (e) { log(e.message); } finally { looking = false; }
}

function viewOf(channel) {
  const c = chOf(channel);
  const l = looked.get(channel);
  return { ok: true, on: ON(), every: config.get('managerWatchSeconds'), looks: l ? l.count : 0, lastLook: l ? new Date(l.at).toISOString() : null, limits: { buildingMinutes: config.get('managerBuildingMinutes'), checkFails: config.get('managerCheckFails'), briefMinutes: config.get('managerBriefMinutes'), slotMinutes: config.get('managerSlotMinutes'), handoffs: config.get('managerHandoffs'), waitingMinutes: config.get('managerWaitingMinutes'), behindMinutes: config.get('managerBehindMinutes') },
    checks: Object.entries<any>(c.checks).flatMap(([pr, mine]) => Object.entries<any>(mine).map(([name, heads]) => ({ pr, name, commits: heads.length }))),
    retro: retro.viewOf(channel), level: brake.levelNow(channel), levelName: levelWords(channel).name, lowersTrust: !!config.get('managerLowersTrust'), lowered: c.lowered.map((x) => Object.assign({}, x)), open: Object.entries<any>(c.open).map(([key, r]) => ({ key, since: new Date(r.at).toISOString(), ticket: r.ticket || null, tasks: r.tasks || [], tickets: r.tickets || [], prs: r.prs || [] })), notes: c.notes.map((n) => Object.assign({}, n)) };
}

function levelWords(channel) {
  const level = brake.levelNow(channel);
  return { level, name: level === null ? null : brakePlan.NAMES[level] };
}
function seatView(channel, now) {
  const c = chOf(channel), { level, name } = levelWords(channel), last = c.lowered[c.lowered.length - 1] || null, coo = cooModule;
  return {
    level, levelName: name, lowersTrust: !!config.get('managerLowersTrust'),
    lastLowered: last ? { at: last.at, from: last.from, to: last.to } : null,
    watching: jamReview.watching(channel, now),
    coo: { running: !!coo.running(channel), last: (coo.lastReport(channel) || {}).at || null }
  };
}
function needsItems(channel) {
  const c = chOf(channel);
  const alerts = Object.entries<any>(c.open).map(([key, r]) => ({ id: 'alert-' + key, at: r.at, text: r.lateAt ? oneLine(r.reason + ' The manager has not explained it in time.', 600) : r.reason, key, ticket: (r.tickets || [])[0] || null, tasks: r.tasks || [], tickets: r.tickets || [], prs: r.prs || [] }));
  return alerts.concat(c.explains.map((x) => ({ id: x.key ? 'key-' + x.key : x.id || null, at: x.at, text: x.text, key: x.key || null, ticket: (x.tickets || [])[0] || null, tasks: [], tickets: x.tickets || [], prs: x.prs || [] })));
}

function explain(channel, body) {
  const text = oneLine(body && body.text, 600);
  if (!text) return [400, { ok: false, error: 'bad_note', message: 'A note needs words: what you saw, and what the person can do.' }];
  const c = chOf(channel), key = body && typeof body.key === 'string' ? oneLine(body.key, 80) : '';
  const asked = body && Array.isArray(body.ids) ? body.ids.map((x) => oneLine(x, 120)).filter(Boolean) : [];
  if (!key && !asked.length) return [400, { ok: false, error: 'bad_note', message: 'A note needs a key (the stall it explains) or ids (the tickets and PRs it is about), so it can leave when they are closed.' }];
  const refs = noteRefs.refsOf(text, asked);
  if (!key && !(refs.tickets.length + refs.prs.length)) return [400, { ok: false, error: 'bad_note', message: 'None of the ids names a ticket or a PR. A ticket id has a digit, and a PR is its url, PR 12 or #12.' }];
  c.explains = c.explains.filter((x) => !key || x.key !== key);
  c.xseq = (c.xseq || 0) + 1;
  c.explains.push({ id: 'note-' + c.xseq, at: Date.now(), text, key: key || null, tied: !!(key && c.open[key]), tickets: refs.tickets, prs: refs.prs });
  c.explains = c.explains.slice(-MAX_EXPLAINS);
  save();
  log('Put a note on Needs you: ' + text);
  return [200, { ok: true, tickets: refs.tickets, prs: refs.prs, message: 'The note is on Needs you. It leaves after a day, when the stall it names is gone, or when every ticket and PR it names is closed.' }];
}
function lowerNow(channel, body) {
  if (!config.get('managerLowersTrust')) return [403, { ok: false, error: 'forbidden', message: 'The person has not let the manager lower the trust level. They turn it on with Let the manager lower the trust level in Settings.' }];
  const c = chOf(channel), now = Date.now(), why = oneLine(body && body.why, 300);
  if (!why) return [400, { ok: false, error: 'bad_param', message: 'Say why: what work cannot get past.' }];
  const out = brake.lower(channel, { kind: 'judged', key: 'judged:' + now, ticket: null, task: null, terminal: null, reason: why, say: oneLine(why, 100) }, c.lowered, now);
  if (!out) return [409, { ok: false, error: 'no_step', message: 'The room is at level 0, or its switches match no level, so there is no step to lower.' }];
  if (out.limit) return [429, { ok: false, error: 'limit', message: 'The trust level was lowered ' + brake.PER_DAY + ' times in the last day already. The rest is the person\'s.' }];
  c.notes.push({ seq: ++c.seq, at: new Date(now).toISOString(), key: 'judged:' + now, kind: 'brake', ticket: null, task: null, terminal: null, reason: out.entry.said, say: out.entry.say });
  c.notes = c.notes.slice(-NOTES_KEPT);
  save();
  log(out.entry.said);
  return [200, { ok: true, from: out.entry.from, to: out.entry.to, message: out.entry.said }];
}

async function handle(req, res, channel, rest, rctx) {
  if (!/^\/manager(\/(lower|note|retro))?$/.test(rest)) return false;
  const deny = localOnly(req, rctx.port);
  if (deny) { rctx.problem(res, 403, 'local_only', deny); return true; }
  const verb = rest.slice('/manager/'.length);
  const mine = !!rctx.agent && rctx.agent.role === 'manager';
  if (rctx.agent && !mine) { rctx.problem(res, 401, 'unauthorized', 'Only the person and the manager read the manager\'s notes.'); return true; }
  if (verb === 'retro' && req.method === 'POST') {
    const now = Date.now();
    if (mine) { const out = await retro.propose(channel, await rctx.readJson(req), stallsOf(channel, now)); rctx.send(res, out[0], out[1]); return true; }
    const out = await retro.start(channel, now, 'the person asked', stallsOf(channel, now));
    rctx.send(res, out.ok ? 202 : 409, out.ok ? { ok: true, started: true, message: 'The manager has the retro.' } : { ok: false, error: 'not_started', message: out.why });
    return true;
  }
  if (verb && req.method === 'POST') {
    if (!mine) { rctx.problem(res, 403, 'forbidden', 'Only the manager\'s session lowers the trust level or puts a note on Needs you. The person sets the level on the page.'); return true; }
    const out = verb === 'lower' ? lowerNow(channel, await rctx.readJson(req)) : explain(channel, await rctx.readJson(req));
    rctx.send(res, out[0], out[1]);
    return true;
  }
  if (verb || req.method !== 'GET') { rctx.problem(res, 404, 'not_found', 'The manager\'s watch answers GET. Change its limits in Settings.'); return true; }
  rctx.send(res, 200, viewOf(channel));
  return true;
}

function begin(relayCtx) {
  ctx = relayCtx;
  config.every('managerWatchSeconds', tick, 5000, 1000, undefined, true);
}

const lowerings = (channel) => chOf(channel).lowered;
export { handle, begin, tick, fileJam, wakeManager, chOf, seatView, needsItems, lowerings, save, chaseSigns };
