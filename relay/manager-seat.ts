// The manager's seat: the room keeps one manager session running, as it does the PM, and starts it again when it ends.
// It takes one of the three desks kept for the Lead, the PM and the manager (relay/terminal.ts), so workers keep six.
// Its token reaches only what the watch and the brake need (relay/token-routes.ts). A start that fails is tried
// again after RETRY_MS, with a longer wait each time, up to MAX_WAIT_MS. A seat that ends within STABLE_MS of
// starting counts as a failed try. The count clears only after one ran that long. Nothing starts while the relay
// closes or an update is under way. RELAY_MANAGER_SEAT=0 turns it off.
import path from 'path';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import { managerBrief } from './manager-brief.ts';
import * as skillsModule from './skills.ts';
import * as rulesModule from './rules.ts';
import * as seatReceipt from './seat-receipt.ts';
import { keeper } from './brief-parts.ts';
import type { Piece } from './brief-parts.ts';

import * as seatFolder from './seat-folder.ts';
const CLI = path.join(import.meta.dirname, 'ticket.ts');
const RETRY_MS = Number(process.env.RELAY_MANAGER_SEAT_RETRY_MS) >= 1 ? Number(process.env.RELAY_MANAGER_SEAT_RETRY_MS) : 5000;
const MAX_WAIT_MS = 60 * 1000;
const STABLE_MS = Number(process.env.RELAY_MANAGER_SEAT_STABLE_MS) >= 1 ? Number(process.env.RELAY_MANAGER_SEAT_STABLE_MS) : 30 * 1000;
const startedAt = new Map();
const tries = new Map();
const timers = new Map();
const starting = new Set();
let ctxOf = null;
const on = () => terminal.ENABLED && process.env.RELAY_MANAGER_SEAT !== '0';
const sits = (channel) => terminal.all(channel).some((t) => t.role === 'manager');

function later(channel) {
  if (timers.has(channel)) return;
  const t = setTimeout(() => { timers.delete(channel); ensure(channel); }, Math.min(MAX_WAIT_MS, RETRY_MS * 2 ** (tries.get(channel) || 0)));
  t.unref();
  timers.set(channel, t);
}
function ensure(channel) {
  if (!on() || !ctxOf || timers.has(channel) || starting.has(channel) || terminal.isClosing()) return;
  if (terminal.isUpdating()) { later(channel); return; }
  if (sits(channel)) return;
  starting.add(channel);
  try {
    const r = terminal.start(channel, { cwd: seatFolder.dirOf('manager'), title: 'Manager', role: 'manager' }, ctxOf);
    if (r.status < 400) {
      startedAt.set(channel, Date.now());
      ctxOf.log('Started the manager on ' + channel + '.');
      const sink: Piece[] = [], kept = keeper(sink);
      const typed = managerBrief({ cli: CLI, skills: kept('skills', skillsModule.brief('manager')) + kept('rules', rulesModule.brief()), sink });
      seatReceipt.record(r.body.sessionId, 'manager', sink);
      delivery.promptOnce(channel, r.body.id, typed, seatReceipt.done(r.body.sessionId, (problem) => { if (problem) ctxOf.log('The manager was not briefed: ' + problem); }));
      return;
    }
    tries.set(channel, (tries.get(channel) || 0) + 1);
    ctxOf.log('Could not start the manager on ' + channel + ': ' + ((r.body && r.body.message) || 'unknown') + ' It tries again.');
    later(channel);
  } finally { starting.delete(channel); }
}
function begin(channel, ctx) {
  if (!on() || !channel) return;
  ctxOf = ctx;
  terminal.onEnd((ch, t, code, closing) => {
    if (closing || t.role !== 'manager' || ch !== channel) return;
    const ran = Date.now() - (startedAt.get(channel) || 0);
    startedAt.delete(channel);
    if (ran < STABLE_MS) tries.set(channel, (tries.get(channel) || 0) + 1); else tries.delete(channel);
    ctx.log('The manager on ' + channel + ' ended. It starts again.');
    later(channel);
  });
  ensure(channel);
}

export { begin, ensure };
