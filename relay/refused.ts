// A reviewer refused by auto mode (ticket 2289) is stopped, and a fresh review of the same head starts once (relay/reviews.ts reviewRefused); a second refusal on the same head
// marks the PR's review failed with the command and the reason, one Needs you item (rules in relay/refused-plan.ts). A second refusal at ticket.ts verdict
// starts one more review with the verdict alone (ticket 2355). Each refusal of a reviewer logs a jam of kind review-post-refused, so Metrics counts them.
// A Dev refused by auto mode is marked refused (ticket 2276 part 2). Every 5 seconds, for each task that is building or at changes requested
// with a Dev session, relay/refused-plan.ts says what to do when the Dev is idle and its last tool call was refused (t.denied of relay/terminal.ts):
//   - a rule covers it (the rule-table row pr-create-refused, relay/rule-table.ts: gh pr create, the relay opens the PR, relay/pr-watch.ts): the
//     task keeps refused with handed false, and the Dev is told once, as a saved message (relay/delivery.ts), to stop;
//   - nothing covers it: the task keeps refused { command, reason, at } and moves to Waiting on you (waits code refused, step 4), with a
//     note that names the command and the reason, so Needs you shows one item (kind waiting) and the task is not building with an idle Dev.
// A Dev held by the PR hook with no review whose next call auto mode refused (relay/pr-gate.ts heldNoReview, ticket 2355) is sent the hold's
// line once more, as a saved message, and stays in building with a pr-create-refused jam; only its next refusal moves the task to Waiting on you.
// A second refusal of gh pr create by our own hold (relay/pr-gate.ts, deniedBy, read from the Dev's transcript) after a counted review counts as a refusal here (ticket 2312).
// The mark outlives t.denied, which the Dev's next prompt clears. When the Dev then takes a turn that ends with no refusal, the handed task
// goes back to building and the mark goes. A second look at the same refusal does nothing.
import * as tasks from './tasks.ts';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as table from './rule-table.ts';
import { livenessOf } from './liveness.ts';
import { moveOf, reviewerMoveOf } from './refused-plan.ts';
import * as reviews from './reviews.ts';
import * as jams from './jams.ts';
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

function heldBy(dev) {
  try {
    const file = seatSteps.fileOf(dev.cwd, dev.sessionId, process.env.CLAUDE_CONFIG_DIR);
    return file ? prGate.heldNoReview(fs.readFileSync(file, 'utf8'), dev.turnAt || 0) : null;
  } catch (e) { return null; }
}

function look(channel, now = Date.now()) {
  for (const task of tasks.list(channel)) {
    if (task.state === 'done' || !task.owner) continue;
    const dev = terminal.find(channel, task.owner.terminal);
    if (!dev) continue;
    const lv = livenessOf(dev, now), denied = dev.denied || (task.pr ? null : gateDenied(dev));
    const covered = !!denied && !!table.nextMove({ task: { id: task.id, state: task.state }, pr: null, dev: { state: lv.state }, denied, done: {}, now, wait: 0 });
    const move = moveOf({ task: { state: task.state, pr: task.pr || null, refused: task.refused || null }, dev: { live: lv.state, denied, turnAt: dev.turnAt || 0, held: denied && !covered && !task.pr ? heldBy(dev) : null }, covered });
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
    if (move.act === 'tell' || move.act === 'retry') {
      delivery.save(channel, { key: 'refused ' + task.id + ' ' + move.refused.at, terminal: dev.id, sessionId: dev.sessionId, expiresAt: now + KEEP, text: move.text });
      if (move.act === 'retry') jams.record(channel, { kind: 'pr-create-refused', ticket: task.ticket || undefined, fix: 'The relay sent the Dev the hold\'s line once more, not Needs you.', by: 'the relay', worker: 'mechanic' });
      log('Told the Dev of ' + (task.ticket || task.id) + ': ' + (oneLine(move.refused.command, 120) || 'a tool call') + ' was refused.');
      continue;
    }
    tasks.setState(channel, task, 'waiting_on_you', BY, move.why, undefined, { code: 'refused', why: move.why });
    log((task.ticket || task.id) + ': ' + move.why);
  }
}

function lookReviewers(channel, now = Date.now()) {
  for (const t of terminal.all(channel)) {
    if (!t.reviewOf || t.stopped) continue;
    const got = reviews.refusedOf(channel, t.reviewOf);
    const move = reviewerMoveOf({ rec: got, reviewer: { live: livenessOf(t, now).state, denied: t.denied || null, posted: t.posted || null } });
    if (!move) continue;
    const started = reviews.reviewRefused(channel, t.reviewOf, move);
    if (started || move.act === 'hand') jams.record(channel, { kind: 'review-post-refused', pr: t.reviewOf, fix: oneLine(move.act === 'hand' ? 'Refused again, so it waits for a person.' : move.refused.alone ? 'The relay started one review with the verdict command alone.' : 'The relay started a fresh review.', 200), by: 'the relay', worker: 'mechanic' });
    terminal.stop(t);
    log(t.reviewOf + ': ' + (move.act === 'hand' ? move.why : 'Stopped its reviewer, refused ' + oneLine(move.refused.command, 120) + '. A new review starts.'));
  }
}

function tick() {
  try { for (const channel of tasks.channels()) { look(channel); lookReviewers(channel); } } catch (e) { log(e.message); }
}
function begin(relayCtx) {
  ctx = relayCtx;
  setInterval(tick, EVERY_MS).unref();
}

export { begin, look, lookReviewers, tick };
