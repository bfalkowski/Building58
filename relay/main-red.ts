// A red main gets one rerun when it is only a known flake, and a ticket that fixes it. Each pass looks at each red main that
// relay/main-ci.ts shows. For a run the relay has not looked at, it reads the failed tests from the run's log. If an open flaky
// ticket names every one (relay/flake-plan.ts knownBy, the rule for a task PR), it reruns the failed jobs once (gh run rerun
// --failed), notes it on that ticket with the run, tells the room, and logs a main-red jam by the relay. It never reruns a run
// twice. The note says the count so far (Rerun N of main on this ticket), and the third note raises the ticket to high unless it is high or the person set its priority (plan.raiseTo, tickets.raiseByRelay). A rerun that gh refuses is not tried again, and a look that fails (the log is not there yet) is tried again after a minute. In every other case, whether an open ticket of another kind names a failing test of the run or none does (relay/main-red-plan.ts),
// it reruns the failed jobs once as well (ticket 2027: on 2026-12-27 a ticket of kind tests named the file, no rerun ran, and main stayed red for 10 hours), files nothing until the rerun settles, then files one as the person would (and a session's jam or flaky ticket that names such a test is approved on filing: relay/tickets.ts), priority high, kind bug. When the rerun passes and no open ticket names the flake, the ticket
// it files is kind flaky. A run whose failed log shows only a failure to reach GitHub (relay/network-rerun-plan.ts networkOnly) is rerun once the same way, with no ticket and no flake note, and a network-rerun jam: a ticket is filed only if that rerun is red again, and none when it passes. Autopilot starts that ticket first while main is red (relay/autopilot.ts). When the same run is red again
// after a run that was not red, the flake note says so and Needs you shows "Main is red on <test> since <time>: <ticket> is the
// fix" with the run link (needsOf). A ticket that names the red but cannot start (held back by a proposal or a hold, blocked, in Triage, not approved: autopilot-plan canStart) is not the fix: the relay files its own, with a title that names the run, a first line "Filed by the red-main rule." that no hold or proposal applies to, and Autopilot starts it outside Tickets at once; watchFix does the same when the fix it named turns out not to start (ticket 2060). A rerun that gh refuses is a high Needs you item with the command to run (refusedLine), and so is a red with no fix named for 30 minutes (stuckLine). A relay restart counts the 30 minutes from the restart (rec.seen). When the fix ticket exists and no task builds it for 15 minutes (idleSince, plan.unbuiltLine), Needs you says so too. The records are kept in RELAY_MAIN_RED_FILE (main-red.json in the state folder), the newest
// 50, so a restart does not rerun a run again. What it decides is rows of relay/main-red-rules.ts (ticket 1941 part 5): this file reads
// the run, builds the facts, asks the rows and carries out the act. For a red it sees for the first time it also marks the red record timeout when the failed log says a test timed out in a file the merge did not change (gh api compare of the first parent, relay/red-weeks-plan.ts, the Red runs on main card). See
import * as state from './state.ts';
import { oneLine } from './clean.ts';
import * as flake from './flake-plan.ts';
import * as networkPlan from './network-rerun-plan.ts';
import * as plan from './main-red-plan.ts';
import * as redWeeks from './red-weeks-plan.ts';
import * as updates from './updates.ts';
import * as rules from './main-red-rules.ts';
import * as autopilotPlan from './autopilot-plan.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as chat from './chat.ts';
import * as gh from './gh.ts';
import * as jams from './jams.ts';
import * as mainCi from './main-ci.ts';
import * as ticketsModule from './tickets.ts';

const FILE = state.file('main-red.json', 'RELAY_MAIN_RED_FILE');
const MAX_LOG = 400000;
const KEEP = 50;
const recs = files.load(FILE, {}, files.isRecordOfRecords);
function save() {
  const keys = Object.keys(recs);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete recs[k];
  try { files.save(FILE, recs, { compact: true }); } catch (e) { console.error('Main red: could not save: ' + e.message); }
}

let mergeWait: any = () => null;
const useMergeWait = (fn) => { mergeWait = fn; };
const tickets = () => ticketsModule;
const keyOf = (channel, url) => channel + '\n' + url;
const short = (url) => '#' + String(url).split('/').pop();

async function failedLog(url) {
  const run = plan.runOf(url);
  if (!run) return '';
  return String(await gh.run(['run', 'view', run.id, '--log-failed', '-R', run.repo], { timeout: 60000 })).slice(-MAX_LOG);
}

async function rerun(channel, rec, known) {
  const run = plan.runOf(rec.url);
  rec.reran = true; rec.rerunAt = Date.now(); if (known) rec.ticket = known.id; save();
  try { await gh.run(['run', 'rerun', run.id, '--failed', '-R', run.repo]); } catch (e) { rec.refused = true; save(); console.error('Main red: gh could not rerun ' + rec.url + ': ' + e.message); return; }
  if (!known) { chat.announce(channel, 'Main is red on ' + short(rec.url) + ' and no open flaky ticket names why. The relay reran the failed jobs once. If they pass, the fix ticket is filed as a flake; if they fail again, as a bug.'); return; }
  const test = oneLine(rec.tests.names.slice(0, 3).join('; '), 200);
  const count = plan.rerunsOf(known) + 1;
  await tickets().noteAsRelay(channel, known.id, plan.rerunNote(rec.url, test, count));
  if (plan.raiseTo(known, count)) await tickets().raiseByRelay(channel, known.id);
  jams.record(channel, { kind: rules.jamOf('rerun-known'), ticket: known.id, by: 'the relay', since: rec.at, fix: oneLine('Reran the failed jobs of main run ' + short(rec.url) + ' once. Known flake, ticket ' + known.id + '.', 200) });
  chat.announce(channel, 'The relay reran the failed jobs of main run ' + short(rec.url) + ' once. It is the known flake on ticket ' + known.id + '.');
}

async function rerunNetwork(channel, rec) {
  const run = plan.runOf(rec.url);
  rec.reran = true; rec.network = true; rec.rerunAt = Date.now(); save();
  try { await gh.run(['run', 'rerun', run.id, '--failed', '-R', run.repo]); } catch (e) { rec.refused = true; save(); console.error('Main red: gh could not rerun ' + rec.url + ': ' + e.message); return; }
  jams.record(channel, { kind: rules.jamOf('rerun-network'), by: 'the relay', worker: 'network', since: rec.at, fix: oneLine('Reran the failed jobs of main run ' + short(rec.url) + ' once. The runner could not reach GitHub.', 200) });
  chat.announce(channel, 'Main is red on ' + short(rec.url) + ' only because the runner could not reach GitHub. The relay reran the failed jobs once and filed no ticket. If they fail again, the fix ticket is filed.');
}

async function markTimeout(main, log) {
  try {
    const m = plan.runOf(main.run.url);
    const compare = JSON.parse(await gh.run(['api', 'repos/' + m.repo + '/compare/' + main.run.sha + '~1...' + main.run.sha], { timeout: 30000 }));
    updates.markRed(main.repo, main.branch, main.run.sha, redWeeks.timeoutOf(log, (compare.files || []).map((f) => String(f.filename || ''))));
  } catch (e) { console.error('Main red: could not tell whether ' + main.run.url + ' was a timeout: ' + e.message); }
}

async function ensureFix(channel, rec, passed) {
  const all = await tickets().listAll(channel);
  const found = plan.fixOf(all, rec, (t) => !!tasks.ofTicket(channel, t) || t.status === 'started' || autopilotPlan.canStart(t, all));
  if (found) { rec.fix = found.id; save(); return; }
  if (rec.filed) return;
  const unstartable = plan.fixOf(all, rec);
  rec.replaces = unstartable ? unstartable.id : undefined;
  rec.filed = true; save();
  const [status, out] = await tickets().fileAsRelay(channel, Object.assign(plan.filing(rec, passed), { repo: rec.repo, base: rec.branch }));
  if (status >= 400) { rec.filed = false; save(); throw new Error('could not file the fix ticket: ' + out.message); }
  rec.fix = out.ticket.id; save();
  if (out.duplicate) { await tickets().noteAsRelay(channel, rec.fix, 'Main is red again: ' + rec.url + '. This ticket fixes it too.'); return; }
  chat.announce(channel, 'Main is red and no open ticket names why, so the relay filed ' + rec.fix + ', priority high. Autopilot starts it first.');
}

async function observe(channel, main) {
  const key = keyOf(channel, main.run.url);
  let rec = recs[key];
  const f: any = { fresh: false, network: false, known: null, named: null };
  if (!rec) {
    const log = await failedLog(main.run.url);
    const names = flake.readable(flake.testsOf(log));
    rec = recs[key] = { channel, repo: main.repo, branch: main.branch, url: main.run.url, workflow: main.run.workflow, at: main.run.at, tests: names, reran: false, seenNotRed: false, second: false, filed: false, seen: Date.now() };
    save();
    await markTimeout(main, log);
    const all = await tickets().listAll(channel);
    f.fresh = true;
    f.network = networkPlan.decide({ logs: [log], head: main.run.url, rec: null }).act === 'rerun';
    f.known = flake.knownBy(all, names);
    f.named = plan.fixOf(all, rec);
  }
  return Object.assign(f, { rec, red: true, now: Date.now() });
}

async function act(channel, move, f) {
  const rec = f.rec;
  if (move.act === 'rerun-network') await rerunNetwork(channel, rec);
  else if (move.act === 'rerun-known') await rerun(channel, rec, f.known);
  else if (move.act === 'rerun-unknown') { await rerun(channel, rec, null); if (f.named) { rec.fix = f.named.id; save(); } }
  else if (move.act === 'ensure-fix') await ensureFix(channel, rec, move.passed);
  else if (move.act === 'replace-fix') { rec.fix = null; rec.filed = false; delete rec.idleSince; save(); await ensureFix(channel, rec, false); }
  else if (move.act === 'second') {
    rec.second = true; save();
    if (rec.ticket) await tickets().noteAsRelay(channel, rec.ticket, 'Main is red again on ' + short(rec.url) + ' after the relay reran it once: ' + rec.url + '. The relay does not rerun it again. This is a real break, so fix it first.');
    chat.announce(channel, 'Main is red again on ' + short(rec.url) + ' after one rerun. It is on Needs you.');
  }
}

async function run(channel, phase, f) {
  const skip = new Set<string>();
  for (let move = rules.nextMove(f, phase, skip); move; move = rules.nextMove(f, phase, skip)) {
    skip.add(move.row);
    await act(channel, move, f);
  }
}

async function judge(channel, main) {
  const f = await observe(channel, main);
  await run(channel, 'look', f);
  return f.rec;
}

const asking = new Map<any, any>();
const failedAt = new Map<any, any>();
const RETRY_MS = 60000;
function look(channel, main) {
  if (!main || main.state !== 'red' || !main.run || !plan.runOf(main.run.url)) return Promise.resolve(null);
  const key = keyOf(channel, main.run.url);
  if (!asking.has(key) && Date.now() - (failedAt.get(key) || 0) < RETRY_MS) return Promise.resolve(recs[key] || null);
  if (!asking.has(key)) asking.set(key, judge(channel, main).catch((e) => { failedAt.set(key, Date.now()); console.error('Main red: ' + e.message); return recs[key] || null; }).finally(() => asking.delete(key)));
  return asking.get(key);
}

async function after(channel, rec) {
  const red = mainCi.failedOf(channel).some((m) => m.run && m.run.url === rec.url);
  if (!rec.refused && !(rec.second && rec.fix) && !red) {
    const last = mainCi.latest(rec.repo, rec.branch);
    rec.seenNotRed = true; rec.passed = rec.passed || (!!last && last.state === 'green'); save();
  }
  await run(channel, 'after', { rec, red, now: Date.now() });
}

async function watchFix(channel, rec) {
  const all = await tickets().listAll(channel);
  const t = rec.fix ? all.find((x) => x.id === rec.fix) : null;
  const working = !!(t && tasks.ofTicket(channel, t));
  if (!!rec.working !== working) { rec.working = working; save(); }
  const mergePr = (t && tasks.allOfTicket(channel, t).map((x) => mergeWait(channel, x)).find(Boolean)) || undefined;
  if (rec.mergePr !== mergePr) { rec.mergePr = mergePr; save(); }
  if (!rec.fix) return;
  await run(channel, 'watch', { rec, red: true, now: Date.now(), fix: t ? { working, status: t.status, own: plan.ownTicket(t), canStart: autopilotPlan.canStart(t, all) } : null });
  if (rec.fix && t && tasks.ofTicket(channel, t)) { if (rec.idleSince) { delete rec.idleSince; save(); } return; }
  if (rec.fix === (t && t.id) && !rec.idleSince) { rec.idleSince = Date.now(); save(); }
}

let sweeping = false;
async function sweep() {
  if (sweeping || gh.paused()) return;
  sweeping = true;
  try {
    for (const channel of tasks.channels()) {
      for (const main of mainCi.failedOf(channel)) await look(channel, Object.assign({ state: 'red' }, main));
      for (const rec of Object.values<any>(recs)) if (rec.channel === channel && mainCi.failedOf(channel).some((m) => m.run && m.run.url === rec.url)) await watchFix(channel, rec).catch((e) => console.error('Main red: ' + e.message));
      for (const rec of Object.values<any>(recs)) if (rec.channel === channel && rec.reran) await after(channel, rec).catch((e) => console.error('Main red: ' + e.message));
    }
  } finally { sweeping = false; }
}

function needsOf(channel, now = Date.now()) {
  const red = mainCi.failedOf(channel);
  const live = Object.values<any>(recs).filter((r) => r.channel === channel && red.some((m) => m.run && m.run.url === r.url));
  const waits = { unbuiltMs: Number(process.env.RELAY_MAIN_RED_UNBUILT_MS) || plan.UNBUILT_MS };
  return live.map((rec) => rules.needsOf({ rec, now, waits })).filter(Boolean);
}

const recOf = (channel, url) => recs[keyOf(channel, url)] || null;

function begin() { config.every('chatPollSeconds', sweep, 1000); }

export { begin, sweep, look, needsOf, recOf, useMergeWait };
