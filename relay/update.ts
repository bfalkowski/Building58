// The Update button: brings merged changes into the relay's own folder. It fetches first and plans
// from what came in. Pages are read from disk on each request, so when only they changed it
// fast-forwards and the page just reloads. When the relay's own files changed, it waits only for what
// a restart still breaks (whoIsBusy), then fast-forwards and restarts the relay at once. Until then the
// folder stays as it was, so the old relay never serves new pages, the global hooks never run new code
// against the old relay, and calling the restart off leaves nothing behind. The sessions keep running
// in the session host, and the new relay takes each one back (relay/sessions.ts). When the session host's own code
// changed, the supervisor hands the sessions to a new host at that restart, and the words it ends with say so, or ask
// for a stop and start when the handoff failed (relay/loaded-once.ts, RELAY_HOST_HANDOFF).
// Just before it exits for the restart it writes the mark a pod's liveness check reads (relay/restart-mark.ts), so Kubernetes does not
// kill the relay in the restart or the rollback after it.
// When it restarts, and when a busy room is forced, is decided in relay/update-plan.ts.
// An Update that waits has a row in the work table (relay/waits.ts, kind update, channel *, look again at the time it restarts anyway), written when it starts to wait and dropped when it restarts, is called off or ends. The job lives in memory, so a restart drops the row at start.
// While it waits, it holds saved messages only for RELAY_UPDATE_HOLD_MS. After Update waits at most, it restarts anyway.
// and #update-hold.
//
// leftOff() is { dir, branch } while Update would refuse the folder with not_main, else null (relay/relay-behind.ts files it for Needs you at once).
//
// After a rollback the folder stays on main, which goes back to the last good commit (relay/rollback.ts), so the next Update
// needs no person. It takes the new main forward, and it never goes to the commit that failed (relay/relay-behind.ts, and the
// steps skip it). It files a ticket for each failed commit (relay/rollback-ticket.ts).
// A commit may fail its check TRIES (2) times, counted in rollback.history. After that Update does not try it, says why in its answer and
// log, and takes a newer main only when that changes a relay file since the blocked commit, at one step, past the merges between
// (relay/update-steps.ts route). relay/rollback-ticket.ts files the ticket and sends the push at the second rollback, not the first.
//
// While RELAY_ROLLBACK=1, it takes main forward one merge at a time instead. A merge that changes no
// relay file goes in at once and is checked on this relay. One that changes relay files restarts the
// relay, and the next relay carries the loop on once the supervisor's check passes (begin, called from
// relay/server.ts). The loop stops at the first failed check, at its limit, or when the person stops it
// between steps (relay/update-steps.ts).
//
// Before it pulls, it type-checks the commit it would pull against that commit's tsc-baseline.json, in a
// worktree, so the folder does not move (relay/typecheck.ts, checkCommit). When the check fails it refuses
// with type_check_failed and the reasons, and the folder and the relay stay as they were. A newer commit
// fetched while an update waits joins it only when it passes the check too; when it fails, the update that
// waits keeps the commit it had and says why. One merge at a time checks each merge before it goes in, and
// stops at the first that fails, so the merges before it stay in. A commit with no tsconfig.json, one that
// changes its lockfile, or a folder with no TypeScript installed, is pulled without the check, and the
// log says so.
//
// It runs git on this computer, so like the terminal it answers only the room page on this machine,
// and only while RELAY_TERMINAL=1.
//
// An Update the relay starts by itself (run: after Autopilot merges, or the main poll in relay/relay-behind.ts), and
// a newer main that would join an Update under way, never pulls a change to the room's setup (relay/setup-files.ts):
// it refuses with needs_person and the files, and the update that waits keeps what it had. Only the person's
// Update (POST /update, which no session token reaches) pulls it, unless a person already chose it: a setup change that
// reached main in a PR a person merged or approved is pulled, and the log says which PR (relay/setup-approval.ts).
// SETUP_GATE=off turns that off. heldOf() is
// the last pull held so, for Needs you, until the relay runs that commit or the person presses Update.
import { execFileSync } from 'child_process';
import path from 'path';
import { noFirstHook } from './first-hook.ts';
import { batchSsh } from './ref-mend.ts';
import * as checkouts from './checkouts.ts';
import { RESTART } from './supervisor.ts';
import { onceWords as onceWordsFor, onceIn, beforeRestart } from './loaded-once.ts';
import * as coo from './coo.ts';
import { oneLine } from './clean.ts';
import * as rollback from './rollback.ts';
import * as steps from './update-steps.ts';
import * as plan from './update-plan.ts';
import { installIfLockChanged } from './install-deps.ts';
import * as typecheck from './typecheck.ts';
import * as setupFiles from './setup-files.ts';
import * as setupApproval from './setup-approval.ts';
import * as config from './config.ts';
import * as workTable from './waits.ts';
import * as updates from './updates.ts';
import * as state from './state.ts';
import * as restartMark from './restart-mark.ts';
import * as files from './store.ts';
import { livenessOf, jobsOf } from './liveness.ts';
import { localOnly } from './local-only.ts';
import * as hooks from './hooks.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import * as huddles from './huddles.ts';
import * as hostLink from './host-link.ts';
import * as rollbackTicketModule from './rollback-ticket.ts';
import * as incidentsModule from './incidents.ts';
import crypto from 'crypto';

const onceWords = (files) => onceWordsFor(files, process.env.RELAY_HOST_HANDOFF);
const planWords = (files) => onceWordsFor(files, beforeRestart(process.env.RELAY_HOST_HANDOFF));
const noteForCoo = (channel, kind, detail) => { if (channel) coo.noteEvent(channel, kind, detail); };

const DIR = path.resolve(process.env.RELAY_UPDATE_DIR || path.join(import.meta.dirname, '..'));
const BRANCH = 'main';
const pull = async () => ({ timeout: 60000, env: await batchSsh(DIR, process.env) });
const SUPERVISED = process.env.RELAY_SUPERVISED === '1';
const STEPPING = () => SUPERVISED && rollback.ON();

const RUN = crypto.randomBytes(6).toString('hex');
let LOADED = null;
try { LOADED = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { /* not a git folder: Update says so when pressed */ }
function rolledBack() { const r = rollback.read().rollback; return r && LOADED && (r.running === LOADED || r.running === rollback.head()) ? r : null; }
const FORCED_FILE = state.file('update-forced.json');
const TOOL_WAIT_MS = () => (Number(process.env.RELAY_UPDATE_TOOL_WAIT_MS) >= 1 ? Number(process.env.RELAY_UPDATE_TOOL_WAIT_MS) : 60000);
const TOOL_STALE_MS = 10 * 60 * 1000;
const lastForced = () => Date.parse(files.load(FORCED_FILE, {}, files.isRecord).at) || 0;
const WAIT_LIMIT = () => config.get('updateWaitMinutes') * 60 * 1000;
const FORCED_EVERY = () => config.get('updateForcedMinutes') * 60 * 1000;
const forceAt = (waitSince) => plan.forceAt(waitSince, WAIT_LIMIT(), lastForced(), FORCED_EVERY());
const toolOpen = () => terminal.everyone().some((t) => t.toolAt && Date.now() - t.toolAt < TOOL_STALE_MS);
const minutesOf = (ms) => Math.max(0, Math.round(ms / 60000));
const logUpdate = (info) => updates.note(DIR, info);
const refusedAt = (startedAt, from?, to?) => logUpdate({ startedAt, from, to, result: 'refused' });
let job = null;
workTable.release('*', 'update', 'update');
let pulling = false;
let HOME_CTX = null;
let lastNote = null, noteAt = null;
let lastReloads = 0;
const HOLD = () => config.get('updateHoldMinutes') * 60 * 1000;
hooks.updateHold({
  updating: () => !!job,
  restarting: () => !!job && job.state === 'restarting',
  holding: () => !!job && (job.state === 'restarting' || Date.now() - Date.parse(job.startedAt) < HOLD())
});

const isRelayFile = (f) => f.startsWith('relay/') && !f.startsWith('relay/test/');
const JOB_LIMIT = () => config.get('autopilotStallMinutes') * 60 * 1000;
const jobWaited = (t) => { const j = livenessOf(t, Date.now()).state === 'job' && jobsOf(t); return !!j && Date.now() - (j.since || Date.now()) < JOB_LIMIT(); };

const ENTER_COUNTS = 5000;
const PRINTS = 5000;
const answered = (t) => t.answeredAt >= (t.waitingAt || 0) && Date.now() - Math.max(t.answeredAt, t.lastOutAt || 0) < PRINTS;
function whoIsBusy() {
  const refreshing = terminal.everyone().filter((t) => t.refresh).map((t) => ({ terminal: t.id, title: 'The Lead', why: 'refreshing' }));
  const out = refreshing.concat(terminal.everyone().filter((t) => !t.refresh).map((t) => {
    const why = t.typingFirst ? 'the relay is typing its first prompt' : t.state === 'working' ? 'in a turn' : t.state === 'waiting' ? (answered(t) ? 'answered its question, so it is in a turn' : null)
      : Date.now() - (t.lastEnterAt || 0) < ENTER_COUNTS ? 'just sent a prompt' : t.drafting ? 'has text in its prompt'
        : noFirstHook(t, Date.now()) ? 'stuck before its first turn: it has sent no hook since it started'
          : t.spoke && !t.hooked ? 'no hooks reach the relay from it, so it may be in a turn' : null;
    return why && { terminal: t.id, title: t.title || path.basename(t.cwd), why };
  }).filter(Boolean));
  for (const t of terminal.everyone()) if (t.posted && !out.some((w) => w.terminal === t.id)) out.push({ terminal: t.id, title: t.title || 'A reviewer', why: 'has posted its review and is about to leave' });
  if (tasks.busy()) out.push({ terminal: null, title: 'A new task', why: 'starting' });
  if (huddles.busy()) out.push({ terminal: null, title: 'A huddle', why: 'waiting for answers' });
  if (checkouts.busy()) out.push({ terminal: null, title: 'A new checkout', why: 'being made' });
  for (const t of terminal.everyone()) if (jobWaited(t) && !out.some((w) => w.terminal === t.id)) out.push({ terminal: t.id, title: t.title || path.basename(t.cwd), why: 'running a job' });
  return out;
}
function view() {
  if (!job) return null;
  const waiting = job.state === 'waiting';
  const v: Record<string, any> = { state: job.state, from: job.from, to: job.to, files: job.files, startedAt: job.startedAt, waitingOn: waiting ? whoIsBusy() : [] };
  if (waiting && job.waitSince) Object.assign(v, { waitedMinutes: minutesOf(Date.now() - job.waitSince), restartsAnywayAt: new Date(forceAt(job.waitSince)).toISOString() });
  if (job.steps) {
    const s = job.steps[Math.min(job.at, job.steps.length - 1)];
    v.step = { at: Math.min(job.at + 1, job.steps.length), of: job.steps.length, sha: s.sha, pr: s.pr, name: steps.name(s), later: job.later, reloads: job.reloads, stopping: !!job.stop };
  }
  return v;
}
const note = (ctx, text, channel, kind) => { lastNote = text; noteAt = Date.now(); ctx.log(text); if (kind) noteForCoo(channel, kind, text); };

async function movedPast(back) {
  try { await tasks.git(DIR, ['fetch', '--quiet'], await pull()); } catch (e) { return false; }
  const to = await tasks.git(DIR, ['rev-parse', '--verify', '--quiet', BRANCH + '@{upstream}']).catch(() => '');
  return !!to && to !== back.failed && tasks.git(DIR, ['merge-base', '--is-ancestor', back.failed, to]).then(() => true, () => false);
}

type Reply = any[];

async function leftOff() {
  const r = await refusal().catch(() => null);
  if (!r || r[1].error !== 'not_main') return null;
  return { dir: DIR, branch: await tasks.git(DIR, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '') };
}

async function refusal(): Promise<Reply | null> {
  const branch = await tasks.git(DIR, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '');
  const back = branch ? null : rolledBack();
  if (branch !== BRANCH && !(back && await movedPast(back))) {
    const why = back ? ' It went back to ' + back.running.slice(0, 7) + ' when ' + back.failed.slice(0, 7) + ' failed its check. Fix main first.' : '';
    return [409, { ok: false, error: 'not_main', rollback: back, message: 'The relay\'s folder ' + DIR + ' is ' + (branch ? 'on ' + branch : 'not on a branch') + ', not ' + BRANCH + ', so Update will not pull there.' + why + ' Check out ' + BRANCH + ' in that folder first.' }];
  }
  const changed = await tasks.git(DIR, ['diff', '--name-only', 'HEAD']);
  if (changed) {
    const files = changed.split('\n');
    return [409, { ok: false, error: 'local_changes', files, message: 'The relay\'s folder ' + DIR + ' has local changes, so Update will not pull there: ' + files.join(', ') + '. Commit them or put them away first.' }];
  }
  return null;
}

async function fetchMain(): Promise<any> {
  try { await tasks.git(DIR, ['fetch', '--quiet'], await pull()); } catch (e) {
    return { refused: [409, { ok: false, error: 'pull_failed', message: 'git fetch in ' + DIR + ' failed: ' + e.message }] };
  }
  const to = await tasks.git(DIR, ['rev-parse', '--verify', '--quiet', BRANCH + '@{upstream}']).catch(() => '');
  if (!to) return { refused: [409, { ok: false, error: 'pull_failed', message: BRANCH + ' in ' + DIR + ' has no upstream branch, so Update has nothing to pull. Set one with git branch -u.' }] };
  const head = await tasks.git(DIR, ['rev-parse', 'HEAD']);
  const ff = await tasks.git(DIR, ['merge-base', '--is-ancestor', head, to]).then(() => true, () => false);
  if (!ff) return { refused: [409, { ok: false, error: 'pull_failed', message: BRANCH + ' in ' + DIR + ' has commits its upstream does not, so it cannot fast-forward. Sort it out by hand. Update never merges.' }] };
  return { from: head, to };
}
async function fastForward(to) {
  const refused = await refusal();
  if (refused) throw new Error(refused[1].message);
  const before = await tasks.git(DIR, ['rev-parse', 'HEAD']);
  if (await tasks.git(DIR, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')) await tasks.git(DIR, ['merge', '--ff-only', '--quiet', to], { timeout: 60000 });
  else {
    const ahead = (from) => tasks.git(DIR, ['merge-base', '--is-ancestor', from, to]).then(() => true, () => false);
    if (!(await ahead('HEAD') && await ahead(BRANCH))) throw new Error('The folder is off ' + BRANCH + ' after a rollback, and ' + to.slice(0, 7) + ' is not ahead of both it and ' + BRANCH + ', so it cannot go back to ' + BRANCH + ' without losing commits.');
    await tasks.git(DIR, ['-c', 'advice.detachedHead=false', 'checkout', '-q', '-B', BRANCH, to]);
  }
  try { await installIfLockChanged(DIR, before, to); } catch (e) { e.moved = true; throw e; }
}

const whyOnly = (message) => message.replace(/ The relay's folder is as it was\.$/, '');
async function typeRefusal(to, ctx) {
  let found;
  try { found = await typecheck.checkCommit(DIR, to); } catch (e) {
    return { ok: false, error: 'type_check_failed', problems: [], message: 'Update could not type-check ' + to.slice(0, 7) + ', so it will not pull it: ' + oneLine(e.message, 300) + ' The relay\'s folder is as it was.' };
  }
  if (found.skipped) { ctx.log('Update: no type check, since ' + found.skipped); return null; }
  if (!found.problems.length) return null;
  const more = found.problems.length > 3 ? '; and ' + (found.problems.length - 3) + ' more' : '';
  return { ok: false, error: 'type_check_failed', problems: found.problems.slice(0, 20).map((p) => oneLine(p, 300)), message: 'Update will not pull ' + to.slice(0, 7) + ', since it fails the type check (relay/typecheck.ts): ' + oneLine(found.problems.slice(0, 3).join('; '), 600) + more + '. Fix main first. The relay\'s folder is as it was.' };
}

function restartWhenQuiet(ctx, channel) {
  clearInterval(job.timer);
  job.waitSince = job.waitSince || Date.now(); job.stepWaitSince = job.stepWaitSince || Date.now(); job.forcing = 0; job.fetching = false;
  workTable.hold('*', { kind: 'update', id: 'update' }, 'waiting', 'update-wait', 'The Update waits for a quiet moment, with no session in a turn, to restart the relay on ' + String(job.next || job.to).slice(0, 7) + '.', { at: job.waitSince, lookAt: forceAt(job.waitSince) });
  job.timer = setInterval(() => {
    if (!job || job.state !== 'waiting' || pulling || job.fetching) return;
    const d = plan.tick({ now: Date.now(), busy: whoIsBusy().length, waitSince: job.waitSince, waitLimitMs: WAIT_LIMIT(), lastForcedAt: lastForced(), forcedEveryMs: FORCED_EVERY(), forcing: job.forcing, toolOpen: toolOpen(), toolWaitMs: TOOL_WAIT_MS() });
    if (d.forcing) job.forcing = d.forcing;
    if (d.act === 'wait') return;
    if (!d.forced) return restartNow(ctx, channel, false);
    job.fetching = true;
    run(ctx).then((r) => (r[0] === 200 ? '' : oneLine(r[1].message, 300)), (e) => oneLine(e.message, 300)).then((refusedWhy) => {
      if (!job) return;
      job.fetching = false;
      job.staleWhy = refusedWhy;
      if (job.state === 'waiting') restartNow(ctx, channel, true);
    });
  }, 500);
}
const stopWaiting = () => { workTable.release('*', 'update', 'update'); };
function restartNow(ctx, channel, forced) {
  clearInterval(job.timer);
  stopWaiting();
  job.state = 'restarting';
  const to = job.next || job.to;
  const waited = Date.now() - job.waitSince;
  const stale = forced && job.staleWhy ? ' It could not fetch the newest commit first (' + job.staleWhy + '), so origin\'s main may be newer. The next update picks up the rest.' : '';
  ctx.log((forced ? 'The update has waited ' + minutesOf(waited) + ' minutes, so it restarts the relay anyway to run ' : 'Restarting the relay to run ') + to.slice(0, 7) + (job.steps ? ', ' + stepWords() : '') + '. Every session keeps running, and the new relay takes it back.' + stale);
  setTimeout(async () => {
    const busy = forced ? [] : whoIsBusy();
    if (busy.length) {
      const who = busy.map((w) => w.title + ' (' + w.why + ')').join(', ');
      if (job.steps) return endLoop(ctx, stoppedBefore('the restart was called off, since ' + who + ' started just before it.'), 'update_called_off');
      note(ctx, 'The restart was called off, since ' + who + ' started just before it. The relay\'s folder is as it was. The update waits for the next quiet moment, and its limit still counts from when it first waited.', channel, 'update_called_off');
      job.state = 'waiting';
      return restartWhenQuiet(ctx, channel);
    }
    try { await fastForward(to); } catch (e) {
      await refusedAt(job.steps ? job.stepStartedAt : Date.parse(job.startedAt), job.steps ? stepFrom() : job.from, to);
      if (job.steps) return endLoop(ctx, stoppedBefore('the relay\'s folder could not fast-forward to ' + to.slice(0, 7) + ': ' + e.message), 'update_failed');
      note(ctx, 'The restart was called off, since the relay\'s folder could not fast-forward to ' + to.slice(0, 7) + ': ' + e.message + (e.moved ? ' The folder is now on ' + to.slice(0, 7) + ' and the relay was not restarted. Run bun install there by hand, then press Update.' : ' The folder is as it was.'), channel, 'update_failed');
      job = null; return;
    }
    if (forced) {
      const text = 'Forced restart after ' + minutesOf(waited) + ' minutes of waiting, to run ' + to.slice(0, 7) + '. Sessions in a turn: ' + terminal.everyone().filter((t) => t.state === 'working').length + '.' + stale;
      noteForCoo(job.channel || channel, 'update_forced', text);
      try { files.save(FORCED_FILE, { at: new Date().toISOString(), to, waitedMs: waited }, { compact: true }); } catch (e) { ctx.log('Could not save the time of the forced restart: ' + e.message); }
    }
    if (job.steps) saveLoop(ctx);
    else await logUpdate({ startedAt: Date.parse(job.startedAt), from: job.from, to, waitedMs: waited, result: 'done' });
    const unmarked = restartMark.set(); if (unmarked) ctx.log('Could not mark the restart for the pod health check: ' + unmarked);
    terminal.close(); process.exit(RESTART);
  }, 300);
}

async function update(body, ctx, channel?, auto?): Promise<Reply> {
  if (body.cancel) {
    if (job && job.steps) {
      if (job.state === 'waiting') endLoop(ctx, stoppedBefore('you stopped it.'), null);
      else if (job.state !== 'restarting' && !job.stop) { job.stop = true; ctx.log('Update stops after ' + stepWords() + ', as asked.'); }
      return [200, { ok: true, update: view() }];
    }
    if (job && job.state === 'waiting') {
      clearInterval(job.timer); job = null; stopWaiting();
      note(ctx, 'The restart was called off. Nothing was pulled, so the relay\'s folder is as it was. Press Update again to wait for the next quiet moment.', channel, null);
    }
    return [200, { ok: true, update: view() }];
  }
  if (job || pulling) return [409, { ok: false, error: 'updating', message: 'An update is already under way.', update: view() }];
  pulling = true;
  try { return await pullAndPlan(ctx, channel, auto); } finally { pulling = false; }
}
let lastHeld = null;
const heldOf = () => (lastHeld && LOADED !== lastHeld.to ? lastHeld : null);
const hold = (held, from, to) => { lastHeld = { from, to, files: held, at: new Date().toISOString() }; };
async function setupHeld(bases, to, ctx) {
  if (!setupFiles.gated()) return [];
  const held = new Set<string>();
  for (const a of [...new Set<string>(bases.filter(Boolean))]) {
    if (a === to) continue;
    const names = await tasks.git(DIR, ['diff', '--name-only', a, to]).then((out) => out.split('\n').filter(Boolean), () => null);
    if (!names) { held.add('the files of ' + a.slice(0, 7) + '..' + to.slice(0, 7) + ', which git could not list'); continue; }
    const files = setupFiles.touches(names) as string[];
    if (!files.length) continue;
    const verdict = await setupApproval.judge(DIR, a, to, files);
    for (const f of verdict.held) held.add(f);
    for (const x of verdict.approved) ctx.log('Update: ' + x.file + ' changed in PR #' + x.pr + ', which ' + x.by + ' ' + x.how + ', so the update pulls it.');
  }
  return [...held];
}
const heldWords = (held, to) => 'Main at ' + to.slice(0, 7) + ' changes the room\'s setup (' + setupFiles.listed(held) + '), so the relay does not pull it by itself. Read the merges, then press Update.';
async function pullAndPlan(ctx, channel, auto?) {
  lastNote = null; noteAt = null;
  const startedAt = Date.now();
  const refused = await refusal();
  if (refused) { await refusedAt(startedAt); return refused; }
  const fetched = await fetchMain();
  if (fetched.refused) { await refusedAt(startedAt); noteForCoo(channel, 'update_failed', fetched.refused[1].message); return fetched.refused; }
  const { from, to } = fetched;
  const diff = async (a) => (a === to ? [] : (await tasks.git(DIR, ['diff', '--name-only', a, to])).split('\n').filter(Boolean));
  const files = await diff(from);
  const sinceRun = LOADED ? await diff(LOADED).catch(() => files) : files;
  const relayFiles = sinceRun.filter(isRelayFile);
  if (from === to && !relayFiles.length) return [200, { ok: true, changed: false, message: 'Already up to date.' }];
  const held = auto ? await setupHeld([from, LOADED], to, ctx) : [];
  if (!auto) lastHeld = null;
  if (held.length) {
    await refusedAt(startedAt, from, to);
    hold(held, from, to);
    const message = heldWords(held, to);
    ctx.log('Update: ' + message);
    return [409, { ok: false, error: 'needs_person', files: held, from, to, message }];
  }
  const fetchedWords = from === to ? 'Nothing new to pull, but this relay runs older code than ' + to.slice(0, 7) + '.' : 'Fetched ' + from.slice(0, 7) + '..' + to.slice(0, 7) + '.';
  ctx.log('Update: ' + fetchedWords + ' ' + files.length + ' files changed, ' + relayFiles.length + ' relay files differ from the code this relay runs.');
  const pullNow = async () => {
    try { await fastForward(to); } catch (e) {
      noteForCoo(channel, 'update_failed', 'git merge --ff-only failed: ' + e.message);
      await refusedAt(startedAt, from, to);
      return [409, { ok: false, error: 'pull_failed', message: 'Could not fast-forward ' + DIR + ' to ' + to.slice(0, 7) + ': ' + e.message }];
    }
    await logUpdate({ startedAt, from, to, result: 'done' });
    return null;
  };
  const pulled = from === to ? fetchedWords : 'Pulled ' + from.slice(0, 7) + '..' + to.slice(0, 7) + '.';
  if (STEPPING() && from !== to) return startLoop(ctx, channel, from, to, files, relayFiles);
  const typed = await typeRefusal(to, ctx);
  if (typed) { await refusedAt(startedAt, from, to); noteForCoo(channel, 'update_failed', typed.message); return [409, typed]; }
  if (!relayFiles.length) return (await pullNow()) || [200, { ok: true, changed: true, from, to, files, reload: true, message: pulled + ' Only page files changed, so the page reloads.' }];
  const onceNote = planWords(onceIn(relayFiles));
  if (!SUPERVISED) {
    const failed = await pullNow();
    if (failed) return failed;
    return [200, { ok: true, changed: true, from, to, files, restart: false, message: pulled + ' The relay\'s own files changed, but this relay cannot restart itself. Stop it and start it again; every session comes back.' }];
  }
  job = { state: 'waiting', from, to, files: relayFiles, startedAt: new Date().toISOString(), timer: null };
  restartWhenQuiet(ctx, channel);
  return [202, { ok: true, changed: true, from, to, files, restart: true, run: RUN, message: fetchedWords + ' The relay pulls it and restarts once no session is in a turn. A session at a question stays at it. Until then the folder is as it was. Every session keeps running through it.' + onceNote, update: view() }];
}

async function handle(req, res, channel, rest, ctx) {
  if (rest !== '/update') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (!terminal.ENABLED) { ctx.problem(res, 404, 'terminal_off', 'Update needs the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  let out;
  if (req.method === 'GET') out = [200, { ok: true, dir: DIR, branch: BRANCH, run: RUN, update: view(), note: lastNote, noteAt, reloads: lastReloads, steps: STEPPING(), rollback: rolledBack(), host: hostLink.gapWords() }];
  else if (req.method === 'POST') out = await update(await ctx.readJson(req), ctx, channel);
  if (!out) { ctx.problem(res, 404, 'not_found', 'Unknown update route.'); return true; }
  ctx.send(res, out[0], out[1]);
  return true;
}

const run = (ctx) => (pulling ? Promise.resolve([200, { ok: true, changed: false, message: 'A pull is already under way, and it gets this merge too.' }])
  : job && job.steps && job.state !== 'restarting' ? pullMoreSteps(ctx) : job && job.state === 'waiting' ? pullMore(ctx) : update({}, ctx, undefined, true));
const calledOffAsFetched = () => [200, { ok: true, changed: false, restart: false, message: 'The restart was called off as it fetched, so nothing was pulled. Press Update to pull the new code.' }];
async function pullMore(ctx): Promise<Reply> {
  pulling = true;
  try {
    const refused = await refusal();
    if (refused) return refused;
    const fetched = await fetchMain();
    if (fetched.refused) return fetched.refused;
    const { to } = fetched;
    if (!job) return calledOffAsFetched();
    const from = job.to;
    if (from === to) return [200, { ok: true, changed: false, restart: true, message: 'Already up to date.' }];
    const words = 'Fetched ' + from.slice(0, 7) + '..' + to.slice(0, 7) + '.';
    const files = job.files;
    const held = await setupHeld([from], to, ctx);
    if (!job) return calledOffAsFetched();
    if (held.length) {
      hold(held, from, to);
      const kept = heldWords(held, to) + ' The update that waits keeps ' + from.slice(0, 7) + '.';
      ctx.log('Update: ' + kept);
      return [409, { ok: false, error: 'needs_person', files: held, from, to, message: kept, update: view() }];
    }
    const relayFiles = LOADED ? await tasks.git(DIR, ['diff', '--name-only', LOADED, to]).then((out) => out.split('\n').filter(isRelayFile), () => files) : files;
    if (!job) return calledOffAsFetched();
    const typed = await typeRefusal(to, ctx);
    if (!job) return calledOffAsFetched();
    if (typed) {
      const kept = whyOnly(typed.message) + ' The update that waits keeps ' + from.slice(0, 7) + '.';
      ctx.log('Update: ' + kept);
      return [409, Object.assign({}, typed, { message: kept, update: view() })];
    }
    job.to = to; job.files = relayFiles;
    ctx.log('Update: fetched ' + from.slice(0, 7) + '..' + to.slice(0, 7) + ' into the update that waits. The restart pulls and runs ' + to.slice(0, 7) + '.');
    return [200, { ok: true, changed: true, from, to, restart: true, message: words + ' It goes into the update that waits.', update: view() }];
  } finally { pulling = false; }
}
const updating = () => !!job || pulling;
const restarting = () => !!job && job.state === 'restarting';
const waiting = () => !!job && !job.steps && (job.state === 'waiting' || job.state === 'restarting');

const stepFrom = () => (job.at ? job.steps[job.at - 1].sha : job.from);
const stepWords = () => (job.at + 1) + ' of ' + job.steps.length + ', ' + steps.name(job.steps[job.at]);
const waits = (n) => (n > 1 ? ' wait' : ' waits');
function whereItStands(i, pass) {
  const done = job.steps.slice(0, i), wait = job.steps.slice(pass ? i : i + 1);
  const waitWords = (wait.length ? steps.names(wait) : '') + (job.later ? (wait.length ? ' and ' : '') + job.later + ' more' : '');
  return (done.length ? ' ' + steps.names(done) + (done.length > 1 ? ' are' : ' is') + ' in.' : '')
    + (wait.length || job.later ? ' ' + waitWords + waits(wait.length + job.later) + ' for the next Update.' : '');
}
const stoppedBefore = (why) => 'Update stopped at ' + stepWords() + ', before its restart: ' + why + whereItStands(job.at, true) + ' The relay\'s folder stays on ' + (job.at ? job.steps[job.at - 1].sha : job.from).slice(0, 7) + ', the commit before it.';
function endLoop(ctx, text, kind) {
  if (!job) return;
  clearInterval(job.timer);
  steps.clear();
  lastReloads = job.reloads || 0;
  const channel = job.channel, once = job.once;
  job = null; stopWaiting();
  note(ctx, text + onceWords(once), channel, kind);
}
function saveLoop(ctx) {
  job.onceBefore = job.once || [];
  job.once = [...new Set(job.onceBefore.concat(onceIn(job.files)))];
  try {
    steps.write({ stepFrom: stepFrom(), stepStartedAt: job.stepStartedAt, waitedMs: Date.now() - (job.stepWaitSince || Date.now()), dir: DIR, channel: job.channel || null, from: job.from, to: job.to, steps: job.steps, at: job.at, later: job.later, once: job.once, onceBefore: job.onceBefore, startedAt: job.startedAt, restartAt: new Date().toISOString() });
  } catch (e) { ctx.log('Could not save the Update loop, so it ends with this step: ' + e.message); }
}
const stepFailed = (ctx) => (e) => endLoop(ctx, 'Update stopped at ' + stepWords() + ': ' + e.message, 'update_failed');

async function startLoop(ctx, channel, from, to, files, relayFiles) {
  let all;
  try { all = await steps.list(DIR, from, to); } catch (e) { return [409, { ok: false, error: 'pull_failed', message: 'Could not list the merges ' + from.slice(0, 7) + '..' + to.slice(0, 7) + ': ' + e.message }]; }
  const routed = steps.route(all, rollback.history());
  let skipped = '';
  if (routed.blocked) {
    const head = routed.take[0];
    const newer = head && (await tasks.git(DIR, ['diff', '--name-only', routed.blocked.sha, head.sha]).catch(() => '')).split('\n').some(isRelayFile);
    if (!newer) { const message = steps.blockedWords(routed.blocked, !!head); ctx.log('Update: ' + message); return [409, { ok: false, error: 'pull_failed', message }]; }
    skipped = ' ' + steps.name(routed.blocked) + ' failed its check ' + steps.TRIES + ' times, so Update goes past it to ' + steps.name(head) + '.';
  }
  all = routed.take;
  const now = all.slice(0, steps.LIMIT());
  job = { state: 'stepping', from, to: now[now.length - 1].sha, files: [], steps: now, at: 0, later: all.length - now.length, reloads: 0, stop: false, once: [], channel: channel || null, startedAt: new Date().toISOString(), timer: null, next: null };
  const words = 'Fetched ' + from.slice(0, 7) + '..' + to.slice(0, 7) + ':' + skipped + ' ' + all.length + (all.length === 1 ? ' merge' : ' merges') + (job.later ? ', ' + now.length + ' of them in this run' : '') + '. Update takes them one at a time, oldest first: ' + steps.names(now) + '.';
  ctx.log('Update: ' + words);
  nextStep(ctx).catch(stepFailed(ctx));
  return [202, { ok: true, changed: true, from, to, files, restart: true, run: RUN, message: words + ' Each one that changes the relay restarts it, and the next goes in only once the new relay passes its check.' + planWords(onceIn(relayFiles)), update: view() }];
}

async function nextStep(ctx) {
  if (!job) return;
  const all = job.steps.length;
  if (job.stop) return endLoop(ctx, 'Update stopped after ' + job.at + ' of ' + all + ', as asked.' + whereItStands(job.at, true), null);
  if (job.at >= all) return endLoop(ctx, 'Update is done: ' + all + (all === 1 ? ' merge' : ' merges') + ' in, one at a time, and each passed its check.' + (job.later ? ' ' + job.later + ' more' + waits(job.later) + ' for the next Update.' : ''), null);
  const step = job.steps[job.at];
  job.next = step.sha; job.state = 'stepping'; job.stepStartedAt = Date.now(); job.stepWaitSince = null;
  const typed = await typeRefusal(step.sha, ctx);
  if (!job) return;
  if (typed) { await refusedAt(job.stepStartedAt, stepFrom(), step.sha); return endLoop(ctx, stoppedBefore(whyOnly(typed.message)), 'update_failed'); }
  const relayFiles = LOADED ? (await tasks.git(DIR, ['diff', '--name-only', LOADED, step.sha])).split('\n').filter(isRelayFile) : null;
  if (!job) return;
  if (relayFiles && !relayFiles.length) return pageStep(ctx, step);
  job.state = 'waiting'; job.files = relayFiles || [];
  ctx.log('Update: ' + stepWords() + ' changes relay files, so the relay restarts on it once no session is in a turn.' + planWords(onceIn(job.files)));
  restartWhenQuiet(ctx, job.channel);
}

async function pageStep(ctx, step) {
  ctx.log('Update: ' + stepWords() + ' changes no relay file, so it goes in with no restart.');
  try { await fastForward(step.sha); } catch (e) { await refusedAt(job.stepStartedAt, stepFrom(), step.sha); return endLoop(ctx, stoppedBefore('the relay\'s folder could not fast-forward to ' + step.sha.slice(0, 7) + ': ' + e.message), 'update_failed'); }
  if (!job) return;
  job.reloads++;
  const r = await pageCheck(ctx.port);
  if (!job) return;
  if (!r.ok) {
    const prev = job.at ? job.steps[job.at - 1].sha : job.from;
    let back = 'Update went back to ' + prev.slice(0, 7) + ', so only that merge is out.';
    try { await rollback.checkoutAndInstall(prev, step.sha, r.why); } catch (e) {
      if (e.moved) back = 'Update went back to ' + prev.slice(0, 7) + ', but its packages do not match: ' + e.message + ' Run bun install in the relay\'s folder.';
      else back = 'Update could not go back to ' + prev.slice(0, 7) + ', so the folder is on ' + step.sha.slice(0, 7) + ': ' + e.message;
    }
    await logUpdate({ startedAt: job.stepStartedAt, from: prev, to: step.sha, result: 'rolled_back' });
    fileRollbackTicket();
    return endLoop(ctx, 'Update stopped at ' + stepWords() + ' (' + step.sha.slice(0, 7) + '): it failed its check, since ' + r.why + '. ' + back + whereItStands(job.at, false) + ' Fix it on main. Once main moves past it, Update takes the new main by itself.', 'update_failed');
  }
  rollback.passed(step.sha);
  await logUpdate({ startedAt: job.stepStartedAt, from: stepFrom(), to: step.sha, result: 'done' });
  job.at++;
  return nextStep(ctx);
}

async function pageCheck(port) {
  const base = 'http://' + rollback.host() + ':' + port, end = Date.now() + 15000;
  let why = 'it did not answer /health';
  while (Date.now() < end) {
    try {
      const h = await fetch(base + '/health', { signal: AbortSignal.timeout(3000) });
      if (!h.ok) why = '/health answered ' + h.status;
      else {
        const page = await fetch(base + '/office/', { signal: AbortSignal.timeout(3000) });
        const text = await page.text();
        if (page.ok && /<html/i.test(text)) return { ok: true };
        why = 'it answered /health but not the room page (' + page.status + ')';
      }
    } catch (e) { why = 'it did not answer: ' + e.message; }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { ok: false, why };
}

function fileRollbackTicket() {
  const back = rolledBack();
  if (back) rollbackTicketModule.look(DIR, Object.assign({}, back, { tries: steps.strikes(rollback.history(), back.failed) }));
}

function noteRolledBack() {
  const back = rolledBack();
  if (!back) return;
  fileRollbackTicket();
  incidentsModule.reportAll({ kind: 'rollback', id: back.failed, commit: back.failed, pr: updates.prOf(back.failed), why: back.why, since: back.at });
}

function begin(ctx) {
  HOME_CTX = ctx;
  noteRolledBack();
  const loop = steps.read(DIR);
  if (!loop) return;
  if (!STEPPING()) { steps.clear(); note(ctx, 'An Update going through merges one at a time ended, since this relay runs without RELAY_ROLLBACK=1.', loop.channel, null); return; }
  const back = rollback.read().rollback;
  const r = steps.resume(loop, { loaded: LOADED, back: back && Date.parse(back.at) >= Date.parse(loop.restartAt) ? back : null, now: Date.now() });
  job = Object.assign({}, loop, { state: 'checking', files: [], reloads: 0, stop: false, timer: null, next: loop.steps[loop.at] && loop.steps[loop.at].sha });
  if (r.go === 'drop') { job.once = []; endLoop(ctx, 'An Update going through merges one at a time ended, since ' + r.why + '.', null); return; }
  if (r.go === 'failed') {
    job.once = loop.onceBefore || [];
    logUpdate({ startedAt: loop.stepStartedAt, from: loop.stepFrom, to: r.step.sha, waitedMs: loop.waitedMs, result: 'rolled_back' });
    endLoop(ctx, 'Update stopped at ' + stepWords() + ' (' + r.step.sha.slice(0, 7) + '): the new relay failed its check, since ' + r.why + '. Update went back to ' + String(back.running).slice(0, 7) + ', so only that merge is out.' + whereItStands(job.at, false) + ' Fix it on main. Once main moves past it, Update takes the new main by itself.', 'update_failed');
    return;
  }
  job.once = loop.once || [];
  ctx.log('Update: ' + stepWords() + ' is in. Waiting for the supervisor\'s check of this relay before the next step.');
  const within = rollback.WITHIN() + 30000, end = Date.now() + within;
  job.timer = setInterval(() => {
    if (!job || job.state !== 'checking') return;
    const g = rollback.read();
    if (g.commit === LOADED && Date.parse(g.at) >= Date.parse(loop.restartAt)) {
      clearInterval(job.timer); steps.clear();
      ctx.log('Update: ' + stepWords() + ' passed its check.');
      logUpdate({ startedAt: loop.stepStartedAt, from: loop.stepFrom, to: loop.steps[loop.at].sha, waitedMs: loop.waitedMs, result: 'done' });
      job.at++;
      nextStep(ctx).catch(stepFailed(ctx));
    } else if (Date.now() > end) {
      endLoop(ctx, 'Update stopped at ' + stepWords() + ': the new relay did not pass its check within ' + Math.round(within / 1000) + ' seconds after it took its sessions back, and did not roll back. The terminal where the relay runs says why.' + whereItStands(job.at, false), 'update_failed');
    }
  }, 500);
}

async function pullMoreSteps(ctx): Promise<Reply> {
  pulling = true;
  try {
    const refused = await refusal();
    if (refused) return refused;
    const fetched = await fetchMain();
    if (fetched.refused) return fetched.refused;
    if (!job || !job.steps) return calledOffAsFetched();
    const more = await steps.list(DIR, job.to, fetched.to);
    if (!job || !job.steps) return calledOffAsFetched();
    if (!more.length) return [200, { ok: true, changed: false, restart: true, message: 'Already up to date.' }];
    const held = await setupHeld([job.to], fetched.to, ctx);
    if (!job || !job.steps) return calledOffAsFetched();
    if (held.length) {
      hold(held, job.to, fetched.to);
      const kept = heldWords(held, fetched.to) + ' The Update under way keeps its ' + job.steps.length + ' merges.';
      ctx.log('Update: ' + kept);
      return [409, { ok: false, error: 'needs_person', files: held, from: job.to, to: fetched.to, message: kept, update: view() }];
    }
    const take = more.slice(0, Math.max(0, steps.LIMIT() - job.steps.length));
    job.steps.push(...take); job.later = more.length - take.length;
    if (take.length) job.to = take[take.length - 1].sha;
    const words = take.length ? steps.names(take) + ' joined the Update under way, as ' + (job.steps.length - take.length + 1) + (take.length > 1 ? ' to ' + job.steps.length : '') + ' of ' + job.steps.length + '.' : '';
    const later = job.later ? ' ' + job.later + ' more' + waits(job.later) + ' for the next Update, since a run takes at most ' + steps.LIMIT() + ' merges.' : '';
    ctx.log('Update: ' + words + later);
    return [200, { ok: true, changed: true, restart: true, message: (words + later).trim(), update: view() }];
  } finally { pulling = false; }
}

const loaded = () => LOADED;
const ctxOf = () => HOME_CTX;
export { handle, heldOf, isRelayFile, run, updating, restarting, waiting, begin, DIR, BRANCH, rolledBack, fileRollbackTicket, loaded, ctxOf, leftOff };
