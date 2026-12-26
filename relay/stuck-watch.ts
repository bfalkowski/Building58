// Three things that stop work and used to stay off the stuck list (716): a session behind a menu or a
// trust question, a background job that does nothing, and an idle PM with no ticket in Triage or Ready.
// Every few seconds this reads the same seats as Needs you (relay/needs-you.ts), so the two agree, and
// raises each for relay/stuck.ts once it has held for HOLD_MS: a menu or trust question and a stuck job
// for the person or the Lead to look at, an idle PM for the person. While Let the Lead unstick the board is on,
// it also raises, for the Lead, a Dev that stopped on its task with no PR (dev-idle, id dev-stopped) and a task in
// Waiting on you whose Dev is idle (waits-on-state, id dev-waits). Needs you holds those two back for the Lead
// for Give the Lead first for minutes (relay/needs-you-plan.ts). An item clears when its case ends.
import { oneLine } from './clean.ts';
import * as config from './config.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import { BUILDING } from './building-states.ts';
import * as stuck from './stuck.ts';
import * as needsYouModule from './needs-you.ts';
import * as ticketsModule from './tickets.ts';

const positive = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
const EVERY = () => positive('RELAY_STUCK_WATCH_MS', 10000);
const HOLD = () => positive('RELAY_STUCK_WATCH_HOLD_MS', 30000);
const PM_IDLE = () => config.get('pmTalkMinutes') * 60 * 1000;
const WATCHED = /^(menu|job|idle-pm|dev-stopped|dev-waits) /;
const firstSeen = new Map();

const setupHolds = (t) => !!(t.setup && (t.setup.state === 'running' || (t.setup.ok === false && t.briefed === false)));

function wantedOf(seats, now, board, tasksOf = [], leadFirst = false) {
  const out = [];
  for (const s of seats) {
    if (s.live === 'gone') continue;
    const who = oneLine(s.who, 40) || 'a session';
    if (s.screen === 'menu' || s.screen === 'trust') out.push({ kind: 'menu-open', id: 'menu ' + s.terminal, text: who + ' waits behind ' + (s.screen === 'trust' ? 'the question whether it trusts its folder' : 'a menu on its screen') + ', and nothing can type into it until someone answers.' });
    for (const j of s.stuckJobs || []) out.push({ kind: 'stuck-job', id: 'job ' + s.terminal + ' ' + j.pid, text: who + ' has a job that did nothing for ' + (Number(j.minutes) || 0) + ' min: ' + (oneLine(j.command, 120) || 'a command') + '. End it with End it or POST /floor/end-job.' });
    const quiet = now - Math.max(s.since || 0, s.typedAt || 0);
    if (s.role === 'PM' && s.live === 'idle' && board.empty && quiet >= PM_IDLE()) out.push({ kind: 'pm-idle', id: 'idle-pm ' + s.terminal, text: who + ' is idle, and no ticket waits in Triage or Ready. Talk to it or stop it.' });
    const task = s.task ? tasksOf.find((x) => x.id === s.task) : null;
    if (leadFirst && task && s.role === 'Dev' && s.live === 'idle' && !s.fresh && !s.continuing) {
      const name = oneLine(task.ticket, 20) || 'task ' + oneLine(task.id, 20);
      if (BUILDING.includes(task.state) && !task.pr && !setupHolds(task)) out.push({ kind: 'dev-idle', id: 'dev-stopped ' + s.terminal, text: who + ' stopped on ' + name + ' with no PR. Prompt it, or bring back another Dev.' });
      if (task.state === 'waiting_on_you') out.push({ kind: 'waits-on-state', id: 'dev-waits ' + s.terminal, text: name + ' is in Waiting on you and ' + who + ' is idle. Find what it waits for and move it.' });
    }
  }
  return out;
}

async function look(channel, now) {
  const needs = needsYouModule;
  const all = terminal.all(channel);
  const tasksOf = tasks.list(channel).filter((t) => t.state !== 'done');
  const seats = needs.seatsOf(channel, now, all, (t) => (t.task && tasksOf.find((x) => x.id === t.task)) || tasksOf.find((x) => x.owner && x.owner.terminal === t.id) || null);
  const quiet = (s) => now - Math.max(s.since || 0, s.typedAt || 0) >= PM_IDLE();
  const board = { empty: false };
  if (seats.some((s) => s.role === 'PM' && s.live === 'idle' && quiet(s))) {
    try {
      const listed = await ticketsModule.listAll(channel);
      board.empty = !listed.some((x) => x.status === 'triage' || x.status === 'ready');
    } catch (e) { console.error('Could not read the board to look for an idle PM on ' + channel + ': ' + e.message); }
  }
  const wanted = wantedOf(seats, now, board, tasksOf, !!config.get('leadUnstick'));
  const ids = new Set(wanted.map((w) => w.id));
  for (const w of wanted) {
    const key = channel + ' ' + w.id;
    if (!firstSeen.has(key)) firstSeen.set(key, now);
    if (now - firstSeen.get(key) >= HOLD()) stuck.raise(channel, { kind: w.kind, id: w.id, text: w.text, since: firstSeen.get(key) });
  }
  for (const key of [...firstSeen.keys()]) if (key.startsWith(channel + ' ') && !ids.has(key.slice(channel.length + 1))) firstSeen.delete(key);
  for (const i of stuck.list(channel)) if (WATCHED.test(i.id) && !ids.has(i.id)) stuck.clear(channel, i.id);
}

function begin() {
  const timer = setInterval(() => {
    for (const channel of tasks.channels()) look(channel, Date.now()).catch((e) => console.error('Could not look for stuck work on ' + channel + ': ' + e.message));
  }, EVERY());
  timer.unref();
}

export { begin, look, wantedOf };
