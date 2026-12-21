// A task PR that is red only because the runner could not reach GitHub gets one rerun. Each pass looks at each open task
// PR whose checks failed on their head commit. It reads the failed log of each failed check once
// (gh run view --log-failed). If every failed step shows a failure to reach github.com and none shows a real failure
// (relay/network-rerun-plan.ts), it reruns the failed jobs once (relay/failures.ts rerunFailed, which also keeps one rerun
// per PR, head and check), tells the room, and logs a network-rerun jam by the relay. It never reruns a head twice: a
// second red on the same head is held as for any red check. A log that cannot be read is tried again after a minute. A rerun
// that gh refuses (the room's GitHub App needs Actions: write) is kept for that head and not tried again. The records are
// kept in RELAY_NETWORK_RERUN_FILE (network-reruns.json in the state folder), so a restart does not rerun a head again.
import * as state from './state.ts';
import { oneLine } from './clean.ts';
import * as plan from './network-rerun-plan.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as chat from './chat.ts';
import * as gh from './gh.ts';
import * as jams from './jams.ts';
import * as pipeline from './pipeline.ts';
import * as failures from './failures.ts';

const FILE = state.file('network-reruns.json', 'RELAY_NETWORK_RERUN_FILE');
const MAX_LOG = 400000;
const RETRY_MS = 60000;
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const repoOf = (pr) => pr.split('/').slice(3, 5).join('/');
const numberOf = (pr) => '#' + pr.split('/').pop();
const recs: Record<string, any> = files.load(FILE, {}, files.isRecordOfRecords);
function save() { try { files.save(FILE, recs, { compact: true }); } catch (e) { console.error('Network rerun: could not save: ' + e.message); } }

async function logsOf(pr, p) {
  const runs = [...new Set(p.failed.map((f) => (f.url.match(/\/actions\/runs\/(\d+)/) || [])[1]))];
  if (runs.some((r) => !r)) return [];
  const out = [];
  for (const run of runs) out.push(String(await gh.run(['run', 'view', run as string, '--log-failed', '-R', repoOf(pr)], { timeout: 60000 })).slice(-MAX_LOG));
  return out;
}

async function rerun(channel, pr, p) {
  recs[pr] = { head: p.head, at: new Date().toISOString(), checks: p.failed.map((f) => f.name) };
  save();
  const got = await failures.rerunFailed(pr, p, p.failed);
  if (got.error) { recs[pr].refused = true; save(); console.error('Network rerun of ' + pr + ' refused: ' + (got.error[1] as { message: string }).message); return; }
  if (!got.done.length) return;
  pipeline.soon(pr);
  const checks = got.done.join(', ');
  jams.record(channel, { kind: 'network-rerun', pr, by: 'the relay', worker: 'network', fix: oneLine('Reran the failed job of ' + numberOf(pr) + ' once: ' + checks + '. The runner could not reach GitHub.', 200) });
  chat.announce(channel, 'The relay reran the failed job of PR ' + numberOf(pr) + ' once: ' + checks + '. The runner could not reach GitHub.');
}

const looked = new Map<string, number>();
async function look(channel, task) {
  const pr = task.pr, p = pipeline.of(pr), rec = recs[pr];
  if (!p || p.open === false || !p.head) { if (rec) { delete recs[pr]; save(); } return; }
  if (rec && rec.head !== p.head) { delete recs[pr]; save(); }
  if (p.state !== 'red' || !p.failed || !p.failed.length) return;
  const key = pr + '|' + p.head;
  if (looked.has(key) && (looked.get(key) === 0 || Date.now() - looked.get(key) < RETRY_MS)) return;
  if (recs[pr] && recs[pr].head === p.head) { looked.set(key, 0); return; }
  let logs;
  try { logs = await logsOf(pr, p); } catch (e) { looked.set(key, Date.now()); console.error('Network rerun look at ' + pr + ': ' + e.message); return; }
  looked.set(key, 0);
  if (plan.decide({ logs, head: p.head, rec: recs[pr] }).act === 'rerun') await rerun(channel, pr, p);
}

let sweeping = false;
async function sweep() {
  if (sweeping || gh.paused() || !pipeline.on()) return;
  sweeping = true;
  try {
    for (const channel of tasks.channels()) {
      for (const task of tasks.list(channel)) {
        if (!PR_URL.test(task.pr || '') || task.state === 'done') continue;
        try { await look(channel, task); } catch (e) { console.error('Network rerun of ' + task.pr + ': ' + e.message); }
      }
    }
  } finally { sweeping = false; }
}

function begin() { config.every('chatPollSeconds', sweep, 1000); }

export { begin, sweep, look };
