// A head whose newest runs were only cancelled (pipeline.cancelledOnly) is not red here: it is not told to its Dev (relay/ci-cancelled.ts reruns it).
// A task PR that is red only on a known flaky test (T-500). Each pass looks at each open task PR whose checks failed on
// their head commit. If every failed check shows failing tests that an open flaky ticket names (a ticket of kind flaky
// or with the label flaky that names the test, or one whose title does), and the PR does not change that test's file,
// the relay reruns the failed job once (gh run rerun --failed), notes it on the flaky ticket with the PR, tells the
// room, and logs a flake-blocks jam by the relay. It never reruns a head twice. When that head fails again after a
// run that was not red, the PR goes to the shared failure channel (relay/failures.ts) while Let the Lead unstick the
// board is on, and to Needs you otherwise. A new head starts over. A rerun that gh refuses is kept for that head and not
// tried again. When no flaky ticket names the test but the newest commit is a merge commit (two parents) and the PR does not change the failing test file, it is rerun once too, with no ticket note. A log that names no test file is checked against the changed test files the ticket names, so a timeout log still gets its rerun. The records are kept in RELAY_FLAKE_FILE
// (flake-reruns.json in the state folder), so a restart does not rerun a head again.
// The Dev of a red head is told with each failing check's link and log tail (relay/failing-checks.ts) once for each head, with the PR watch off or on (tell, kept as 'told <pr>' in the same file): at once when
// the head is not a rerun candidate, and for a rerun candidate only after its one rerun is red again or gh refused it, so the rerun
// comes before the tell. A rerun still red 30 minutes after it (RERUN_WAIT_MS) counts as red again even when no poll saw it run. A tell that expired unread (12 h) is made again for that head. A tell whose delivery ends any way but delivered is cleared, so the head is told again. The sweep re-attaches the callback to a tell still queued after a restart; if the relay was down when it landed, the worst case is one repeat tell after 12 h. Every open task PR is polled by the pipeline (relay/tasks.ts), so the sweep has data for a PR with no review record. A head the review's own pipeline tell already told (relay/reviews.ts) is not told twice. A check that could not be
// read (gh failed) tells nothing and is read again. See
import * as state from './state.ts';
import { oneLine } from './clean.ts';
import * as plan from './flake-plan.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as chat from './chat.ts';
import * as gh from './gh.ts';
import * as jams from './jams.ts';
import * as pipeline from './pipeline.ts';
import * as failing from './failing-checks.ts';
import * as failures from './failures.ts';
import * as ticketsModule from './tickets.ts';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as reviews from './reviews.ts';
import { settled } from './settled.ts';

const FILE = state.file('flake-reruns.json', 'RELAY_FLAKE_FILE');
const MAX_LOG = 400000;
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const repoOf = (pr) => pr.split('/').slice(3, 5).join('/');
let recs: Record<string, any> = {};
recs = files.load(FILE, {}, files.isRecordOfRecords);
function save() { try { files.save(FILE, recs, { compact: true }); } catch (e) { console.error('Flake reruns: could not save: ' + e.message); } }

const checked = new Map<any, any>();
async function knownTicket(channel, pr, p) {
  const key = pr + '|' + p.head;
  if (checked.has(key)) return checked.get(key);
  const asked = (async () => {
    const tests = { names: [], files: [] };
    for (const f of p.failed) {
      const run = (f.url.match(/\/actions\/runs\/(\d+)/) || [])[1];
      if (!run) return null;
      const got = plan.testsOf((await gh.run(['run', 'view', run, '--log-failed', '-R', repoOf(pr)], { timeout: 60000 })).slice(-MAX_LOG));
      if (!got.names.length && !got.files.length) return null;
      tests.names.push(...got.names); tests.files.push(...got.files);
    }
    tests.files = [...new Set(tests.files)];
    const task = tasks.list(channel).find((t) => t.pr === pr);
    const changed = (await gh.files(pr, p.head, task && task.repo)).map((f) => f.split('/').pop());
    if (plan.ownFailure(tests, changed)) return null;
    const found = plan.knownBy(await ticketsModule.listAll(channel), tests);
    if (found && plan.changesFlake(found, changed)) return null;
    if (found) return { id: found.id, tests: tests.names.slice(0, 3) };
    const commit = JSON.parse(await gh.run(['api', 'repos/' + repoOf(pr) + '/commits/' + p.head], { timeout: 30000 }));
    return plan.mergeOnly(commit) ? { id: null, tests: tests.names.slice(0, 3) } : null;
  })().catch((e) => { console.error('Flake check of ' + pr + ': ' + e.message); checked.delete(key); return undefined; });
  checked.set(key, asked);
  return asked;
}

const short = (head) => String(head || '').slice(0, 7);
const numberOf = (pr) => '#' + pr.split('/').pop();
async function rerun(channel, pr, p, found) {
  recs[pr] = { head: p.head, ticket: found.id, at: new Date().toISOString(), checks: p.failed.map((f) => f.name), seenNotRed: false, second: false };
  save();
  const got = await failures.rerunFailed(pr, p, p.failed);
  if (got.error) { recs[pr].refused = true; save(); console.error('Flake rerun of ' + pr + ' refused: ' + (got.error[1] as { message: string }).message); return; }
  if (!got.done.length) return;
  pipeline.soon(pr);
  const checks = got.done.join(', '), test = found.tests.length ? ' (' + found.tests.map((t) => oneLine(t, 100)).join('; ') + ')' : '';
  if (!found.id) {
    jams.record(channel, { kind: 'flake-blocks', pr, by: 'the relay', worker: 'flake', fix: oneLine('Reran the failed job of ' + numberOf(pr) + ' once: ' + checks + '. The newest commit is a merge commit and the PR does not change the failing test' + test + '.', 200) });
    chat.announce(channel, 'The relay reran the failed job of PR ' + numberOf(pr) + ' once: ' + checks + '. The newest commit is a merge commit and the PR does not change the failing test.');
    return;
  }
  const tickets = ticketsModule;
  await tickets.noteAsRelay(channel, found.id, 'PR ' + numberOf(pr) + ' went red on ' + short(p.head) + ' only on this known flake: check ' + checks + test + '. The relay reran the failed job once. A second failure on the same commit is not rerun.');
  jams.record(channel, { kind: 'flake-blocks', ticket: found.id, pr, by: 'the relay', worker: 'flake', fix: oneLine('Reran the failed job of ' + numberOf(pr) + ' once: ' + checks + '. Known flake, ticket ' + found.id + '.', 200) });
  chat.announce(channel, 'The relay reran the failed job of PR ' + numberOf(pr) + ' once: ' + checks + '. It is the known flake on ticket ' + found.id + '.');
}

async function second(channel, pr, p, rec) {
  if (rec.second) return;
  rec.second = true; save();
  const checks = rec.checks.join(', ');
  if (rec.ticket) await ticketsModule.noteAsRelay(channel, rec.ticket, 'PR ' + numberOf(pr) + ' failed again on ' + short(p.head) + ' after the relay reran it once: check ' + checks + '. The relay does not rerun it again.');
  if (config.get('leadUnstick') && failures.shareFailure(channel, pr, rec.checks)) rec.shared = true;
  save();
  chat.announce(channel, 'PR ' + numberOf(pr) + ' failed again on ' + short(p.head) + ' after one rerun: ' + checks + '. ' + (rec.shared ? 'It went to the shared failure channel.' : 'It is on Needs you.'));
}

const KEEP = 12 * 60 * 60 * 1000;
function ended(key, head) { return (what) => { const next = plan.after(recs[key], head, what); if (next) recs[key] = next; else delete recs[key]; save(); }; }
function attach(channel, task, sent) {
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  if (dev) delivery.save(channel, { key: 'pr-watch ' + task.pr, terminal: dev.id, sessionId: dev.sessionId, expiresAt: sent.expiresAt, text: sent.text || plan.redText(task.pr, sent.head), on: ended('told ' + task.pr, sent.head) });
}
async function tell(channel, task, p) {
  const pr = task.pr, key = 'told ' + pr;
  const queued = delivery.pending(channel).some((d) => d.key === 'pr-watch ' + pr);
  if (!p || p.state !== 'red' || plan.told(recs[key], p.head, Date.now(), queued)) return;
  const dev = terminal.find(channel, task.owner && task.owner.terminal), seen = reviews.stateOf(channel, pr);
  if (!(seen && seen.red === p.head)) {
    if (!dev) return;
    const expiresAt = Date.now() + KEEP;
    const lines = p.failed && p.failed.length ? await failing.textOf(p.failed, task.repo) : '';
    const text = plan.redText(pr, p.head, lines);
    delivery.save(channel, { key: 'pr-watch ' + pr, terminal: dev.id, sessionId: dev.sessionId, expiresAt, text, on: ended(key, p.head) });
    recs[key] = { head: p.head, at: new Date().toISOString(), expiresAt, delivered: false, text };
    save();
    return;
  }
  recs[key] = { head: p.head, at: new Date().toISOString() };
  save();
}

async function look(channel, task) {
  const pr = task.pr, seen = pipeline.of(pr), rec = recs[pr];
  const p = pipeline.cancelledOnly(seen) ? Object.assign({}, seen, { state: 'pending' }) : seen;
  const call = plan.decide({ p, rec, now: Date.now() });
  const sent = recs['told ' + pr];
  if (sent && (!p || p.state !== 'red')) { delete recs['told ' + pr]; save(); }
  else if (sent && sent.delivered === false && delivery.pending(channel).some((d) => d.key === 'pr-watch ' + pr)) attach(channel, task, sent);
  if (call.act === 'forget') { delete recs[pr]; save(); return; }
  if (call.act === 'mark') { rec.seenNotRed = true; save(); settled('flake:seen-not-red'); return; }
  if (call.act === 'second') { await second(channel, pr, p, rec); await tell(channel, task, p); return; }
  if (call.act === 'tell') { await tell(channel, task, p); return; }
  if (call.act !== 'check') return;
  const found = await knownTicket(channel, pr, p);
  if (found) await rerun(channel, pr, p, found);
  else if (found === null) await tell(channel, task, p);
}

let sweeping = false;
async function sweep() {
  if (sweeping || gh.paused() || !pipeline.on()) return;
  sweeping = true;
  try {
    for (const channel of tasks.channels()) {
      for (const task of tasks.list(channel)) {
        if (!PR_URL.test(task.pr || '') || task.state === 'done') continue;
        try { await look(channel, task); } catch (e) { console.error('Flake rerun of ' + task.pr + ': ' + e.message); }
      }
    }
  } finally { sweeping = false; settled('flake:sweep'); }
}

function waitingOf(channel) {
  const out: any[] = [];
  for (const task of tasks.list(channel)) {
    const rec = task.pr && recs[task.pr], p = rec && pipeline.of(task.pr);
    if (!rec || !rec.second || rec.shared || task.state === 'done' || !p || p.open === false || p.head !== rec.head || p.state !== 'red') continue;
    out.push({ pr: task.pr, checks: rec.checks, ticket: rec.ticket });
  }
  return out;
}

function begin() { config.every('chatPollSeconds', sweep, 1000); }

export { begin, sweep, look, waitingOf };
