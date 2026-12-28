// The gates for the person (ticket 1943, part 1 of epic 1931). A gate is a place where work stops for the person. Part 1 has two: an open PR
// that only the person may merge (a protected file, the constitution, CLAUDE.md), and tickets in Triage. Both are items of Needs you, and a gate
// is the item as Needs you shows it, so the digest and Needs you give the same list in the same order. relay/gates-plan.ts holds the rules.
//
// Each open gate has a row in the work table (relay/waits.ts, kind gate, owner you, step 4): reason is what it asks, answers the answers it
// takes, since when it opened, and lookAt when it reminds (the reminder time after the last digest, or after it opened when no digest has gone).
// The row is dropped when the gate leaves Needs you, whether the person answered it or dismissed it.
//
// One digest push through relay/alert.ts, never one for each gate: "waits on you for 3 things", one short line each, and a link to the room.
// It goes after gateCollectMinutes from the first gate, again when the list grows, and every gateRemindHours while a gate is open (0 sends no
// reminder). With no push channel set nothing is sent and nothing is kept, so the first digest goes when one is set. A digest that
// fails is not counted and is tried again after the collect time (at least a minute). The state is kept in RELAY_GATES_FILE (gates.json in the
// state folder), so a restart does not send again. The watch looks every 30 seconds (RELAY_GATES_TICK_MS for a test).
//
// Part 2 (ticket 2024) adds three gates: a workflow commit the room's App cannot push, a ticket that changed on GitHub after the person
// approved it, and a risky change that may need a rollback. A ticket that changed has a safe default: after gateDefaultHours (0, the
// default, is off) with no answer the relay parks the ticket once (tickets.parkAsRelay, with a note on the ticket), so Autopilot goes on
// with the next ticket. It tries again at the next look if the park failed. A gate with no default keeps reminding and is never dropped.
import * as state from './state.ts';
import { claim } from './lockfile.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as alert from './alert.ts';
import * as needsYou from './needs-you.ts';
import * as waits from './waits.ts';
import * as autopilot from './autopilot.ts';
import * as ticketsModule from './tickets.ts';
import { gatesOf, defaultsOf, defaultRan, planOf, sent, failed, digestOf } from './gates-plan.ts';

const FILE = state.file('gates.json', 'RELAY_GATES_FILE');
const EVERY_MS = Number(process.env.RELAY_GATES_TICK_MS) > 0 ? Number(process.env.RELAY_GATES_TICK_MS) : 30 * 1000;
const MIN_RETRY_MS = 60 * 1000;
const ownsFile = claim(FILE);
const store: Record<string, any> = ownsFile ? files.load(FILE, {}, files.isRecord) : {};

function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the gates to ' + FILE + ': ' + e.message); }
}

function table(gates, now, remindMs, sentAt) {
  const open = new Set(gates.map((g) => g.channel + ' ' + g.id));
  for (const row of waits.list()) {
    if (row.item.kind === 'gate' && !open.has(row.channel + ' ' + row.item.id)) waits.release(row.channel, 'gate', row.item.id);
  }
  for (const g of gates) {
    const before = waits.getItem(g.channel, 'gate', g.id), since = before ? Date.parse(before.since) : now;
    const from = Math.max(since, sentAt || 0);
    waits.hold(g.channel, { kind: 'gate', id: g.id, pr: g.pr }, 'asked', 'gate-' + g.kind, g.line, { at: since, lookAt: remindMs > 0 ? from + remindMs : undefined, answers: g.answers });
  }
}

let sweeping = false;
async function sweep(now = Date.now(), push = (what, opts) => alert.sendRetry(what, undefined, undefined, opts), channels = () => tasks.channels(), itemsOf = (channel, at) => needsYou.itemsOf(channel, at).shown, park = (channel, id, why) => ticketsModule.parkAsRelay(channel, id, why)) {
  if (sweeping) return;
  sweeping = true;
  try {
    const gates = channels().flatMap((channel) => gatesOf(itemsOf(channel, now), channel, new Set(itemsOf(channel, now).map((i) => i.pr).filter((pr) => pr && autopilot.slotReady(channel, pr)))));
    const collectMs = Number(config.get('gateCollectMinutes')) * 60000, remindMs = Number(config.get('gateRemindHours')) * 3600000;
    const before = JSON.stringify(store);
    const plan = planOf({ gates, state: store, now, collectMs, remindMs });
    let next = plan.state;
    if (plan.send && alert.configured()) {
      const d = digestOf(gates, alert.linkOf(process.env));
      next = (await push(d.body, { title: d.title, click: d.click })) ? sent(next, gates, now) : failed(next, now, Math.max(collectMs, MIN_RETRY_MS));
    }
    const limitMs = Number(config.get('gateDefaultHours')) * 3600000;
    const defaults = defaultsOf({ gates, state: store.defaults, now, limitMs });
    let dstate = defaults.state;
    for (const g of defaults.run) {
      const done = g.default === 'park' && g.ticket && (await park(g.channel, g.ticket, 'the change on GitHub got no answer in ' + config.get('gateDefaultHours') + ' hours.')).ok;
      if (done) dstate = defaultRan(dstate, g.id);
    }
    next = { ...next, defaults: dstate };
    table(gates.map((g) => ({ ...g, id: g.item })), now, remindMs, next.sentAt);
    for (const k of Object.keys(store)) delete store[k];
    Object.assign(store, next);
    if (JSON.stringify(store) !== before) save();
  } catch (e) { console.error('Gates digest: ' + e.message); } finally { sweeping = false; }
}

function begin() { setInterval(() => sweep(), EVERY_MS).unref(); }

export { begin, sweep, EVERY_MS };
