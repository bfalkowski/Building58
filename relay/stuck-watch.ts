// Three things that stop work and used to stay off the stuck list (716): a session behind a menu or a
// trust question, a background job that does nothing, and an idle PM with no ticket in Triage or Ready.
// Every few seconds this reads the same seats as Needs you (relay/needs-you.js), so the two agree, and
// raises each for relay/stuck.js once it has held for HOLD_MS: a menu or trust question and a stuck job
// for the person or the Lead to look at, an idle PM for the person. An item clears when its case ends.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const config = require('./config.js');
const terminal = require('./terminal.js');
const tasks = require('./tasks.js');
const stuck = require('./stuck.js');
import { oneLine } from './clean.ts';

const positive = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
const EVERY = () => positive('RELAY_STUCK_WATCH_MS', 10000);
const HOLD = () => positive('RELAY_STUCK_WATCH_HOLD_MS', 30000);
const PM_IDLE = () => config.get('pmTalkMinutes') * 60 * 1000;
const WATCHED = ['menu-open', 'stuck-job', 'pm-idle'];
const firstSeen = new Map();

function wantedOf(seats, now, board) {
  const out = [];
  for (const s of seats) {
    if (s.live === 'gone') continue;
    const who = oneLine(s.who, 40) || 'a session';
    if (s.screen === 'menu' || s.screen === 'trust') out.push({ kind: 'menu-open', id: 'menu ' + s.terminal, text: who + ' waits behind ' + (s.screen === 'trust' ? 'the question whether it trusts its folder' : 'a menu on its screen') + ', and nothing can type into it until someone answers.' });
    for (const j of s.stuckJobs || []) out.push({ kind: 'stuck-job', id: 'job ' + s.terminal + ' ' + j.pid, text: who + ' has a job that did nothing for ' + (Number(j.minutes) || 0) + ' min: ' + (oneLine(j.command, 120) || 'a command') + '. End it with End it or POST /floor/end-job.' });
    const quiet = now - Math.max(s.since || 0, s.typedAt || 0);
    if (s.role === 'PM' && s.live === 'idle' && board.empty && quiet >= PM_IDLE()) out.push({ kind: 'pm-idle', id: 'idle-pm ' + s.terminal, text: who + ' is idle, and no ticket waits in Triage or Ready. Talk to it or stop it.' });
  }
  return out;
}

async function look(channel, now) {
  const needs = require('./needs-you.js');
  const all = terminal.all(channel);
  const tasksOf = tasks.list(channel).filter((t) => t.state !== 'done');
  const seats = needs.seatsOf(channel, now, all, (t) => (t.task && tasksOf.find((x) => x.id === t.task)) || tasksOf.find((x) => x.owner && x.owner.terminal === t.id) || null);
  const quiet = (s) => now - Math.max(s.since || 0, s.typedAt || 0) >= PM_IDLE();
  const board = { empty: false };
  if (seats.some((s) => s.role === 'PM' && s.live === 'idle' && quiet(s))) {
    try {
      const listed = await require('./tickets.js').listAll(channel);
      board.empty = !listed.some((x) => x.status === 'triage' || x.status === 'ready');
    } catch (e) { console.error('Could not read the board to look for an idle PM on ' + channel + ': ' + e.message); }
  }
  const wanted = wantedOf(seats, now, board);
  const ids = new Set(wanted.map((w) => w.id));
  for (const w of wanted) {
    const key = channel + ' ' + w.id;
    if (!firstSeen.has(key)) firstSeen.set(key, now);
    if (now - firstSeen.get(key) >= HOLD()) stuck.raise(channel, { kind: w.kind, id: w.id, text: w.text, since: firstSeen.get(key) });
  }
  for (const key of [...firstSeen.keys()]) if (key.startsWith(channel + ' ') && !ids.has(key.slice(channel.length + 1))) firstSeen.delete(key);
  for (const i of stuck.list(channel)) if (WATCHED.includes(i.kind) && !ids.has(i.id)) stuck.clear(channel, i.id);
}

function begin() {
  const timer = setInterval(() => {
    for (const channel of tasks.channels()) look(channel, Date.now()).catch((e) => console.error('Could not look for stuck work on ' + channel + ': ' + e.message));
  }, EVERY());
  timer.unref();
}

export { begin, look, wantedOf };
