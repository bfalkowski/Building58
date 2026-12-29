// The spend cap per ticket (1362), off until the person turns on Spend cap per ticket in Settings. Rules: relay/spend-cap-plan.ts.
// Every 10 seconds (RELAY_SPEND_CAP_MS) it reads each Dev session of a task's ticket from its own transcript, as the games' round cap
// does (relay/seat-steps.ts, priced by shared/prices.js), and keeps the total on the task as spentUsd. At the warning share it
// notes the ticket once (the Floor row's spendCap shows the same). At the cap it stops the Dev and sets task.spendHold, which
// relay/tasks.ts resume refuses and relay/needs-you-plan.ts shows as one item.
//
//   POST /floor/spend-cap  { task, decision: 'resume' | 'keep', capUsd? }  the person only. resume sets the cap (capUsd, or double the cap)
//                          above the spend so far (finite, at most 10000, the Settings maximum) and within Total spend cap (409 spend_reserve), lifts the hold and resumes the Dev. keep leaves the Dev stopped and hides the item.
import fs from 'fs';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as terminal from './terminal.ts';
import * as history from './ticket-history.ts';
import * as seatSteps from './seat-steps.ts';
import * as ticketsModule from './tickets.ts';
import * as plan from './spend-cap-plan.ts';
import { BUILDING } from './building-states.ts';

const EVERY = () => (Number(process.env.RELAY_SPEND_CAP_MS) >= 50 ? Number(process.env.RELAY_SPEND_CAP_MS) : 10000);
const MAX_CAP_USD = 10000;
const read = new Map<string, { size: number; usd: number }>();

function spentOf(channel, task) {
  const sessions = history.devSessions(channel).filter((d) => d.ticket === task.ticket);
  const seen = new Set<string>();
  let usd = 0;
  const add = (cwd, sessionId) => {
    const file = seatSteps.fileOf(cwd, sessionId, process.env.CLAUDE_CONFIG_DIR);
    if (!file || seen.has(file)) return;
    seen.add(file);
    let size;
    try { size = fs.statSync(file).size; } catch (e) { return; }
    let got = read.get(file);
    if (!got || got.size !== size) read.set(file, (got = { size, usd: seatSteps.read(file, { steps: false }).usd }));
    usd += got.usd;
  };
  for (const d of sessions) add(d.cwd, d.sessionId);
  if (task.owner && task.owner.sessionId) add(task.worktree, task.owner.sessionId);
  return usd;
}

const capOf = (task) => task.spendCapUsd || config.get('spendCapUsd');
const levelOf = (task) => plan.levelOf({ on: config.get('spendCap'), capUsd: capOf(task), spentUsd: task.spentUsd, warnPercent: config.get('spendCapWarnPercent') });

function deskOf(task) {
  if (!task || task.spentUsd === undefined) return null;
  const level = task.spendHold ? 'stop' : levelOf(task);
  if (level === 'off') return null;
  const capUsd = capOf(task);
  return { level, spentUsd: task.spentUsd, capUsd, words: level === 'ok' ? null : plan.money(task.spentUsd) + ' of the ' + plan.money(capUsd) + ' spend cap' + (level === 'stop' ? ': stopped' : '') };
}

function check(channel) {
  if (!config.get('spendCap')) return;
  let changed = false;
  for (const task of tasks.list(channel)) {
    if (!task.ticket || task.spendHold || !BUILDING.includes(task.state)) continue;
    const dev = terminal.find(channel, task.owner && task.owner.terminal);
    if (!dev) continue;
    const spent = spentOf(channel, task);
    if (spent !== task.spentUsd) { task.spentUsd = spent; changed = true; }
    const level = levelOf(task), capUsd = capOf(task);
    if (level === 'warn' && !task.spendWarned) {
      task.spendWarned = true; changed = true;
      ticketsModule.noteAsRelay(channel, task.ticket, 'Spend warning: ' + plan.money(spent) + ' of the ' + plan.money(capUsd) + ' spend cap (' + config.get('spendCapWarnPercent') + '%). At the cap its Dev is stopped.').catch(() => {});
    } else if (level === 'stop') {
      task.spendHold = { at: new Date().toISOString(), spentUsd: spent, capUsd, kept: false };
      tasks.record(task, { type: 'note', note: 'The Dev was stopped at the spend cap: ' + plan.money(spent) + ' of ' + plan.money(capUsd) + '.' });
      terminal.stop(dev);
      changed = true;
      ticketsModule.noteAsRelay(channel, task.ticket, 'The Dev was stopped at the spend cap: ' + plan.money(spent) + ' of ' + plan.money(capUsd) + '. The person can raise the cap and resume, or keep it stopped.').catch(() => {});
    }
  }
  if (changed) tasks.save();
}

function decide(channel, body, ctx): [number, any] {
  const key = String(body.task || '');
  const task = tasks.list(channel).find((t) => t.id === key || (t.ticket && t.ticket === key));
  if (!task || !task.spendHold) return [404, { ok: false, error: 'no_spend_hold', message: 'No task of that id was stopped at its spend cap.' }];
  const hold = task.spendHold;
  if (body.decision === 'keep') {
    hold.kept = true;
    tasks.record(task, { type: 'note', note: 'The person kept the Dev stopped at its spend cap.' });
    tasks.save();
    return [200, { ok: true, task: key, kept: true }];
  }
  if (body.decision !== 'resume') return [400, { ok: false, error: 'bad_param', message: 'decision is resume or keep.' }];
  const capUsd = body.capUsd === undefined ? plan.raiseTo(hold.capUsd, hold.spentUsd) : Number(body.capUsd);
  if (!Number.isFinite(capUsd) || capUsd > MAX_CAP_USD) return [400, { ok: false, error: 'bad_cap', message: 'The new cap must be a number of dollars, at most $' + MAX_CAP_USD + '.' }];
  if (!(capUsd > hold.spentUsd)) return [400, { ok: false, error: 'bad_cap', message: 'The new cap must be above the $' + hold.spentUsd.toFixed(2) + ' already spent, or the Dev would stop again at once.' }];
  const noRoom = tasks.reserveProblem(channel, task, capUsd);
  if (noRoom) return [409, { ok: false, error: 'spend_reserve', message: noRoom }];
  const was = { cap: task.spendCapUsd, warned: task.spendWarned };
  delete task.spendHold; task.spendCapUsd = capUsd; task.spendWarned = false;
  const [status, out] = tasks.resume(channel, task, {}, ctx, 'you');
  if (status >= 400) {
    task.spendHold = hold; task.spendCapUsd = was.cap; task.spendWarned = was.warned;
    return [status, out];
  }
  tasks.record(task, { type: 'note', note: 'The person raised the spend cap to ' + plan.money(capUsd) + ' and resumed the Dev.' });
  tasks.save();
  return [200, { ok: true, task: key, capUsd }];
}

function start(channel) {
  setInterval(() => { try { check(channel); } catch (e) { console.error('The spend cap check failed: ' + e.message); } }, EVERY()).unref();
}

export { check, decide, deskOf, spentOf, start };
