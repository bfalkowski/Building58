// The PM's scheduled sort of the Board. Every pmSortHours (Settings; 0 is
// off) the relay saves the sort brief for the newest running PM through relay/delivery.ts, so it is typed only
// when the PM is idle. It never runs while a start is in progress: a ticket starting, Autopilot starting one,
// or a PM check that Autopilot waits on. A sort that is due then waits, and is tried again every
// RETRY_MS. The relay also asks for a sort when Triage reaches 20 tickets, or grows by 10 since the
// last sort it sent (relay/pm-sort-plan.ts), at most once an hour and not while the PM is in a turn: it checks again when a ticket
// changes and every RETRY_MS while the PM is in a turn. What the PM may do is the PM trust rung, which the brief names: at Advise it only writes advice, and at Off nothing is asked.
import * as pmCheck from './pm-check.ts';
import { sortBrief } from './pm-check-brief.ts';
import * as pmApproveModule from './pm-approve.ts';
import * as config from './config.ts';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as trust from './pm-trust.ts';
import * as skills from './skills.ts';
import * as ticketsModule from './tickets.ts';
import * as autopilotModule from './autopilot.ts';
import { growthOf, lowered } from './pm-sort-plan.ts';
import path from 'path';
const CLI = path.join(import.meta.dirname, 'ticket.ts');

const UNIT_MS = Number(process.env.RELAY_PM_SORT_UNIT_MS) >= 1 ? Number(process.env.RELAY_PM_SORT_UNIT_MS) : 60 * 60 * 1000;
const RETRY_MS = Number(process.env.RELAY_PM_SORT_RETRY_MS) >= 1 ? Number(process.env.RELAY_PM_SORT_RETRY_MS) : 5000;
const KEY = 'pm-sort';
const due = new Set<any>();
const last = new Map<string, { at: number, count: number }>();
const grown = new Set<string>();
const gapTimers = new Map<string, any>();
let timer = null, ticked = Date.now();

const startInProgress = (channel) => ticketsModule.startingNow(channel) || autopilotModule.starting() || pmCheck.waiting(channel);

async function ask(channel) {
  if (trust.level() < trust.ADVISE) return { done: true, why: 'PM trust is Off.' };
  const pm = pmCheck.seat(channel);
  if (!pm) return { done: true, why: 'No PM is running.' };
  if (startInProgress(channel)) return { done: false, why: 'A start is in progress.' };
  const all = await ticketsModule.listAll(channel);
  if (!all.some((t) => ['triage', 'ready'].includes(t.status))) return { done: true, why: 'No ticket is in Triage or Ready.' };
  if (startInProgress(channel)) return { done: false, why: 'A start is in progress.' };
  delivery.save(channel, { key: KEY, terminal: pm.id, sessionId: pm.sessionId, text: skills.startWith(skills.start('pm'), sortBrief({ all, rung: trust.level(), cli: CLI, mayApprove: pmApproveModule.listed() })), expiresAt: Date.now() + 60 * 60 * 1000 });
  noteSent(channel, all.filter((t) => t.status === 'triage').length);
  return { done: true, sent: true };
}

function noteSent(channel, count, at = Date.now()) { last.set(channel, { at, count }); }

async function askGrown(channel, now = Date.now(), deps: { count?: number, inTurn?: boolean, send?: Function } = {}) {
  const pm = pmCheck.seat(channel);
  const count = deps.count ?? ticketsModule.triagedOf(channel).length;
  const inTurn = deps.inTurn ?? (!!pm && (pm.state === 'working' || pm.state === 'waiting'));
  const before = lowered(last.get(channel) || null, count);
  if (before) last.set(channel, before);
  const g = growthOf({ count, last: before, now, inTurn });
  if (g.act === 'wait') return { done: false, why: 'The PM is in a turn.' };
  if (g.act === 'none') return { done: true, why: 'Triage has not grown enough.', retryIn: g.retryIn };
  return (deps.send || ask)(channel);
}

async function flushGrown() {
  for (const channel of [...grown]) {
    let r;
    try { r = await askGrown(channel); } catch (e) { r = { done: true, why: e.message }; }
    if (r.done) grown.delete(channel);
    if (r.retryIn > 0 && !gapTimers.has(channel)) {
      const g = setTimeout(() => { gapTimers.delete(channel); noteGrowth(channel); }, r.retryIn);
      g.unref();
      gapTimers.set(channel, g);
    }
  }
  if (!grown.size && !due.size && timer) { clearInterval(timer); timer = null; }
}

function noteGrowth(channel) {
  grown.add(channel);
  if (!timer) { timer = setInterval(() => { flush(); flushGrown(); }, RETRY_MS); timer.unref(); }
  flushGrown();
}

async function flush() {
  for (const channel of [...due]) {
    let r;
    try { r = await ask(channel); } catch (e) { r = { done: true, why: e.message }; }
    if (r.done) due.delete(channel);
  }
  if (!due.size && !grown.size && timer) { clearInterval(timer); timer = null; }
}

function tick() {
  ticked = Date.now();
  if (!(config.get('pmSortHours') > 0)) return;
  for (const t of terminal.everyone()) if (t.role === 'pm') due.add(t.channel);
  if (!due.size) return;
  if (!timer) { timer = setInterval(() => { flush(); flushGrown(); }, RETRY_MS); timer.unref(); }
  flush();
}

function begin() {
  ticked = Date.now();
  config.every('pmSortHours', tick, 0, UNIT_MS, undefined, true);
  ticketsModule.onChange((channel) => noteGrowth(channel));
  config.onChange((names) => { if (names.includes('pmSortHours')) ticked = Date.now(); });
}
const nextAt = () => (config.get('pmSortHours') > 0 ? ticked + config.get('pmSortHours') * UNIT_MS : null);

export { begin, ask, askGrown, noteSent, nextAt, KEY };
