// A task PR whose newest runs GitHub cancelled, with none queued or running, gets one rerun and no word to its Dev
// (the rule is relay/ci-cancelled-plan.ts, the reading is pipeline.cancelledOf). Each pass looks at each open task PR the
// pipeline read as cancelled. The first time for a head it runs gh run rerun on each cancelled run, tells the room, and
// keeps the head and the time in RELAY_CI_CANCELLED_FILE (ci-cancelled.json in the state folder), so a restart does not rerun
// it again. A run of that head that ends cancelled after the rerun is handed over on Needs you as "CI did not run", with the
// run's address, and is not rerun again. A rerun that gh refuses (the room's GitHub App needs Actions: write) is handed over
// the same way, naming that.
import * as state from './state.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as chat from './chat.ts';
import * as gh from './gh.ts';
import * as pipeline from './pipeline.ts';
import * as stuck from './stuck.ts';
import { oneLine } from './clean.ts';
import * as plan from './ci-cancelled-plan.ts';

const FILE = state.file('ci-cancelled.json', 'RELAY_CI_CANCELLED_FILE');
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const repoOf = (pr) => pr.split('/').slice(3, 5).join('/');
const numberOf = (pr) => '#' + pr.split('/').pop();
const recs: Record<string, any> = files.load(FILE, {}, files.isRecordOfRecords);
function save() { try { files.save(FILE, recs, { compact: true }); } catch (e) { console.error('CI cancelled: could not save: ' + e.message); } }

function handOver(channel, task, why) {
  const text = 'CI did not run on PR ' + numberOf(task.pr) + (task.ticket ? ' (' + task.ticket + ')' : '') + ': ' + oneLine(why, 300);
  stuck.raise(channel, { kind: 'handed-over', id: 'ci-cancelled ' + task.pr, text });
  chat.announce(channel, text, task.ticket);
}

async function rerun(channel, task, p) {
  const runs = [...new Set(p.cancelled.map((c) => (c.url.match(/\/actions\/runs\/(\d+)/) || [])[1]).filter(Boolean))] as string[];
  recs[task.pr] = { head: p.head, at: Date.now(), checks: p.cancelled.map((c) => c.name) };
  save();
  if (!runs.length) { recs[task.pr].refused = true; save(); handOver(channel, task, 'GitHub cancelled its run and the relay found no run address to rerun.'); return; }
  try { for (const run of runs) await gh.run(['run', 'rerun', run, '-R', repoOf(task.pr)]); } catch (e) {
    recs[task.pr].refused = true; save();
    handOver(channel, task, 'GitHub cancelled its run and gh could not rerun it: ' + e.message + (/Resource not accessible by integration/i.test(e.message) ? ' The room\'s GitHub App needs Actions: write to rerun a run.' : ''));
    return;
  }
  pipeline.soon(task.pr);
  chat.announce(channel, 'GitHub cancelled the run of PR ' + numberOf(task.pr) + ' (' + recs[task.pr].checks.join(', ') + '). The relay reran it once. Its Dev was told nothing.', task.ticket);
}

async function look(channel, task) {
  const p = pipeline.of(task.pr), rec = recs[task.pr];
  if (!p || p.open === false || !p.head) { if (rec) { delete recs[task.pr]; save(); } return; }
  const act = plan.decide({ cancelled: p.state === 'red' ? p.cancelled : [], head: p.head, rec }).act;
  if (act === 'rerun') await rerun(channel, task, p);
  else if (act === 'handover') {
    rec.handed = true; save();
    handOver(channel, task, 'GitHub cancelled the run again after the relay reran it (' + p.cancelled.map((c) => c.name + ' ' + c.url).join(', ') + '). Rerun it by hand or push again.');
  }
}

const open = (task) => PR_URL.test(task.pr || '') && task.state !== 'done';
pipeline.watch(() => tasks.channels().flatMap((channel) => tasks.list(channel).filter(open).map((task) => ({ pr: task.pr, cwd: task.worktree || null }))));

let sweeping = false;
async function sweep() {
  if (sweeping || gh.paused() || !pipeline.on()) return;
  sweeping = true;
  try {
    for (const channel of tasks.channels()) {
      for (const task of tasks.list(channel)) {
        if (!open(task)) continue;
        try { await look(channel, task); } catch (e) { console.error('CI cancelled on ' + task.pr + ': ' + e.message); }
      }
    }
  } finally { sweeping = false; }
}

function begin() { config.every('chatPollSeconds', sweep, 1000); }

export { begin, sweep, look };
