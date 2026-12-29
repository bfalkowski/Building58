// An idle Dev with unpushed commits, an open review it has not answered, or no PR is told once (ticket 2186 part 4).
// Every 5 seconds, for each task that is building or at changes requested, relay/idle-dev-plan.ts says whether to tell the Dev its next step.
// The tell is a saved message (relay/delivery.ts), kept on the task as told so a second look says nothing until the Dev has taken a turn.
// A checkout with no remote has nothing to push, so it counts none unpushed.
// A task with an open PR while Watch each open PR is on is the watch's (relay/pr-watch.ts), so there is one tell, not two.
import * as tasks from './tasks.ts';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as config from './config.ts';
import { livenessOf } from './liveness.ts';
import { execFile } from 'child_process';
import { unpushedIn } from './merge-hold.ts';
import { moveOf } from './idle-dev-plan.ts';

const EVERY_MS = Number(process.env.RELAY_IDLE_DEV_TICK_MS) > 0 ? Number(process.env.RELAY_IDLE_DEV_TICK_MS) : 5000;
const WAIT_MS = Number(process.env.RELAY_IDLE_DEV_WAIT_MS) >= 0 && process.env.RELAY_IDLE_DEV_WAIT_MS ? Number(process.env.RELAY_IDLE_DEV_WAIT_MS) : 15 * 60 * 1000;
const KEEP = 12 * 60 * 60 * 1000;
let ctx = null;
const log = (text) => { if (ctx) ctx.log('Idle Dev: ' + text); };

const hasRemote = (dir) => new Promise((resolve) => execFile('git', ['-C', String(dir || '.'), 'remote'], { timeout: 5000 }, (e, out) => resolve(!e && !!String(out).trim())));

async function look(channel, now = Date.now()) {
  for (const task of tasks.list(channel)) {
    if (task.state === 'done' || !task.owner) continue;
    const dev = terminal.find(channel, task.owner.terminal);
    if (!dev) continue;
    const lv = livenessOf(dev, now);
    if (lv.state !== 'idle') continue;
    const dir = task.worktree || dev.cwd;
    const unpushed = (await hasRemote(dir)) ? await unpushedIn(dir, '') : null;
    const move = moveOf({ task: { state: task.state, pr: task.pr || null, refused: task.refused || null, told: task.told || null }, watch: !!config.get('prWatch'), dev: { live: lv.state, since: lv.since, turnAt: dev.turnAt || 0, denied: dev.denied || null }, unpushed: unpushed ? unpushed.count : 0, now, waitMs: WAIT_MS });
    if (!move) continue;
    delivery.save(channel, { key: 'idle-dev ' + task.id + ' ' + move.key, terminal: dev.id, sessionId: dev.sessionId, expiresAt: now + KEEP, text: move.text });
    task.told = move.key;
    tasks.save();
    log('Told the Dev of ' + (task.ticket || task.id) + ' (' + move.cause + ').');
  }
}

function tick() {
  (async () => { for (const channel of tasks.channels()) await look(channel); })().catch((e) => log(e.message));
}
function begin(relayCtx) {
  ctx = relayCtx;
  setInterval(tick, EVERY_MS).unref();
}

export { begin, look, tick };
