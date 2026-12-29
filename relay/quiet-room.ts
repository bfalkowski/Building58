// The quiet-room watchdog: the room must not stay quiet for hours until the person asks. Each minute, for each channel where
// Autopilot is on and the room is not paused, relay/quiet-room-plan.ts judges whether it is quiet: work is left (an approved Ready
// ticket Autopilot may start, or an open task with a PR), and for quietRoomMinutes (Settings, default 30, 0 turns it off) no session
// was in a turn and no PR merged. The plan holds the rule and its tests (relay/test/quiet-room-plan.test.ts).
//   First pass of a quiet period: the relay runs the mechanic (relay/mechanic.ts), the fixes it already knows.
//   Second pass, still quiet: Needs you shows one item (kind quiet-room) with the time, Autopilot's idle line and what waits,
//   a jam is logged by 'the relay', kind other, "quiet-room: " and the reason, and one push goes through relay/alert.ts
//   (the one push channel, NTFY_TOPIC or RELAY_ALERT_URL; with none set nothing is sent), and one more every 6 hours.
//   Held tickets count as work left too (Triage, or Ready but not startable, each with its cause from autopilotPlan.waitsWhy):
//   with none startable and no task being built, the item comes after 15 minutes and the push and the jam after quietRoomMinutes.
//   Work that moves again ends the period and the item goes. With no approved work and no open PR, Needs you shows
//   "Autopilot has nothing it may start" and nothing is pushed.
// The merge limit of the day, a pause and Autopilot off are not quiet. The Needs you state is kept in memory, and each quiet period is also noted in the metrics store (relay/metrics.ts noteQuiet), so its minutes survive a restart.
// The push is a short title (the ticket and "room is quiet") and one sentence, never Autopilot's long line, and never a key.
import * as tasks from './tasks.ts';
import * as tickets from './tickets.ts';
import * as terminal from './terminal.ts';
import * as pause from './pause.ts';
import * as config from './config.ts';
import * as alert from './alert.ts';
import * as jams from './jams.ts';
import * as metrics from './metrics.ts';
import * as autopilot from './autopilot.ts';
import * as mechanic from './mechanic.ts';
import * as autopilotPlan from './autopilot-plan.ts';
import { livenessOf } from './liveness.ts';
import { mergedAtOf } from './merged-at.ts';
import { planOf, sent, retry } from './quiet-room-plan.ts';

const EVERY_MS = Number(process.env.RELAY_QUIET_ROOM_TICK_MS) > 0 ? Number(process.env.RELAY_QUIET_ROOM_TICK_MS) : 60 * 1000;
const BOOT = Date.now();
const BY = 'the relay';
const kept: Record<string, any> = {};
const shown: Record<string, any> = {};

function activeAtOf(channel, now) {
  let at = BOOT;
  for (const t of terminal.everyone()) {
    if (t.channel !== channel) continue;
    const busy = ['working', 'job', 'quiet'].includes(livenessOf(t, now).state);
    at = Math.max(at, busy ? now : Number(t.lastActAt) || 0);
  }
  return at;
}

async function factsOf(channel, now) {
  const view = autopilot.view(channel);
  const list = tasks.list(channel);
  const prs = list.filter((t) => t.pr && t.state !== 'done' && !tasks.prMerged(channel, t)).map((t) => ({ ticket: t.ticket || null, pr: t.pr }));
  const looks = view.on && !pause.isPaused();
  const all = looks ? await tickets.listAll(channel) : [];
  const hasTask = (t) => !!tasks.ofTicket(channel, t.id);
  const next = looks ? autopilotPlan.nextTicket(all, (t) => hasTask(t), view.only) : null;
  const held = all.filter((t) => ['triage', 'ready'].includes(t.status) && !hasTask(t) && autopilotPlan.allowed(t, view.only)).map((t) => ({ id: String(t.id), why: autopilotPlan.waitsWhy(t, all) })).filter((h) => h.why);
  const building = tasks.building(channel) > 0;
  return {
    now, on: view.on, paused: pause.isPaused(), limitReached: view.maxMerges > 0 && view.mergedToday >= view.maxMerges,
    ready: next ? [next.id] : [], prs, held, building, idle: view.idle,
    activeAt: activeAtOf(channel, now), mergedAt: Math.max(0, ...list.map((t) => Date.parse(mergedAtOf(t)) || 0)),
    quietMs: Number(config.get('quietRoomMinutes')) * 60000, canPush: alert.configured(),
  };
}

let sweeping = false;
async function sweep(now = Date.now(), push = (body, title?) => alert.sendRetry(body, undefined, undefined, { title }), channels = () => tasks.channels(), look = factsOf, fix = () => mechanic.tick()) {
  if (sweeping) return;
  sweeping = true;
  try {
    for (const channel of channels()) {
      const facts = await look(channel, now);
      const plan = planOf({ ...facts, track: kept[channel] || null });
      if (plan.track) kept[channel] = plan.track; else delete kept[channel];
      if (plan.item) shown[channel] = plan.item; else delete shown[channel];
      if (plan.period) metrics.noteQuiet(channel, plan.period.since, plan.period.from, now, plan.period.work);
      if (plan.tryFix) await fix();
      if (plan.jam) jams.record(channel, { kind: 'other', by: BY, since: new Date(plan.jam.since).toISOString(), fix: plan.jam.fix });
      if (plan.push) {
        const ok = await push('Open the room: Autopilot has stopped with work left.', (plan.push.ticket ? plan.push.ticket + ' ' : '') + (plan.push.n > 1 ? 'room still quiet' : 'room is quiet'));
        kept[channel] = (ok ? sent : retry)(kept[channel], now);
      }
    }
  } catch (e) { console.error('Quiet room: ' + e.message); } finally { sweeping = false; }
}

const needsOf = (channel) => (shown[channel] ? [shown[channel]] : []);

function begin() { setInterval(() => sweep(), EVERY_MS).unref(); }

export { begin, sweep, needsOf, EVERY_MS };
