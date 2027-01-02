// Metrics: GET /channels/<channel>/metrics?range=1d|7d|30d answers the numbers behind office/metrics.html as
// JSON, or as CSV with &format=csv. relay/metrics-plan.ts makes the answer. This file keeps what nothing
// else keeps, in RELAY_METRICS_FILE (metrics.json in the state folder) for 90 days:
//   a desk sample every 5 minutes: desks working, idle, waiting on the person, stuck and free, and whether
//     a base branch is red
//   a room sample every 5 minutes: the container's CPU and memory, from the cgroup files or /proc, with its memory and CPU
//     pressure and its CPU count, and memory and CPU use as a share of the machine's own limits (relay/room-pressure.ts), and the id of
//     (each minute it also hands the sample to low-load mode, relay/low-load.ts; the answer's load.lowLoad is { on, why, marks } with the times it turned on or off)
//     the machine key it was taken on (relay/load-baseline.ts keeps the baseline for each key). The answer's load.baseline is that
//     baseline's view (current key and the frozen others), which the Metrics page shows as each value's normal range or still learning
//   the tickets in Ready, one sample for each channel and UTC day (relay/metrics-plan.ts noteReady), read through useReady (relay/worker.ts), the line beside Merged per day
//   when each review's session started, for the time a PR waited for its review
//   the processes the relay stopped in done tasks' checkouts (relay/leftovers-watch.ts), each stop with its count
//   the PM's verdicts, kept by relay/pm-check.ts when the PM answers a check (notePm)
//   (the Health floor's 30 second samples of memory and processes are in relay/room-health.ts, in health.json)
//   each session's Skill calls and its role, counted from Claude Code's transcript of the session
//   each Dev session's failure modes, counted from its transcript in the same read (relay/trace-modes.ts), with its
//     ticket and task, and a daily pass over the ticket history for Dev sessions finished before the room saw them
//   each hour's requests to GitHub by kind (list, comments, read, write, merge), counted by relay/gh.ts and saved every minute
//   each day's numbers for the Improving card, in RELAY_IMPROVING_FILE (improving.json), never pruned
//     (relay/improving-plan.ts)
//   each session's tokens by kind and its turns, with its role and its ticket
//     if it had one, so a ticket's tokens stay after its task is cleaned up, and its tokens by model and kind (subagents'
//     included, from relay/seat-steps.ts, read again when a subagent's transcript grows after the session's own stopped), never a dollar amount: a figure is priced from shared/prices.js when the answer is made (1354)
// The size of each Dev brief is read from the tasks' briefed history entries (bytes), by briefsOf in relay/metrics-plan.ts: its count, median and largest are in the answer as briefs (docs/manual/dev-brief-size-tile.md).
// The file is saved with files.saveAsync, so the fsync of its several megabytes runs off the event loop, not on it every 5 minutes.
// The list of improvement tickets and their outcomes (moves in the answer, improvement_tickets in the CSV) comes from
// relay/moves-outcome.ts, and is null when the tickets cannot be read, or are not read within 5 seconds
// (RELAY_METRICS_MOVES_LIMIT_MS), at which Metrics gives up and aborts the read it started, so the other numbers still come back and a hung ticket store never holds a load.
// The executive floor's hourly look (relay/goal.ts) is started with it too, and reads nothing while its switch is off.
// The monitor's hourly look (relay/monitor.ts) is started with the moves outcome's, from start(), and reads nothing while its switch is off.
// The shadow agreement (shadow in the answer) is the cases in relay/shadow.ts for this channel, counted for each rung and ticket kind by relay/shadow-plan.ts (docs/manual/shadow-agreement.md).
// The DORA measures come from the Update record (relay/updates.ts), made by relay/dora.ts.
// It reads the rest from Autopilot's run records (relay/autopilot.ts), the COO's store (relay/coo.ts) and
// the tasks (relay/tasks.ts). Like the terminal, it answers only the room page on this machine.
import fs from 'fs';
import os from 'os';
import * as state from './state.ts';
import * as coo from './coo.ts';
import { claim } from './lockfile.ts';
import * as plan from './metrics-plan.ts';
import * as roomMemory from './room-memory.ts';
import * as roomPressure from './room-pressure.ts';
import * as loadBaseline from './load-baseline.ts';
import * as lowLoad from './low-load.ts';
import * as improving from './improving-plan.ts';
import * as findingsPlan from './findings-plan.ts';
import { loopDelay, resetLoopDelay } from './loop-delay.ts';
import * as skillSteps from './skill-steps.ts';
import { oneLine } from './clean.ts';
import * as roomHealth from './room-health.ts';
import * as mutationScores from './mutation-scores.ts';
import * as sessionCgroup from './session-cgroup.ts';
import * as config from './config.ts';
import * as storeHealth from './store-health.ts';
import { health as auditHealth } from './jira-audit.ts';
import * as egressRefused from './egress-refused.ts';
import * as wipSnapshots from './wip-snapshots.ts';
import * as incidents from './incidents.ts';
import { localOnly } from './local-only.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as gh from './gh.ts';
import * as tasks from './tasks.ts';
import * as autopilot from './autopilot.ts';
import * as shadow from './shadow.ts';
import * as shadowPlan from './shadow-plan.ts';
import * as mainCi from './main-ci.ts';
import { livenessOf } from './liveness.ts';
import * as jams from './jams.ts';
import * as undone from './undone.ts';
import * as seatSteps from './seat-steps.ts';
import * as wakeSpend from './wake-spend.ts';
import * as skills from './skills.ts';
import * as history from './ticket-history.ts';
import * as sideBySide from './head-to-head-compare.ts';
import * as sideDiff from './head-to-head-diff.ts';
import * as updates from './updates.ts';
import * as movesOutcomeModule from './moves-outcome.ts';
import * as monitorModule from './monitor.ts';
import * as goalModule from './goal.ts';

const jiraAudit = auditHealth();
const FILE = state.file('metrics.json', 'RELAY_METRICS_FILE');
const IMPROVING_FILE = state.file('improving.json', 'RELAY_IMPROVING_FILE');
const WATCH_MS = 10 * 1000;
const CGROUP = '/sys/fs/cgroup';

let store = plan.blank();
store = plan.shape(files.load(FILE, store));
const ownsFile = claim(FILE);
function save() {
  if (!ownsFile) return;
  try {
    files.saveAsync(FILE, store, { compact: true }).catch((e) => console.error('Could not save the metrics to ' + FILE + ': ' + e.message));
  } catch (e) { console.error('Could not save the metrics to ' + FILE + ': ' + e.message); }
}

const progress = improving.shape(files.load(IMPROVING_FILE, improving.blank()));
const ownsProgress = claim(IMPROVING_FILE);
function saveProgress() {
  if (!ownsProgress) return;
  try {
    files.save(IMPROVING_FILE, progress, { compact: true });
  } catch (e) { console.error('Could not save the Improving numbers to ' + IMPROVING_FILE + ': ' + e.message); }
}
function noteProgress(channel, now) {
  if (improving.record(progress, channel, inputOf(channel, '30d', now), now)) saveProgress();
}

const channels = new Set(Object.keys(store.desks));
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
const LOG_LOOP_MS = 100;
let lastCpu = null;
let lastPressure = null;
function cpuNow() {
  const stat = read(CGROUP + '/cpu.stat'), usage = stat && stat.match(/^usage_usec (\d+)/m);
  if (usage) return { at: Date.now(), used: Number(usage[1]) };
  const proc = read('/proc/stat'), line = proc && proc.split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  if (!line || line.length < 5) return null;
  const idle = line[3] + (line[4] || 0), total = line.reduce((a, b) => a + b, 0);
  return { at: Date.now(), busy: total - idle, total, host: true };
}
function roomNow(delay) {
  const was = lastCpu, now = cpuNow();
  lastCpu = now;
  let cpu = null;
  if (was && now && was.host === now.host) {
    if (now.host) cpu = now.total > was.total ? ((now.busy - was.busy) / (now.total - was.total)) * os.cpus().length * 100 : null;
    else cpu = now.at > was.at ? ((now.used - was.used) / ((now.at - was.at) * 1000)) * 100 : null;
  }
  const cg = roomMemory.readCgroup(CGROUP);
  const meminfo = read('/proc/meminfo') || '';
  const total = meminfo.match(/^MemTotal:\s+(\d+) kB/m), free = meminfo.match(/^MemAvailable:\s+(\d+) kB/m);
  const limit = cg.limit ? cg.limit : total ? Number(total[1]) * 1024 : os.totalmem();
  const parts = cg.current && cg.anon !== null && cg.file !== null ? { anon: Math.round(cg.anon), file: Math.round(cg.file), oomKill: cg.oomKill, max: cg.max } : null;
  const memory = parts ? cg.current : total && free ? (Number(total[1]) - Number(free[1])) * 1024 : os.totalmem() - os.freemem();
  const wasP = lastPressure, nowP = { at: Date.now(), ...roomPressure.readPressure(CGROUP, '/proc') };
  lastPressure = nowP;
  const elapsed = wasP ? nowP.at - wasP.at : 0;
  const cpus = roomPressure.readCpus(CGROUP);
  const real = parts ? parts.anon : memory;
  const share = roomPressure.shares({ used: real, limit, cpu, cpus });
  const machine = loadBaseline.machineOf(cpus, limit);
  const out = {
    machine,
    cpu: cpu === null ? null : Math.round(cpu * 10) / 10, memory: Math.round(memory), limit: Math.round(limit), delayMs: delay.p99,
    memoryPressure: wasP ? roomPressure.pressureShare(wasP.memory, nowP.memory, elapsed) : null,
    cpuPressure: wasP ? roomPressure.pressureShare(wasP.cpu, nowP.cpu, elapsed) : null,
    cpus, memoryShare: share.memory, cpuShare: share.cpu,
    ...(parts ? { parts } : {}),
  };
  return cpu === null ? null : out;
}

function oomKills(now) {
  return plan.oomKillsOf(store.room, now - 24 * 60 * 60 * 1000);
}

function desksOf(channel, now) {
  const row = { working: 0, idle: 0, waiting: 0, stuck: 0 };
  for (const t of terminal.all(channel)) {
    const s = livenessOf(t, now).state;
    if (s === 'gone') continue;
    if (s === 'waiting') row.waiting++; else if (s === 'idle') row.idle++; else if (s === 'stuck') row.stuck++; else row.working++;
  }
  const taken = row.working + row.idle + row.waiting + row.stuck;
  return [row.working, row.idle, row.waiting, row.stuck, Math.max(0, terminal.desks() - taken), mainCi.redOf(channel).length];
}
let readyCountOf: any = () => 0;
function useReady(fn) { readyCountOf = fn; }
function tick(now) {
  const rows: Record<string, any> = {};
  for (const t of terminal.everyone()) channels.add(t.channel);
  let sampled = false;
  for (const c of channels) sampled = plan.noteReady(store, c, readyCountOf(c), now) || sampled;
  if (sampled) { plan.prune(store, now); save(); }
  for (const c of channels) rows[c] = desksOf(c, now);
  const delay = loopDelay(), room = roomNow(delay);
  if (plan.take(store, now, rows, room)) {
    if (delay.max !== null) console.log('Relay event loop delay over the last sample: 99th percentile ' + delay.p99 + ' ms, longest ' + delay.max + ' ms' + (delay.max >= LOG_LOOP_MS ? ' (slow)' : ''));
    if (room) { resetLoopDelay(); loadBaseline.note(store.room, store.desks, room.machine, now); }
    save();
  }
  if (room) lowLoad.look(room, config.get('lowLoad') ? loadBaseline.view(store.room, store.desks) : null, now);
}
function watchReviews() {
  let changed = false;
  for (const t of terminal.everyone()) if (t.reviewOf) changed = plan.noteReview(store, t.reviewOf, t.round, Date.parse(t.startedAt) || Date.now()) || changed;
  if (changed) save();
}
function ticketOf(t) {
  const list = tasks.list(t.channel);
  const own = t.task ? list.find((x) => x.id === t.task) : t.reviewOf ? list.find((x) => x.pr === t.reviewOf) : null;
  return own && own.ticket ? own.ticket : null;
}
const seen = new Map<any, any>();
function watchSkills() {
  let changed = false;
  for (const t of terminal.everyone()) {
    const role = skills.roleOf({ task: t.task, role: t.role }, t, t.lead);
    const file = role && seatSteps.fileOf(t.cwd, t.sessionId, process.env.CLAUDE_CONFIG_DIR);
    if (!file) continue;
    let size;
    try { size = fs.statSync(file).size + seatSteps.subagentBytes(file); } catch (e) { continue; }
    if (seen.get(file) === size) continue;
    seen.set(file, size);
    const at = Date.parse(t.startedAt) || Date.now(), got = seatSteps.read(file, { steps: false, calls: role === 'dev', trace: role === 'dev', cwd: t.cwd });
    changed = plan.noteSkills(store, t.sessionId, role, at, got.skills, role === 'dev' ? skillSteps.measure(got.events, got.first, skills.wanted('dev')) : null, ticketOf(t), got.names, got.typed) || changed;
    changed = plan.noteSpend(store, t.sessionId, role, ticketOf(t), at, got.tokens, got.turns, got.byModel) || changed;
    if (got.trace) changed = plan.noteTrace(store, t.sessionId, ticketOf(t), t.task, at, got.trace) || changed;
    if (role === 'lead' || role === 'pm') changed = plan.noteWakes(store, t.sessionId, role, at, wakeSpend.read(file)) || changed;
  }
  if (changed) save();
}
function backfillTraces(now) {
  let changed = false;
  const from = now - plan.KEEP_DAYS * 24 * 60 * 60 * 1000, live = new Set(terminal.everyone().map((t) => t.sessionId));
  for (const channel of channels) {
    for (const d of history.devSessions(channel)) {
      if (!(d.at >= from) || live.has(d.sessionId) || store.traces.some((x) => x.id === d.sessionId)) continue;
      const file = seatSteps.fileOf(d.cwd, d.sessionId, process.env.CLAUDE_CONFIG_DIR);
      if (!file || !fs.existsSync(file)) continue;
      changed = plan.noteTrace(store, d.sessionId, d.ticket, d.task, d.at, seatSteps.read(file, { steps: false, trace: true }).trace) || changed;
    }
  }
  if (changed) save();
  return changed;
}
let githubDirty = false;
gh.tap((sort, at) => { if (plan.noteGithub(store, sort, at)) githubDirty = true; });
function saveGithub() {
  if (!githubDirty) return;
  githubDirty = false;
  save();
}
function start(channel) {
  setInterval(saveGithub, 60 * 1000).unref();
  if (channel) channels.add(channel);
  roomNow(loopDelay());
  roomHealth.start();
  setInterval(() => tick(Date.now()), 60 * 1000).unref();
  setInterval(watchReviews, WATCH_MS).unref();
  setInterval(watchSkills, 60 * 1000).unref();
  setImmediate(() => backfillTraces(Date.now()));
  setInterval(() => backfillTraces(Date.now()), 24 * 60 * 60 * 1000).unref();
  setInterval(() => { for (const c of channels) noteProgress(c, Date.now()); }, 10 * 60 * 1000).unref();
  if (channel) movesOutcomeModule.start(channel);
  if (channel) monitorModule.start(channel);
  if (channel) goalModule.start(channel);
}
function noteFindings(input) {
  if (plan.noteRounds(store, input)) save();
}
function topFindings(days, n) {
  return findingsPlan.top(store.findings, Date.now(), days, n);
}
function noteLeftovers(count) {
  if (plan.noteLeftovers(store, count, Date.now())) save();
}
function noteQuiet(channel, since, from, now, work) {
  if (plan.noteQuiet(store, channel, since, from, now, work)) save();
}
function noteRefused(limit) {
  if (plan.noteRefused(store, limit, Date.now())) save();
}
function noteFiled(role) {
  if (plan.noteFiled(store, role, Date.now())) save();
}
function noteForm(whole) {
  if (plan.noteForm(store, whole, Date.now())) save();
}
function noteProposal(outcome, source) {
  if (plan.noteProposal(store, outcome, source, Date.now())) save();
}
function notePm(channel, verdict) {
  const n = (k) => Math.max(0, Number(verdict[k]) || 0);
  store.pm.push({ at: Date.now(), checked: n('checked'), held: n('held'), closed: n('closed'), merged: n('merged'), moved: n('moved') });
  save();
}

function noteCheckBy(who) {
  store.pm.push({ at: Date.now(), checked: 0, held: 0, closed: 0, merged: 0, moved: 0, [who === 'code' ? 'byCode' : who === 'unanswered' ? 'unanswered' : 'toPm']: 1 });
  save();
}

function headToHeadPairs(channel) {
  const byId = new Map<string, any>();
  for (const task of tasks.list(channel)) if (task.headToHead && typeof task.headToHead.id === 'string') {
    const pair = byId.get(task.headToHead.id) || { id: task.headToHead.id, ticket: task.ticket, sides: [] };
    const session = task.owner && task.owner.sessionId;
    pair.sides.push({ side: task.headToHead.side, task, spend: session && store.spend.find((x) => x.id === session), skills: session && store.skills.find((x) => x.id === session), verdicts: task.pr ? autopilot.verdictsOf(channel, task.pr) : [], findings: task.pr ? store.findings.filter((f) => f.pr === task.pr) : [] });
    byId.set(pair.id, pair);
  }
  return [...byId.values()];
}

async function withDiffs(pairs) {
  for (const pair of pairs) for (const side of pair.sides) side.diff = sideBySide.diffOf(await sideDiff.textOf(side.task));
  return pairs;
}
async function headToHeadOf(channel, ticket) {
  const mine = headToHeadPairs(channel).filter((p) => p.sides.some((s) => s.task.ticket === ticket.id && s.task.ticketAt === ticket.createdAt));
  return sideBySide.build({ pairs: await withDiffs(mine) });
}

function inputOf(channel, range, now) {
  const runs = Object.values<any>(autopilot.runsKept(channel));
  const cooStore = coo.storeOf(channel);
  return { now, range, headToHead: headToHeadPairs(channel), runs, tasks: tasks.list(channel), hands: cooStore.hands, events: cooStore.events, desks: store.desks[channel] || [], room: store.room, reviews: store.reviews, pm: store.pm, skills: store.skills, findings: store.findings, spend: store.spend, wakes: store.wakes, refused: store.refused, filed: store.filed, forms: store.forms, proposals: store.proposals, ready: store.ready, channel, leftovers: store.leftovers, github: store.github, quiet: store.quiet.filter((x) => x.channel === channel), traces: store.traces, jams: jams.listOf(channel), undone: undone.listOf(channel), updates: updates.updatesList(), reds: updates.redsList([...new Set(tasks.list(channel).map((t) => t.repo).filter(Boolean))]) };
}

async function handle(req, res, channel, rest, ctx) {
  if (rest !== '/metrics') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (req.method !== 'GET') { ctx.problem(res, 404, 'not_found', 'Metrics answers GET only.'); return true; }
  if (ctx.agent && ctx.agent.role !== 'manager') { ctx.problem(res, 401, 'unauthorized', 'Only the person and the manager read the metrics.'); return true; }
  const params = new URL(req.url, 'http://local').searchParams;
  const range = plan.rangeOf(params.get('range') || '7d'), format = params.get('format') || 'json';
  if (!range) { ctx.problem(res, 400, 'bad_param', 'range is 1d, 7d or 30d.'); return true; }
  if (!['json', 'csv'].includes(format)) { ctx.problem(res, 400, 'bad_param', 'format is json or csv.'); return true; }
  channels.add(channel);
  const now = Date.now();
  noteProgress(channel, now);
  const input = inputOf(channel, range, now);
  await withDiffs(input.headToHead);
  const data: Record<string, any> = plan.build(input);
  data.load.baseline = loadBaseline.view(store.room, store.desks);
  data.load.lowLoad = lowLoad.view();
  data.improving = improvingOf(channel, now);
  data.health = Object.assign(roomHealth.view(range, now), roomHealth.viewUptime(), { cgroups: sessionCgroup.view(sessionCgroup.rootOf(), config.get('sessionCgroup')), store: storeHealth.view(), mirror: storeHealth.mirror(), ticketStore: storeHealth.ticketStore(), records: jiraAudit.view(), wip: wipSnapshots.view(), egress: egressRefused.view(process.env, now) });
  data.shadow = { agreement: shadowPlan.agreement(shadow.recordsOf(), channel) };
  data.pauses = incidents.pauseMonths(channel);
  data.mutation = mutationScores.view();
  data.moves = await movesWithin(channel);
  if (format === 'csv') ctx.send(res, 200, plan.csv(data), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="building58-metrics-' + range + '.csv"' });
  else ctx.send(res, 200, data);
  return true;
}

const movesLimit = () => (Number(process.env.RELAY_METRICS_MOVES_LIMIT_MS) >= 1 ? Number(process.env.RELAY_METRICS_MOVES_LIMIT_MS) : 5000);

async function movesWithin(channel) {
  let timer;
  const stop = new AbortController();
  const limit = new Promise((resolve, reject) => { timer = setTimeout(() => { stop.abort(); reject(new Error('no answer in ' + movesLimit() + ' ms')); }, movesLimit()); });
  try { return await Promise.race([movesOutcomeModule.listOf(channel, { signal: stop.signal }), limit]); }
  catch (e) { console.error('The improvement list could not read the tickets: ' + oneLine(e.message, 300)); return null; }
  finally { clearTimeout(timer); }
}

const improvingOf = (channel, now) => improving.view(progress, channel, now);

function noteAsk(ticket, session, tokens, models) {
  const changed = plan.noteAsk(store, ticket, session, Date.now(), tokens, models);
  if (changed) save();
  return changed;
}
function noteCheck(ticket, session, at, tokens, models) {
  const changed = plan.noteSpend(store, session, plan.CHECK_ROLE, ticket, at, tokens, 1, models);
  if (changed) save();
  return changed;
}
const asksOn = (ticket) => plan.asksOf(store, ticket);
const tokensOn = (ticket) => plan.tokensOf(store, ticket);
export { headToHeadOf, tokensOn, noteAsk, noteCheck, noteCheckBy, asksOn, oomKills, improvingOf, handle, start, notePm, noteFiled, noteForm, noteProposal, useReady, noteRefused, noteQuiet, noteLeftovers, noteFindings, topFindings, tick, watchReviews, watchSkills, backfillTraces, inputOf, saveGithub, FILE };
