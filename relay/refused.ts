// A Dev refused by auto mode is marked refused (ticket 2276 part 2). Every 5 seconds, for each task that is building or at changes requested
// with a Dev session, relay/refused-plan.ts says what to do when the Dev is idle and its last tool call was refused (t.denied of relay/terminal.ts):
//   - a rule covers it (the rule-table row pr-create-refused, relay/rule-table.ts: gh pr create, the relay opens the PR, relay/pr-watch.ts): the
//     task keeps refused with handed false, and the Dev is told once, as a saved message (relay/delivery.ts), to stop;
//   - nothing covers it: the task keeps refused { command, reason, at } and moves to Waiting on you (waits code refused, step 4), with a
//     note that names the command and the reason, so Needs you shows one item (kind waiting) and the task is not building with an idle Dev.
// A second refusal of gh pr create by our own hold (relay/pr-gate.ts, deniedBy, read from the Dev's transcript) after a counted review counts as a refusal here (ticket 2312).
// The mark outlives t.denied, which the Dev's next prompt clears. When the Dev then takes a turn that ends with no refusal, the handed task
// goes back to building and the mark goes. A second look at the same refusal does nothing.
import * as tasks from './tasks.ts';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as table from './rule-table.ts';
import { livenessOf } from './liveness.ts';
import { moveOf } from './refused-plan.ts';
import * as seatSteps from './seat-steps.ts';
import * as prGate from './pr-gate.ts';
import fs from 'fs';
import { oneLine } from './clean.ts';

const EVERY_MS = Number(process.env.RELAY_REFUSED_TICK_MS) > 0 ? Number(process.env.RELAY_REFUSED_TICK_MS) : 5000;
const BY = 'the relay';
const KEEP = 12 * 60 * 60 * 1000;
let ctx = null;
const log = (text) => { if (ctx) ctx.log('Refused: ' + text); };

function gateDenied(dev) {
  try {
    const file = seatSteps.fileOf(dev.cwd, dev.sessionId, process.env.CLAUDE_CONFIG_DIR);
    return file ? prGate.deniedBy(fs.readFileSync(file, 'utf8'), dev.turnAt || 0) : null;
  } catch (e) { return null; }
}

function look(channel, now = Date.now()) {
  for (const task of tasks.list(channel)) {
    if (task.state === 'done' || !task.owner) continue;
    const dev = terminal.find(channel, task.owner.terminal);
    if (!dev) continue;
    const lv = livenessOf(dev, now), denied = dev.denied || (task.pr ? null : gateDenied(dev));
    const covered = !!denied && !!table.nextMove({ task: { id: task.id, state: task.state }, pr: null, dev: { state: lv.state }, denied, done: {}, now, wait: 0 });
    const move = moveOf({ task: { state: task.state, pr: task.pr || null, refused: task.refused || null }, dev: { live: lv.state, denied, turnAt: dev.turnAt || 0 }, covered });
    if (!move) continue;
    if (move.act === 'drop') { delete task.refused; tasks.save(); continue; }
    if (move.act === 'clear') {
      const back = task.refused.from || 'building';
      delete task.refused;
      tasks.setState(channel, task, back, BY, 'Its Dev took a turn after auto mode refused it and ended it with no refusal, so the task is back.');
      continue;
    }
    task.refused = move.refused;
    tasks.save();
    if (move.act === 'tell') {
      delivery.save(channel, { key: 'refused ' + task.id + ' ' + move.refused.at, terminal: dev.id, sessionId: dev.sessionId, expiresAt: now + KEEP, text: move.text });
      log('Told the Dev of ' + (task.ticket || task.id) + ': ' + oneLine(move.refused.command, 120) + ' was refused.');
      continue;
    }
    tasks.setState(channel, task, 'waiting_on_you', BY, move.why, undefined, { code: 'refused', why: move.why });
    log((task.ticket || task.id) + ': ' + move.why);
  }
}

function tick() {
  try { for (const channel of tasks.channels()) look(channel); } catch (e) { log(e.message); }
}
function begin(relayCtx) {
  ctx = relayCtx;
  setInterval(tick, EVERY_MS).unref();
}

export { begin, look, tick };
