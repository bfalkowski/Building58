// A red main gets one rerun when it is only a known flake, and a ticket that fixes it. Each pass looks at each red main that
// relay/main-ci.ts shows. For a run the relay has not looked at, it reads the failed tests from the run's log. If an open flaky
// ticket names every one (relay/flake-plan.ts knownBy, the rule for a task PR), it reruns the failed jobs once (gh run rerun
// --failed), notes it on that ticket with the run, tells the room, and logs a main-red jam by the relay. It never reruns a run
// twice, and a rerun that gh refuses is not tried again, and a look that fails (the log is not there yet) is tried again after a minute. In every other case, whether an open ticket of another kind names a failing test of the run or none does (relay/main-red-plan.ts),
// it reruns the failed jobs once as well (ticket 2027: on 2026-12-27 a ticket of kind tests named the file, no rerun ran, and main stayed red for 10 hours), files nothing until the rerun settles, then files one as the person would (and a session's jam or flaky ticket that names such a test is approved on filing: relay/tickets.ts), priority high, kind bug. When the rerun passes and no open ticket names the flake, the ticket
// it files is kind flaky. A run whose failed log shows only a failure to reach GitHub (relay/network-rerun-plan.ts networkOnly) is rerun once the same way, with no ticket and no flake note, and a network-rerun jam: a ticket is filed only if that rerun is red again, and none when it passes. Autopilot starts that ticket first while main is red (relay/autopilot.ts). When the same run is red again
// after a run that was not red, the flake note says so and Needs you shows "Main is red on <test> since <time>: <ticket> is the
// fix" with the run link (needsOf). A ticket that names the red but cannot start (held back by a proposal or a hold, blocked, in Triage, not approved: autopilot-plan canStart) is not the fix: the relay files its own, with a title that names the run, a first line "Filed by the red-main rule." that no hold or proposal applies to, and Autopilot starts it outside Tickets at once; watchFix does the same when the fix it named turns out not to start (ticket 2060). A rerun that gh refuses is a high Needs you item with the command to run (refusedLine), and so is a red with no fix named for 30 minutes (stuckLine). A relay restart counts the 30 minutes from the restart (rec.seen). When the fix ticket exists and no task builds it for 15 minutes (idleSince, plan.unbuiltLine), Needs you says so too. The records are kept in RELAY_MAIN_RED_FILE (main-red.json in the state folder), the newest
// 50, so a restart does not rerun a run again. See
import * as state from './state.ts';
import { oneLine } from './clean.ts';
import * as flake from './flake-plan.ts';
import * as networkPlan from './network-rerun-plan.ts';
import * as plan from './main-red-plan.ts';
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
  await tickets().noteAsRelay(channel, known.id, 'Main went red on ' + short(rec.url) + ' only on this known flake: ' + test + '. The relay reran the failed jobs once: ' + rec.url + '. A second failure of the same run is not rerun.');
  jams.record(channel, { kind: 'main-red', ticket: known.id, by: 'the relay', since: rec.at, fix: oneLine('Reran the failed jobs of main run ' + short(rec.url) + ' once. Known flake, ticket ' + known.id + '.', 200) });
  chat.announce(channel, 'The relay reran the failed jobs of main run ' + short(rec.url) + ' once. It is the known flake on ticket ' + known.id + '.');
}

async function rerunNetwork(channel, rec) {
  const run = plan.runOf(rec.url);
  rec.reran = true; rec.network = true; rec.rerunAt = Date.now(); save();
  try { await gh.run(['run', 'rerun', run.id, '--failed', '-R', run.repo]); } catch (e) { rec.refused = true; save(); console.error('Main red: gh could not rerun ' + rec.url + ': ' + e.message); return; }
  jams.record(channel, { kind: 'network-rerun', by: 'the relay', worker: 'network', since: rec.at, fix: oneLine('Reran the failed jobs of main run ' + short(rec.url) + ' once. The runner could not reach GitHub.', 200) });
  chat.announce(channel, 'Main is red on ' + short(rec.url) + ' only because the runner could not reach GitHub. The relay reran the failed jobs once and filed no ticket. If they fail again, the fix ticket is filed.');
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

async function judge(channel, main) {
  const key = keyOf(channel, main.run.url);
  let rec = recs[key];
  if (!rec) {
    const log = await failedLog(main.run.url);
    const names = flake.readable(flake.testsOf(log));
    rec = recs[key] = { channel, repo: main.repo, branch: main.branch, url: main.run.url, workflow: main.run.workflow, at: main.run.at, tests: names, reran: false, seenNotRed: false, second: false, filed: false, seen: Date.now() };
    save();
    if (networkPlan.decide({ logs: [log], head: main.run.url, rec: null }).act === 'rerun') { await rerunNetwork(channel, rec); return rec; }
    const known = flake.knownBy(await tickets().listAll(channel), names);
    if (known) await rerun(channel, rec, known);
    else {
      const named = plan.fixOf(await tickets().listAll(channel), rec);
      await rerun(channel, rec, null);
      if (named) { rec.fix = named.id; save(); }
    }
  }
  if (!rec.fix && !(rec.reran && !rec.ticket && !rec.refused)) await ensureFix(channel, rec, false);
  return rec;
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
  if (rec.refused || (rec.second && rec.fix)) return;
  if (!mainCi.redOf(channel).some((m) => m.run && m.run.url === rec.url)) {
    const last = mainCi.latest(rec.repo, rec.branch);
    rec.seenNotRed = true; rec.passed = rec.passed || (!!last && last.state === 'green'); save();
    if (rec.passed && !rec.fix && !rec.network) await ensureFix(channel, rec, true);
    return;
  }
  if (!rec.seenNotRed && !plan.rerunStale(rec, Date.now())) return;
  const first = !rec.second;
  rec.second = true; save();
  if (first) {
    if (rec.ticket) await tickets().noteAsRelay(channel, rec.ticket, 'Main is red again on ' + short(rec.url) + ' after the relay reran it once: ' + rec.url + '. The relay does not rerun it again. This is a real break, so fix it first.');
    chat.announce(channel, 'Main is red again on ' + short(rec.url) + ' after one rerun. It is on Needs you.');
  }
  if (!rec.fix) await ensureFix(channel, rec, false);
}

async function watchFix(channel, rec) {
  const all = await tickets().listAll(channel);
  const t = rec.fix ? all.find((x) => x.id === rec.fix) : null;
  const working = !!(t && tasks.ofTicket(channel, t));
  if (!!rec.working !== working) { rec.working = working; save(); }
  if (!rec.fix) return;
  if (!working && t && ['ready', 'triage'].includes(t.status) && !plan.ownTicket(t) && !autopilotPlan.canStart(t, all)) {
    rec.fix = null; rec.filed = false; delete rec.idleSince; save();
    await ensureFix(channel, rec, false);
    return;
  }
  if (t && tasks.ofTicket(channel, t)) { if (rec.idleSince) { delete rec.idleSince; save(); } return; }
  if (!rec.idleSince) { rec.idleSince = Date.now(); save(); }
}

let sweeping = false;
async function sweep() {
  if (sweeping || gh.paused()) return;
  sweeping = true;
  try {
    for (const channel of tasks.channels()) {
      for (const main of mainCi.redOf(channel)) await look(channel, Object.assign({ state: 'red' }, main));
      for (const rec of Object.values<any>(recs)) if (rec.channel === channel && mainCi.redOf(channel).some((m) => m.run && m.run.url === rec.url)) await watchFix(channel, rec).catch((e) => console.error('Main red: ' + e.message));
      for (const rec of Object.values<any>(recs)) if (rec.channel === channel && rec.reran) await after(channel, rec).catch((e) => console.error('Main red: ' + e.message));
    }
  } finally { sweeping = false; }
}

function needsOf(channel, now = Date.now()) {
  const red = mainCi.redOf(channel);
  const live = Object.values<any>(recs).filter((r) => r.channel === channel && red.some((m) => m.run && m.run.url === r.url));
  const wait = Number(process.env.RELAY_MAIN_RED_UNBUILT_MS) || plan.UNBUILT_MS;
  return live.map((r) => (r.refused ? plan.refusedLine(r, r.fix) : r.fix && r.second ? { url: r.url, line: plan.needsLine(r, r.fix) } : (r.fix && plan.unbuiltLine(r, r.fix, now, wait)) || (!r.fix && plan.stuckLine(r, now)))).filter(Boolean);
}

const recOf = (channel, url) => recs[keyOf(channel, url)] || null;

function begin() { config.every('chatPollSeconds', sweep, 1000); }

export { begin, sweep, look, needsOf, recOf };
