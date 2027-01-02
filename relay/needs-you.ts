// The goal items (relay/goal.ts needsOf, kind goal, or goal-met when met) are one for each goal of the executive floor that was refused, stalled or met.
// The monitor item (relay/monitor.ts needsOf, kind monitor) is the one item of a monitor that turned itself off for a kept share under its floor.
// The Seen twice item (relay/seen-twice.ts) is answered at POST /needs-you/seen-twice.
// The Needs you route: GET /channels/<channel>/needs-you answers the room page with one list of what the
// person has to do now. It reads only what the relay already keeps, so it asks gh and git nothing, and the
// page can read it often. relay/needs-you-plan.ts holds the rules.
//
// What it reads: each running session (relay/terminal.ts) with its state from relay/liveness.ts and any
// question on its screen; each task that is not done (relay/tasks.ts); Autopilot's hand-over reason and, for a
// stall, the last review posted after it (relay/autopilot.ts); whether a Dev still owes the continue prompt a
// restart saved for it (relay/sessions.ts); whether a review of a PR runs, or could not start and the relay
// stopped trying (relay/reviews.ts); the iCloud copies the merge hold last saw in a task's checkout (relay/icloud-copies.ts); whether a PR merged or closed
// (relay/tasks.ts, relay/chat.ts, relay/pipeline.ts); and who may merge a PR, from the PR watch (relay/pr-watch.ts) and the last huddle
// report (relay/huddles.ts), when they have looked; reviews that wait for a desk the relay could not free
// (relay/reviews.ts); and each saved message (relay/delivery.ts) that has waited
// UNDELIVERED for a running session, unless that session is in a turn, waits on an answer, or has ended; and
// each other relay on this room's state folder (relay/old-relays.ts); and each base branch whose latest CI run
// failed, from the last answer relay/main-ci.ts kept; and the GitHub tickets whose notes are signed with another key (relay/tickets.ts); and each ticket whose last write to the
// GitHub ticket store failed (relay/tickets.ts); and a Claude sign-in failure the relay kept (relay/pause.ts); GitHub's request limit at 0 until its reset (relay/gh.ts); and the Claude Code the sessions run, when the room was not
// tested with it (relay/claude-version.ts); the model and Claude Code the last reviewer bench run used, against what reviewers run on now (relay/bench-versions.ts); a Started ticket whose PR merged a day ago and still owes later parts (relay/parts.ts, relay/tickets.ts); the tickets in Ready and the PRs merged in the last 7 days (relay/tickets.ts, relay/merged-at.ts); and the skills the briefs use that are not installed, or plugins installed at another version than plugins.json pins (relay/skills.ts). The
// huddle counts its headline from the same list, and boardOf gives the Board each task's item, so its Waiting
// on you column holds the tickets the list names.
//
// Like the terminal, this answers only the room page on this machine, with the person's key.
import * as config from './config.ts';
import * as terminal from './terminal.ts';
import { noFirstHook } from './first-hook.ts';
import * as tasks from './tasks.ts';
import * as prWatch from './pr-watch.ts';
import * as huddles from './huddles.ts';
import * as pipeline from './pipeline.ts';
import * as chat from './chat.ts';
import { livenessOf, stuckJobsOf } from './liveness.ts';
import { samePr } from './desk.ts';
import * as delivery from './delivery.ts';
import { owesContinue } from './sessions.ts';
import { listOf, severityOf, WHY } from './needs-you-plan.ts';
import * as oldRelays from './old-relays.ts';
import * as claudeVersion from './claude-version.ts';
import * as benchVersions from './bench-versions.ts';
import * as mainCi from './main-ci.ts';
import * as stuck from './stuck.ts';
import * as dismissed from './needs-dismissed.ts';
import { localOnly } from './local-only.ts';
import * as lease from './needs-lease.ts';
import * as autopilot from './autopilot.ts';
import * as reviews from './reviews.ts';
import * as workflowPushModule from './workflow-push.ts';
import * as icloudCopiesModule from './icloud-copies.ts';
import * as mainRedModule from './main-red.ts';
import * as mainRevertModule from './main-revert.ts';
import * as relayBehindModule from './relay-behind.ts';
import { mergesSince } from './merged-at.ts';
import * as ticketsModule from './tickets.ts';
import * as metricsModule from './metrics.ts';
import * as roomHealthModule from './room-health.ts';
import * as pauseModule from './pause.ts';
import * as ghLimit from './gh.ts';
import * as skillsModule from './skills.ts';
import * as leadStuckModule from './lead-stuck.ts';
import * as flakeModule from './flake.ts';
import * as managerWatchModule from './manager-watch.ts';
import * as rollbackModule from './rollback-signals.ts';
import * as incidentsModule from './incidents.ts';
import * as jamKindsModule from './jam-kinds.ts';
import * as jamsModule from './jams.ts';
import * as metricsPlanModule from './metrics-plan.ts';
import * as workerAlivePlan from './worker-alive-plan.ts';
import * as proposalWaitModule from './proposal-wait.ts';
import * as proposalsModule from './proposals.ts';
import * as quietRoomModule from './quiet-room.ts';
import * as oldCheckoutsModule from './old-checkouts.ts';
import * as storeHealthModule from './store-health.ts';
import * as wipSnapshotsModule from './wip-snapshots.ts';
import * as imageNeed from './image-need.ts';
import * as alertModule from './alert.ts';
import * as startCheckModule from './start-check.ts';
import * as hostLoadModule from './host-load.ts';
import * as reviewerLoginModule from './reviewer-login.ts';
import * as undoneModule from './undone.ts';
import * as seenTwiceModule from './seen-twice.ts';
import * as monitorModule from './monitor.ts';
import * as goalModule from './goal.ts';
import * as mechanicModule from './mechanic.ts';
import * as shadowModule from './shadow.ts';
import * as epicStore from './epic-store.ts';

const FRESH_MS = 60 * 1000;
const UNDELIVERED = Number(process.env.RELAY_UNDELIVERED_MS) > 0 ? Number(process.env.RELAY_UNDELIVERED_MS) : 15 * 60 * 1000;
const NOT_STUCK = new Set(['working', 'waiting', 'ended']);
const OFFICERS = ['pm', 'manager', 'coo', 'security', 'reviewer'];
const roleOf = (t, task) => (t.lead ? 'Lead' : t.role === 'reviewer' ? 'reviewer' : OFFICERS.includes(t.role) ? t.role : task ? 'Dev' : 'session');

function mainFixesOf(channel) {
  const reverts = mainRevertModule.needsOf(channel);
  return [...reverts, ...mainRedModule.needsOf(channel).filter((f) => !reverts.some((r) => r.url === f.url))];
}

function pushItems() {
  const line = alertModule.problem();
  return line ? [{ id: 'push-channel', line }] : [];
}

function closed(channel, pr) {
  const p = pipeline.of(pr);
  return chat.prMerged(channel, pr) || !!(p && (p.open === false || p.prState === 'MERGED' || p.prState === 'CLOSED'));
}
function onlyYouMerge(channel, pr, report) {
  const move = prWatch.moveOf(channel, pr);
  if (move && move.owner === 'you' && move.cause === 'protected') return move.why;
  if (move && move.owner === 'you' && move.cause === 'ready') return move.why + ' The Lead may not merge it.';
  const row = report && report.rows.find((r) => r.pr && r.pr.url === pr && r.mergeWhy);
  if (row && row.pr.state === 'OPEN' && row.pr.pipeline === 'passing') return row.mergeWhy;
  return null;
}
function noteOf(task) {
  const moved = (task.history || []).filter((h) => h.type === 'moved' && h.to === 'waiting_on_you').pop();
  return moved && moved.note ? moved.note : null;
}

function handedOf(channel, task) {
  const desk = autopilot.deskOf(channel, task), r = desk.reviewedSince, head = r && (pipeline.of(task.pr) || {}).head;
  return { handedOver: desk.handedOver, devSaysBug: !!desk.devSaysBug, outOfReviews: !!desk.outOfReviews, pushRefused: desk.pushRefused, reviewedSince: r ? { ...r, current: head ? head === r.commit : null } : null };
}

function menuOf(t, now) {
  const m = terminal.menuOf(t);
  return m && now - m.since >= terminal.MENU_WAIT ? { text: m.text, choices: m.choices, minutes: Math.floor((now - m.since) / 60000) } : null;
}
function screenOf(t, now) {
  const q = terminal.questionOnScreen(t);
  return q === 'menu' && !menuOf(t, now) ? null : q;
}

function seatsOf(channel, now, all, taskOf) {
  return all.map((t) => {
    const task = taskOf(t), lv = livenessOf(t, now);
    return { terminal: t.id, since: lv.since, typedAt: t.typedAt || null, pmIdle: stuck.list(channel).some((i) => i.id === 'idle-pm ' + t.id), who: chat.nameOf(t), role: roleOf(t, task), live: lv.state, cause: lv.cause, message: t.message || null, oneWay: !!(t.ask && t.ask.oneWay), askText: t.ask ? t.ask.text : null, screen: lv.state === 'gone' ? null : screenOf(t, now), menu: lv.state === 'gone' ? null : menuOf(t, now), task: task ? task.id : null, stuckWhy: t.stuck ? t.stuck.why : null, stuckJobs: lv.state === 'gone' ? [] : stuckJobsOf(t).map((j) => ({ pid: j.pid, command: j.command, minutes: Math.floor((now - j.since) / 60000) })), denied: t.denied || null, noFirstHook: noFirstHook(t, now), spoke: !!t.spoke, continuing: owesContinue(channel, t), fresh: !t.spoke && now - (Date.parse(t.startedAt) || 0) < FRESH_MS };
  });
}

function brokenWorkersOf(channel, now) {
  const all = jamsModule.listOf(channel);
  return workerAlivePlan.brokenOf(all.filter(metricsPlanModule.byHand), all.filter(metricsPlanModule.byRelay), now, metricsPlanModule.JAM_KINDS);
}
function stateOf(channel, now, lastReport) {
  const all = terminal.all(channel), everyTask = tasks.list(channel), list = everyTask.filter((t) => t.state !== 'done');
  const taskOf = (t) => (t.task && list.find((x) => x.id === t.task)) || list.find((x) => x.owner && x.owner.terminal === t.id) || null;
  const seats = seatsOf(channel, now, all, taskOf);
  const report = lastReport || huddles.reportOf(channel);
  const reviewing = (pr) => all.some((x) => !x.exited && samePr(x.reviewOf, pr) && !x.posted);
  const out = list.map((task) => ({
    id: task.id, repo: task.repo || null, ticket: task.ticket || null, title: task.title || null, state: task.state, pr: task.pr || null,
    prOpen: task.pr ? !closed(channel, task.pr) : null,
    prMerged: !!task.pr && tasks.prMerged(channel, task),
    prClosed: !!task.pr && !tasks.prMerged(channel, task) && (chat.prClosed(channel, task.pr) || (pipeline.of(task.pr) || {}).prState === 'CLOSED'),
    owner: task.owner && terminal.find(channel, task.owner.terminal) ? task.owner.terminal : null,
    note: noteOf(task), reviewRuns: !!task.pr && reviewing(task.pr), pipelineWaits: !!(tasks.pipelineOf(task) || {}).waits,
    ...handedOf(channel, task),
    spendHold: task.spendHold || null,
    workflowPush: workflowPushModule.of(channel, task.id),
    copies: icloudCopiesModule.seen(task.worktree),
    setupFailed: task.setup && task.setup.ok === false && task.briefed === false ? { timedOut: !!task.setup.timedOut, output: task.setup.output || '' } : null,
    setupRunning: !!(task.setup && task.setup.state === 'running'),
    bringBackWhy: autopilot.bringBackLate(task),
    reviewOwed: !!task.pr && !!(reviews.deskOf(channel, task.pr) || {}).followUp,
    reviewFailed: task.pr ? reviews.failedOf(channel, task.pr) : null,
    waitingProposals: proposalWaitModule.waitingOn(proposalsModule.waiting(channel), task.pr),
    onlyYouMerge: task.pr ? onlyYouMerge(channel, task.pr, report) : null,
  }));
  const waits = delivery.pending(channel)
    .filter((d) => d.target && !d.typed && d.blocked && !NOT_STUCK.has(d.blocked) && d.savedAt && now - d.savedAt > UNDELIVERED)
    .sort((a, b) => a.savedAt - b.savedAt)
    .map((d) => ({ terminal: d.target, who: chat.nameOf(terminal.find(channel, d.target)), minutes: Math.floor((now - d.savedAt) / 60000), why: delivery.whyWaits(d.blocked) }));
  return { seats, tasks: out, waits, relays: oldRelays.list(), desks: reviews.deadlockOf(channel), mains: mainCi.redOf(channel), mainFixes: mainFixesOf(channel), behind: relayBehindModule.behindOf(now), off: relayBehindModule.offMainOf(), writes: ticketsModule.writeErrors(channel, now), unread: ticketsModule.unreadNotes(channel), changed: ticketsModule.changedOnGitHub(channel), triage: ticketsModule.triagedOf(channel), ready: { count: ticketsModule.readyCountOf(channel), merges: mergesSince(everyTask, now - WEEK) }, oomKills: metricsModule.oomKills(now), memory: roomHealthModule.needsOf(now), claude: claudeVersion.current(), bench: benchVersions.due(), signIn: pauseModule.signInOf(), githubLimit: ghLimit.limitOf(), skills: skillsModule.lacking(), leadStuck: leadStuckModule.passedOf(channel), lead: config.get('leadUnstick') ? { waitMs: config.get('leadWaitMinutes') * 60 * 1000, now, tried: leadStuckModule.triedOf(channel) } : null, flakes: flakeModule.waitingOf(channel), managerNotes: managerWatchModule.needsItems(channel), rollback: rollbackModule.needsOf(channel, now), incidents: incidentsModule.needsOf(channel, now), undone: undoneModule.needsOf(channel, now), seenTwice: seenTwiceModule.needsOf(), shadowBar: shadowModule.needsOf(channel), monitor: monitorModule.needsOf(channel),
    goals: goalModule.needsOf(channel), lateProposals: proposalWaitModule.needsOf(channel, now), quietRoom: quietRoomModule.needsOf(channel), holdLook: ticketsModule.holdLookOf(channel, now), partsHeld: ticketsModule.partsHeldOf(channel, now), wake: ticketsModule.wakeItemsOf(channel, now), storeHealth: storeHealthModule.needsOf().concat(wipSnapshotsModule.needsOf(now)), image: imageNeed.needsOf(), oldCheckouts: oldCheckoutsModule.needsOf(), setupMerges: autopilot.setupMergeItems(channel), push: pushItems(), strays: workflowPushModule.strays(channel), startCheck: startCheckModule.needsOf(channel).concat(hostLoadModule.needsOf(), reviewerLoginModule.needsOf(channel)), noPrHold: autopilot.noPrHoldItems(channel), epics: epicStore.itemsOf(channel), reviewStuck: autopilot.reviewStuckItems(channel), autopilotOff: autopilot.offItems(channel), redIdle: mechanicModule.redIdleItems(channel), brokenWorkers: brokenWorkersOf(channel, now), cameBack: jamKindsModule.itemsOf(jamsModule.listOf(channel), now) };
}

const WEEK = 7 * 24 * 60 * 60 * 1000;

function itemsOf(channel, now, lastReport?) {
  const state = stateOf(channel, now, lastReport);
  const all = listOf(state).map((i) => {
    const task = i.task && state.tasks.find((t) => t.id === i.task), pr = i.pr || (task && task.pr), head = pr ? (pipeline.of(pr) || {}).head : null;
    return Object.assign({}, i, { severity: severityOf(i.kind), why: WHY[i.kind], id: dismissed.idOf(i), cause: dismissed.causeOf(i, [task && task.state, head].filter(Boolean).join(' ')) });
  });
  return { state, all, shown: dismissed.visible(channel, all) };
}

function dismissIt(channel, body) {
  const id = String((body && body.id) || ''), cause = String((body && body.cause) || '');
  const now = itemsOf(channel, Date.now()).all.find((i) => i.id === id);
  if (!now) return [404, { ok: false, error: 'gone', message: 'That item is not on Needs you now.' }];
  if (now.cause !== cause) return [409, { ok: false, error: 'changed', message: 'That item changed after you read it. Read it again.' }];
  dismissed.dismiss(channel, id, cause);
  return [200, { ok: true, message: 'Dismissed. It comes back if its cause changes.' }];
}

function pauseVerdict(channel, body) {
  const key = String((body && body.key) || ''), needed = body && body.needed;
  if (!incidentsModule.NEEDED.includes(needed)) return [400, { ok: false, error: 'bad_param', message: '"needed" is yes, partly or no.' }];
  if (!incidentsModule.answerPause(channel, key, { needed, why: body.why })) return [404, { ok: false, error: 'gone', message: 'That pause is not waiting for an answer.' }];
  return [200, { ok: true, message: 'Kept. The manager reads it before it pauses again.' }];
}

async function handle(req, res, channel, rest, ctx) {
  if (rest === '/needs-you/seen-twice') {
    const deny = localOnly(req, ctx.port);
    if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
    if (req.method !== 'POST') { ctx.problem(res, 404, 'not_found', 'Seen twice answers POST only.'); return true; }
    if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person answers a Seen twice item.'); return true; }
    const out = await seenTwiceModule.answer(channel, await ctx.readJson(req));
    ctx.send(res, out[0], out[1]);
    return true;
  }
  if (rest === '/needs-you/pause-verdict') {
    const deny = localOnly(req, ctx.port);
    if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
    if (req.method !== 'POST') { ctx.problem(res, 404, 'not_found', 'Pause verdict answers POST only.'); return true; }
    const out = pauseVerdict(channel, await ctx.readJson(req));
    ctx.send(res, out[0], out[1]);
    return true;
  }
  if (rest === '/needs-you/dismiss') {
    const deny = localOnly(req, ctx.port);
    if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
    if (req.method !== 'POST') { ctx.problem(res, 404, 'not_found', 'Dismiss answers POST only.'); return true; }
    if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person dismisses an item on Needs you.'); return true; }
    const out = dismissIt(channel, await ctx.readJson(req));
    ctx.send(res, out[0], out[1]);
    return true;
  }
  if (rest === '/needs-you/lease') {
    const deny = localOnly(req, ctx.port);
    if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
    if (req.method !== 'POST') { ctx.problem(res, 404, 'not_found', 'Lease answers POST only.'); return true; }
    if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person holds the lease.'); return true; }
    lease.renew();
    ctx.send(res, 200, { ok: true, seconds: lease.LEASE_MS / 1000 });
    return true;
  }
  if (rest !== '/needs-you') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (req.method !== 'GET') { ctx.problem(res, 404, 'not_found', 'Needs you answers GET only.'); return true; }
  if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person reads Needs you.'); return true; }
  if (!terminal.ENABLED) { ctx.problem(res, 404, 'terminal_off', 'Needs you needs the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  const items = itemsOf(channel, Date.now()).shown;
  ctx.send(res, 200, { ok: true, at: new Date().toISOString(), count: items.length, items });
  return true;
}

function boardOf(channel, now) {
  if (!terminal.ENABLED) return null;
  const { state, shown: items } = itemsOf(channel, now);
  return new Map(state.tasks.map((t) => [t.id, { needsYou: (items.find((i) => i.task === t.id) || {}).kind || null, reviewRuns: t.reviewRuns }]));
}

export { handle, stateOf, itemsOf, boardOf, seatsOf };
