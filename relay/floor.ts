// The Floor as the Lead sees it: each running session, with the name the relay gave it (relay/seats.ts),
// which the page shows too, its role, ticket and PR, its state, and whether it can be stopped. The Lead reads it with
// bun relay/ticket.ts floor. It reads only what the relay already knows, so it interrupts nobody.
// Whether each can be stopped comes from relay/stop-verdict.ts. Above the sessions it shows each base branch
// whose latest CI run failed (relay/main-ci.ts), with the run's link.
// POST /floor/spend-cap raises a ticket's spend cap and resumes its Dev, or keeps it stopped, for the person (relay/spend-cap.ts).
// POST /floor/move-copies moves the iCloud copies out of a task's checkout, for the person (relay/icloud-copies.ts).
//
// A Lead the person let move the board can also stop one session, with bun relay/ticket.ts stop,
// while the relay runs with RELAY_LEAD_STOPS=1 (article 3, a rung in article 5). The relay asks the
// same verdict first, so it never stops a session the Floor calls not safe. Then it stops only the two
// kinds the Lead's brief names (leadMayStop): an automatic reviewer that has posted, and a Dev whose
// PR merged or whose task is Done, with nothing uncommitted or unpushed in its checkout. A task
// worker keeps its checkout and branch, so Bring back returns it.
//
// Like the terminal, this answers only the room page and the sessions on this machine.
import fs from 'fs';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import * as chat from './chat.ts';
import * as pipeline from './pipeline.ts';
import * as mainCi from './main-ci.ts';
import * as stuck from './stuck.ts';
import { redMain } from './needs-you-plan.ts';
import { oneLine } from './clean.ts';
import { stopVerdict, leadMayStop, forReview, keptFor } from './stop-verdict.ts';
import { deskOf, pairReviewers, samePr } from './desk.ts';
import { livenessOf, jobWords, stuckJobsOf, stuckJobWords } from './liveness.ts';
import { tiredOf } from './lead-tired.ts';
import * as mergeHold from './merge-hold.ts';
import * as pipelineModule from './pipeline.ts';
import * as reviewsModule from './reviews.ts';
import * as autopilotModule from './autopilot.ts';
import * as prWatchModule from './pr-watch.ts';
import * as pmTrustModule from './pm-trust.ts';
import * as pmSortModule from './pm-sort.ts';
import * as needsYouModule from './needs-you.ts';
import * as stuckJobsModule from './stuck-jobs.ts';
import * as icloudCopiesModule from './icloud-copies.ts';
import * as managerWatchModule from './manager-watch.ts';
import * as spendCapModule from './spend-cap.ts';
const { holdOf } = mergeHold;

import * as config from './config.ts';
import { localOnly } from './local-only.ts';
const LEAD_STOPS = () => config.get('leadStops');
const STOP_LIMIT = () => config.get('leadStopLimit');
const HOUR = 60 * 60 * 1000;
const stopsAt = new Map();

const minutes = (ms) => Math.max(0, Math.floor(ms / 60000));
function stateOf(t, now) {
  const lv = livenessOf(t, now);
  if (lv.state === 'waiting') return 'waiting on the person';
  if (lv.state === 'job') return 'job: its turn ended ' + minutes(now - lv.since) + ' min ago, and ' + jobWords(t);
  if (lv.state === 'quiet') return 'quiet: no hook for ' + minutes(now - lv.since) + ' min, its screen still moves';
  if (lv.state === 'stuck' && lv.cause === 'silent') return 'stuck: no hook and no output for ' + minutes(now - lv.since) + ' min';
  if (lv.state === 'stuck') return 'stuck: told ' + minutes(now - lv.since) + ' min ago and did not start, ' + t.stuck.why;
  const stuckJob = lv.state === 'idle' ? stuckJobsOf(t)[0] : null;
  return stuckJob ? stuckJobWords(stuckJob, now) : lv.state;
}
function roleOf(t) {
  if (t.lead) return 'Lead';
  if (t.role === 'pm') return 'PM';
  if (t.role === 'manager') return 'Manager';
  if (t.role === 'coo') return 'COO';
  if (t.role === 'security') return 'Security';
  if (t.role === 'reviewer') return 'reviewer';
  return t.task ? 'Dev' : 'session';
}
const nameOf = (t) => t.who || 'Session ' + String(t.sessionId).slice(0, 8);

const merged = (channel, pr) => chat.prMerged(channel, pr) || ((pipeline.of(pr) || {}).prState === 'MERGED');

function leadVerdict(channel, t, task, now) {
  const v = stopVerdict(t, task, now, terminal.questionOnScreen(t));
  if (!v.safe) return { safe: false, canStop: false, reason: v.reason };
  const kind = leadMayStop(t, task, merged(channel, task && task.pr));
  const unsaved = kind.may && !kind.keeps && t.task ? mergeHold.unsavedWork(task.worktree || t.cwd) : null;
  if (!kind.may || unsaved) return { safe: true, canStop: false, reason: 'not one the Lead may stop: ' + (unsaved || kind.reason) };
  return { safe: true, canStop: true, reason: kind.why + v.reason };
}

const reviewerOf = (sessions, t, pr) => (pr ? sessions.find((x) => x !== t && !x.exited && samePr(x.reviewOf, pr) && !x.posted) || null : null);

function deskFor(channel, t, task, work, verdict, now, needs) {
  const role = roleOf(t), pr = work.pr || (task && task.pr) || t.pr || t.reviewOf || null;
  const shown = role === 'reviewer' ? (pr && tasks.list(channel).find((x) => samePr(x.pr, pr))) || null : task;
  const lead = terminal.leadOf(channel);
  const pipe = shown && samePr(shown.pr, pr) ? tasks.pipelineOf(shown) : null;
  const reviewer = reviewerOf(terminal.all(channel), t, pr);
  return deskOf({
    t, role, work, now, verdict,
    task: shown && Object.assign({}, shown, { pipeline: pipe }, needs ? needs.get(shown.id) || { needsYou: null, reviewRuns: false } : null),
    pipeline: pipe,
    failed: pipe && pipe.state === 'red' ? ((pipelineModule.of(pr) || {}).failed || []).map((f) => f.name) : [],
    review: pr ? reviewsModule.deskOf(channel, pr) : null,
    reviewing: !!reviewer,
    autopilot: shown ? autopilotModule.deskOf(channel, shown) : null,
    leadMerges: !!(lead && lead.merge),
    merged: !!pr && merged(channel, pr),
    pmIdle: stuck.list(channel).some((i) => i.id === 'idle-pm ' + t.id),
  });
}

function seatOf(t, task) {
  const work = terminal.workOfTerm(t) || {};
  return { name: nameOf(t), named: !!t.who, role: roleOf(t), ticket: work.ticket || (task && task.ticket) || null };
}
function seatsOf(channel) {
  const taskOf = taskFinder(channel);
  return terminal.all(channel).map((t) => seatOf(t, taskOf(t)));
}
function openMenu(t) {
  const m = terminal.menuOf(t);
  return m ? { text: m.text, choices: m.choices, since: new Date(m.since).toISOString() } : null;
}
function rowOf(channel, t, task, now, needs) {
  const work = terminal.workOfTerm(t) || {};
  const verdict = leadVerdict(channel, t, task, now);
  const seat = seatOf(t, task);
  return {
    terminal: t.id, name: seat.name, named: seat.named, seat: t.lead ? 'lead' : t.standing ? 'pm' : t.role === 'manager' ? 'manager' : null,
    role: seat.role, ticket: seat.ticket, title: (task && task.title) || t.title || null,
    pr: work.pr || (task && task.pr) || t.pr || null, state: stateOf(t, now), stuck: t.stuck && t.state === 'idle' ? { minutesAgo: minutes(now - t.stuck.at), why: t.stuck.why } : null, message: t.message || null,
    stuckJobs: stuckJobsOf(t).map((j) => ({ pid: j.pid, command: j.command, minutes: minutes(now - j.since) })),
    reviewWaits: !!work.reviewWaits, minutesSinceHook: t.hooked ? minutes(now - t.lastActAt) : null, safe: verdict.safe, canStop: verdict.canStop, why: verdict.reason,
    menu: openMenu(t),
    desk: deskFor(channel, t, task, work, verdict, now, needs),
    tired: t.lead ? tiredOf(t) : null,
    mergeHold: mergeHoldOf(channel, t, task, now),
    spendCap: roleOf(t) === 'Dev' ? spendCapModule.deskOf(task) : null,
    waitsOn: roleOf(t) === 'Dev' && task ? prWatchModule.lineOf(channel, task, now) : null,
  };
}
function mergeHoldOf(channel, t, task, now) {
  if (roleOf(t) !== 'Dev' || !task || !task.pr || task.state === 'done' || merged(channel, task.pr)) return null;
  const hold = holdOf(task, t, now);
  return hold ? hold.why : null;
}
function endedOf(channel, now) {
  const running = new Set(terminal.all(channel).map((t) => t.id));
  return tasks.list(channel).filter((task) => task.owner && !running.has(task.owner.terminal) && task.pr && task.state !== 'done' && !merged(channel, task.pr)).map((task) => {
    const hold = holdOf(task, null, now);
    return { ticket: task.ticket || null, task: task.id, pr: task.pr, title: task.title || null, mergeHold: hold ? hold.why : null };
  });
}
function taskFinder(channel) {
  const taskList = tasks.list(channel);
  return (t) => (t.task && taskList.find((x) => x.id === t.task)) || taskList.find((x) => x.owner && x.owner.terminal === t.id) || null;
}
function pmOf() {
  const trust = pmTrustModule, at = pmSortModule.nextAt();
  return { trust: trust.level(), trustName: trust.nameOf(trust.level()), sortHours: config.get('pmSortHours'), nextSortAt: at ? new Date(at).toISOString() : null };
}
function floorOf(channel, now) {
  const taskOf = taskFinder(channel), needs = needsYouModule.boardOf(channel, now);
  return pairReviewers(terminal.all(channel).map((t) => rowOf(channel, t, taskOf(t), now, needs)));
}

function pick(channel, who) {
  const want = String(who || '').trim().toLowerCase();
  if (!want) return [null, 400, 'bad_param', 'Say who to stop: the name ticket.ts floor shows, or a task id.'];
  const taskOf = taskFinder(channel);
  const matches = terminal.all(channel).filter((t) => {
    const task = taskOf(t);
    return nameOf(t).toLowerCase() === want || t.id === want || (task && task.id === want);
  });
  if (!matches.length) return [null, 404, 'no_session', 'No running session is called ' + JSON.stringify(String(who).trim()) + '. Run ticket.ts floor for the names.'];
  if (matches.length > 1) return [null, 409, 'ambiguous', matches.length + ' sessions are called ' + JSON.stringify(String(who).trim()) + '. Use a task id, or ask the person which one.'];
  return [matches[0]];
}

function stopOne(channel, who, ctx, now) {
  if (!LEAD_STOPS()) return [403, { ok: false, error: 'lead_stops_off', message: 'The person has not let the Lead stop sessions. They turn it on with Let the Lead stop sessions in Settings. Tell them who could be stopped instead.' }];
  if (!ctx.agent || !ctx.agent.lead || !ctx.agent.board) return [403, { ok: false, error: 'lead_only', message: 'Only a Lead the person let move the board stops sessions this way. The page stops one with Stop this session.' }];
  const [t, status, error, message] = pick(channel, who);
  if (!t) return [status, { ok: false, error, message }];
  const task = taskFinder(channel)(t);
  const verdict = leadVerdict(channel, t, task, now);
  const row = { name: nameOf(t), role: roleOf(t), terminal: t.id, sessionId: t.sessionId, task: task ? task.id : null, pr: (task && task.pr) || t.pr || null };
  if (!verdict.safe) return [409, { ok: false, error: 'not_safe', message: 'Not stopped: ' + verdict.reason + '.', session: row }];
  if (!verdict.canStop) return [403, { ok: false, error: 'not_the_leads', message: 'Not stopped: ' + verdict.reason + '. The Lead stops only an automatic reviewer that has posted, a Dev whose PR merged or whose task is Done, with all its work pushed, or a Dev whose task waits on the person. Leave this one to the person.', session: row }];
  const recent = (stopsAt.get(channel) || []).filter((at) => now - at < HOUR);
  if (recent.length >= STOP_LIMIT()) {
    stopsAt.set(channel, recent);
    return [429, { ok: false, error: 'limit', message: 'The Lead has stopped ' + recent.length + ' sessions in the last hour, the most it may (Lead stops an hour, in Settings). Give the rest to the person.', session: row }];
  }
  stopsAt.set(channel, recent.concat(now));
  terminal.stop(t);
  if (task) { tasks.record(task, { type: 'note', note: 'The Lead stopped its worker: ' + verdict.reason + '.' }); tasks.save(); }
  const named = row.name + ' (' + [row.role, task && 'task ' + task.id, 'session ' + row.sessionId].filter(Boolean).join(', ') + ')';
  ctx.log('The Lead stopped ' + named + ' on ' + channel + ': ' + verdict.reason);
  chat.announce(channel, 'The Lead stopped ' + named + ': ' + verdict.reason + '.', task && task.ticket);
  return [200, { ok: true, stopped: Object.assign(row, { why: verdict.reason }) }];
}

function endJob(channel, body, ctx, now, viaRung?) {
  const stuckJobs = stuckJobsModule;
  const lead = !!ctx.agent;
  if (lead && !viaRung && !LEAD_STOPS()) return [403, { ok: false, error: 'lead_stops_off', message: 'The person has not let the Lead stop sessions, and ending a stuck job is part of it. They turn it on with Let the Lead stop sessions in Settings. Tell them which job is stuck instead.' }];
  if (lead && (!ctx.agent.lead || (!viaRung && !ctx.agent.board))) return [403, { ok: false, error: 'lead_only', message: 'Only a Lead the person let move the board ends a stuck job this way. The page ends one with End it.' }];
  const [t, status, error, message] = lead ? pick(channel, body && body.who) : [terminal.find(channel, String((body && body.who) || ''))];
  if (!t) return [status || 404, { ok: false, error: error || 'no_session', message: message || 'That session is not running.' }];
  const stuck = stuckJobsOf(t);
  const pid = Number.isInteger(body && body.pid) ? body.pid : stuck.length === 1 ? stuck[0].pid : null;
  if (!stuck.length) return [409, { ok: false, error: 'not_stuck', message: 'Nothing ended: ' + nameOf(t) + ' has no stuck job. A job is stuck after 30 minutes with no CPU and no new output.' }];
  if (pid === null) return [400, { ok: false, error: 'bad_param', message: nameOf(t) + ' has ' + stuck.length + ' stuck jobs. Say which one with pid: ' + stuck.map((j) => j.pid).join(', ') + '.' }];
  if (!stuck.some((j) => j.pid === pid)) return [409, { ok: false, error: 'not_stuck', message: 'Nothing ended: process ' + pid + ' is not a stuck job of ' + nameOf(t) + '.' }];
  if (!stuckJobs.endByPerson(channel, t, pid, lead ? 'The Lead' : 'The person', now)) return [409, { ok: false, error: 'host_old', message: 'Nothing ended: the session host does not know this message yet. Stop and start the office to use the new host.' }];
  ctx.log((lead ? 'The Lead' : 'The person') + ' ended stuck job ' + pid + ' of ' + nameOf(t) + ' on ' + channel + '.');
  return [200, { ok: true, ended: { name: nameOf(t), terminal: t.id, pid } }];
}

function moveCopies(channel, body, ctx) {
  const task = tasks.list(channel).find((t) => t.id === String((body && body.task) || ''));
  if (!task || !task.worktree || !fs.existsSync(task.worktree)) return [404, { ok: false, error: 'no_task', message: 'That task has no checkout here.' }];
  const icloudCopies = icloudCopiesModule;
  try {
    const out = icloudCopies.moveAway(task.worktree);
    ctx.log('The person moved ' + out.moved.length + ' iCloud copies out of the checkout of task ' + task.id + ' on ' + channel + ' to ' + out.to + '.');
    return [200, { ok: true, moved: out.moved, to: out.to }];
  } catch (e) { return [500, { ok: false, error: 'not_moved', message: 'Nothing more moved: ' + oneLine(e.message, 200) + '. The copies left stay on Needs you.' }]; }
}

function personStop(channel, body, ctx, now) {
  const taskOf = taskFinder(channel);
  const all = terminal.all(channel).filter((t) => !t.exited && !t.stopped);
  const asked = body && body.all === true ? all : all.filter((t) => t.id === String((body && body.who) || ''));
  if (!(body && body.all === true) && !asked.length) return [404, { ok: false, error: 'no_session', message: 'That session is not running.' }];
  const stopped = [], kept = [];
  for (const t of asked) {
    const task = taskOf(t), v = leadVerdict(channel, t, task, now);
    const row = { name: nameOf(t), role: roleOf(t), terminal: t.id, task: task ? task.id : null };
    if (!v.safe || !v.canStop) { if (!body.all) kept.push(Object.assign(row, { reason: v.reason })); continue; }
    terminal.stop(t);
    if (task) { tasks.record(task, { type: 'note', note: 'You stopped its worker from the Floor: ' + v.reason + '.' }); tasks.save(); }
    ctx.log('The person stopped ' + row.name + ' (' + row.role + ') on ' + channel + ' from the Floor: ' + v.reason);
    stopped.push(Object.assign(row, { why: v.reason }));
  }
  if (kept.length) return [409, { ok: false, error: 'not_safe', message: 'Not stopped: ' + kept[0].reason + '.', kept }];
  return [200, { ok: true, stopped }];
}

function stopForDesk(channel, t, task, by, why, purpose?) {
  terminal.stop(t);
  const what = 'to free a desk' + (purpose ? ' ' + purpose : '');
  if (task) { tasks.record(task, { type: 'note', note: by + ' stopped its worker ' + what + ': ' + why + '.' }); tasks.save(); }
  const row = { t, name: nameOf(t), role: roleOf(t), task: task ? task.id : null, why };
  chat.announce(channel, by + ' stopped ' + row.name + ' (' + row.role + (task ? ', task ' + task.id : '') + ') ' + what + ': ' + why + '.', task && task.ticket);
  return row;
}
function freeDesks(channel, need, now, by, pick) {
  const taskOf = taskFinder(channel);
  const free = terminal.all(channel).filter((t) => !t.exited && !t.stopped)
    .sort((a, b) => (a.lastActAt || 0) - (b.lastActAt || 0));
  const stopped = [];
  for (const t of free) {
    if (stopped.length >= need) break;
    if (t.lead) continue;
    const task = taskOf(t);
    if (!pick(t, task)) continue;
    const v = leadVerdict(channel, t, task, now);
    if (!v.canStop) continue;
    stopped.push(stopForDesk(channel, t, task, by, v.reason));
  }
  return stopped;
}
const unsavedSeen = new Map();
const UNSAVED_KEEP = 10000;
function unsavedLately(dir, now, fresh?) {
  const seen = unsavedSeen.get(dir);
  if (!fresh && seen && now - seen.at < UNSAVED_KEEP) return seen.answer;
  const answer = mergeHold.unsavedWork(dir);
  for (const [d, v] of unsavedSeen) if (now - v.at >= UNSAVED_KEEP) unsavedSeen.delete(d);
  unsavedSeen.set(dir, { at: now, answer });
  return answer;
}
function holdersOf(channel, now, waits) {
  const taskOf = taskFinder(channel);
  return terminal.all(channel).filter((t) => !t.exited && !t.stopped).map((t) => {
    const task = taskOf(t), verdict = stopVerdict(t, task, now, terminal.questionOnScreen(t));
    const c: Record<string, any> = { t, task, verdict, merged: !!task && !!task.pr && merged(channel, task.pr), waits: !!(task && task.pr && waits(task.pr)) };
    if (verdict.safe && t.task && task && (task.state === 'done' || c.merged)) c.unsaved = unsavedLately(task.worktree || t.cwd, now);
    return { name: nameOf(t), role: roleOf(t), task: (task && task.ticket) || t.task || null, why: oneLine(keptFor(c), 160) };
  });
}
function freeForReview(channel, now, waits, purpose) {
  const taskOf = taskFinder(channel);
  const candidates = terminal.all(channel).filter((t) => !t.exited && !t.stopped).map((t) => {
    const task = taskOf(t), verdict = stopVerdict(t, task, now, terminal.questionOnScreen(t));
    if (!verdict.safe) return null;
    const isMerged = !!task && !!task.pr && merged(channel, task.pr);
    const finished = !!(t.task && task && (task.state === 'done' || isMerged));
    const dir = task && (task.worktree || t.cwd);
    return { t, task, verdict, merged: isMerged, finished, dir: finished ? dir : null, unsaved: finished ? unsavedLately(dir, now) : null, fresh: false, waits: !!(task && task.pr && waits(task.pr)) };
  }).filter(Boolean);
  let pick = forReview(candidates);
  while (pick) {
    const c = candidates.find((x) => x.t === pick.t);
    if (!c.finished || c.fresh) break;
    c.fresh = true;
    c.unsaved = unsavedLately(c.task.worktree || c.t.cwd, now, true);
    pick = forReview(candidates);
  }
  return pick ? stopForDesk(channel, pick.t, pick.task, 'The relay', pick.why, purpose) : null;
}

async function handle(req, res, channel, rest, ctx) {
  if (!/^\/floor(\/|$)/.test(rest)) return false;
  const isRead = rest === '/floor' && req.method === 'GET', isStop = rest === '/floor/stop' && req.method === 'POST', isEnd = rest === '/floor/end-job' && req.method === 'POST', isMove = rest === '/floor/move-copies' && req.method === 'POST', isSpend = rest === '/floor/spend-cap' && req.method === 'POST';
  if (!isRead && !isStop && !isEnd && !isMove && !isSpend) { ctx.problem(res, 404, 'not_found', 'Unknown floor route.'); return true; }
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (!terminal.ENABLED) { ctx.problem(res, 404, 'terminal_off', 'The floor needs the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  if (isRead) { ctx.send(res, 200, { ok: true, sessions: floorOf(channel, Date.now()), ended: endedOf(channel, Date.now()), pm: pmOf(), manager: managerWatchModule.seatView(channel, Date.now()), leadEnded: terminal.leadEndedOf(channel), mainRed: mainCi.redOf(channel).map((m) => ({ branch: m.branch, repo: m.name, url: m.run.url || null, says: 'Red: ' + redMain(m) })) }); return true; }
  const body = await ctx.readJson(req);
  if (isSpend) {
    if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person raises a spend cap or keeps a Dev stopped.'); return true; }
    const [code, answer] = spendCapModule.decide(channel, body, ctx);
    ctx.send(res, code, answer);
    return true;
  }
  if (isMove) {
    if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person moves iCloud copies away.'); return true; }
    const [code, answer] = moveCopies(channel, body, ctx);
    ctx.send(res, code, answer);
    return true;
  }
  if (isEnd) { const [code, answer] = endJob(channel, body, ctx, Date.now()); ctx.send(res, code, answer); return true; }
  const [status, out] = ctx.agent ? stopOne(channel, body.who, ctx, Date.now()) : personStop(channel, body, ctx, Date.now());
  ctx.send(res, status, out);
  return true;
}

export { reviewerOf, handle, floorOf, endedOf, seatsOf, personStop, freeDesks, freeForReview, holdersOf, merged, LEAD_STOPS, pick, nameOf, endJob };
