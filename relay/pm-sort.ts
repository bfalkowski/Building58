// The PM's scheduled sort of the Board. Every pmSortHours (Settings; 0 is
// off) the relay saves the sort brief for the newest running PM through relay/delivery.ts, so it is typed only
// when the PM is idle. It never runs while a start is in progress: a ticket starting, Autopilot starting one,
// or a PM check that Autopilot waits on. A sort that is due then waits, and is tried again every
// RETRY_MS. What the PM may do is the PM trust rung, which the brief names: at Advise it only writes advice, and at Off nothing is asked.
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
import path from 'path';
const CLI = path.join(import.meta.dirname, 'ticket.ts');

const UNIT_MS = Number(process.env.RELAY_PM_SORT_UNIT_MS) >= 1 ? Number(process.env.RELAY_PM_SORT_UNIT_MS) : 60 * 60 * 1000;
const RETRY_MS = Number(process.env.RELAY_PM_SORT_RETRY_MS) >= 1 ? Number(process.env.RELAY_PM_SORT_RETRY_MS) : 5000;
const KEY = 'pm-sort';
const due = new Set<any>();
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
  delivery.save(channel, { key: KEY, terminal: pm.id, sessionId: pm.sessionId, text: skills.startWith(skills.slash('pm', skills.TRIAGE), sortBrief({ all, rung: trust.level(), cli: CLI, mayApprove: pmApproveModule.listed() })), expiresAt: Date.now() + 60 * 60 * 1000 });
  return { done: true, sent: true };
}

async function flush() {
  for (const channel of [...due]) {
    let r;
    try { r = await ask(channel); } catch (e) { r = { done: true, why: e.message }; }
    if (r.done) due.delete(channel);
  }
  if (!due.size && timer) { clearInterval(timer); timer = null; }
}

function tick() {
  ticked = Date.now();
  if (!(config.get('pmSortHours') > 0)) return;
  for (const t of terminal.everyone()) if (t.role === 'pm') due.add(t.channel);
  if (!due.size) return;
  if (!timer) { timer = setInterval(flush, RETRY_MS); timer.unref(); }
  flush();
}

function begin() {
  ticked = Date.now();
  config.every('pmSortHours', tick, 0, UNIT_MS);
  config.onChange((names) => { if (names.includes('pmSortHours')) ticked = Date.now(); });
}
const nextAt = () => (config.get('pmSortHours') > 0 ? ticked + config.get('pmSortHours') * UNIT_MS : null);

export { begin, ask, nextAt, KEY };
