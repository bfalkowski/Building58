// Stops what a done task left running. A test run (npm test) starts relays with their working folder in the
// task's checkout, and one that nothing stopped holds its memory for good: on 2026-12-06 140 of them, some
// 39 hours old, took 6.7 of the container's 8 GiB (T-1191). The rules for which processes are in the plan are in
// relay/leftovers-plan.ts, and the /proc or lsof reading and the stopping are in relay/leftovers.ts.
//
// A process is stopped when its working folder is in the checkout of a task that is done and no session runs in,
// and no open task's checkout is deeper than that one. It happens
//   when a task becomes done, and when a session ends, since a session that still runs in a done task's checkout
//     keeps the checkout open until it ends;
//   every 10 minutes, for what the first two missed (sweepNow).
// Each stop logs how many processes it stopped in which task, and adds the count to Metrics (noteLeftovers).
// Clean up (relay/tasks.ts) stops them too before it removes the checkout (relay/leftovers.ts stopIn).
// A sweep that is already running is not started again: the next one runs when it ends.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const tasks = require('./tasks.ts');
const terminal = require('./terminal.ts');
import * as metrics from './metrics.ts';
import * as leftovers from './leftovers.ts';

const EVERY_MS = 10 * 60 * 1000;
let running = null, again = false, logging = console.log;

function checkouts() {
  const out = [];
  for (const channel of tasks.channels()) {
    for (const t of tasks.list(channel)) {
      if (!t.worktree) continue;
      out.push({ id: t.id, folder: t.worktree, done: t.state === 'done' && !terminal.runningIn(t.worktree) && !terminal.leadIn(t.worktree) });
    }
  }
  return out;
}

async function once() {
  let total = 0;
  for (const r of await leftovers.planFor(checkouts())) {
    const n = await leftovers.stop(r.pids);
    total += n;
    logging('Stopped ' + n + ' process' + (n === 1 ? '' : 'es') + ' left in the checkout of the done task ' + r.id + '.');
    metrics.noteLeftovers(n);
  }
  return total;
}
function sweepNow() {
  if (running) { again = true; return running; }
  running = once().catch((e) => { logging('Could not look for processes left in done tasks: ' + e.message); return 0; }).then((n) => {
    running = null;
    if (again) { again = false; sweepNow(); }
    return n;
  });
  return running;
}

function begin({ log }) {
  logging = log || console.log;
  tasks.events.on('state', (channel, task) => { if (task.state === 'done') sweepNow(); });
  terminal.onEnd(() => { sweepNow(); });
  setInterval(sweepNow, EVERY_MS).unref();
}

export { begin, sweepNow, checkouts, EVERY_MS };
