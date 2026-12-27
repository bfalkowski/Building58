// The work table (tickets 1940 and 1969, parts 1 and 2 of 3, of epic 1931): one row for each piece of work that waits, so nothing waits in silence.
// A row: { item: { kind, id }, channel, state, owner, code, reason, pr, since, lookAt, step, tries }.
//   item     what waits. kind task (id is the task's id), ticket (a ticket held: a proposal waits for the person, or the person marked it hold),
//            pm-check (a ticket the PM is asked to check before it starts), proposal (a session's proposal that waits for the PM, id P1, P2),
//            update (the Update that waits for a quiet moment, id update) and room (the room is paused, id pause). The last two use channel * (the whole room).
//   state    the item's state while it waits: a task's state (in_review, queued, changes_requested, waiting_on_you), held, asked, waiting or paused.
//   owner    who must act: relay, a session role (lead, pm, dev) or you.
//   code     why, as a word the relay can test: for a task in Waiting on you a hand-over reason of relay/autopilot-runs.ts, or stalled, dev-gone, silent,
//            question, reviewer-not-started, moved (a person or the Lead moved the card) or unknown (found at start with no row); for another task state
//            review, queued or changes-requested; and pm-check-held, proposal-open, marked-hold, pm-check, proposal-wait, update-wait, pause-person,
//            pause-manager, pause-usage-limit and pause-sign-in (WAITS gives each its owner and step).
//   reason   why, in words, for the page. Cut to one line.
//   since    when it began to wait, an ISO time. lookAt: when the relay looks again, an ISO time that is always set.
//   answers  only a gate (kind gate, id of its Needs you item, codes gate-merge, gate-triage and gate-triage-full, written by relay/gates.ts): the answers it takes. Its reason is what it asks, and lookAt is when it reminds.
//   step     the rung of the ladder it is on: 1 a relay rule, 2 a relay retry, 3 a session, 4 the person (OWNERS and WAITS give each code its start).
//   tries    how many times the ladder acted on it. A new row starts at 0, and a row put again for the same code keeps its count.
// The ladder's own owner and step of each code are in OWNERS and WAITS. A code that is in neither waits on the person at step 4.
// The table is one state file (waits.json, a record keyed by item) in relay/store.ts, so the Postgres store keeps it as its own
// table and the files store as a file, in the same shape. Each place that makes work wait writes its row in the same call that sets the state,
// before it saves: tasks.setState (every task state but building and done, TASK_CODES), relay/tickets.ts (the ticket store's update, for a proposal
// or the hold mark), relay/pm-check.ts, relay/proposals.ts, relay/update.ts and relay/pause.ts. The place that ends the wait drops the row (release).
// reconcile(tasks), at start, adds a row for a task found waiting with none and drops a row of a task that no longer waits; reconcileKind does
// the same for one kind of item in one channel (tickets and proposals). The clock is the module's own (setClock), so a test moves time by hand.
// Part 2 writes rows and reads them (list, get, getItem). Part 3 (ticket 1970) adds due(at) (the rows whose lookAt has come) and looked(row), which counts
// one look and sets the next lookAt, only while the row still has the lookAt it was read with, so a row is handled once for each look again time.
// The look again time of a row the relay owns is 5 minutes, or RELAY_WAITS_LOOK_MS (for tests). relay/ladder.ts is the loop, GET /waits (relay/waits-route.ts) reads list(), and office/waits.js shows it on the room page.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import { realClock } from './clock.ts';
import type { Clock } from './clock.ts';

const FILE = state.file('waits.json', 'RELAY_WAITS_FILE');
const RELAY_LOOK_MS = Number(process.env.RELAY_WAITS_LOOK_MS) || 5 * 60000, PERSON_LOOK_MS = 60 * 60000;
const REASON_CUT = 300;
let clock: Clock = realClock;
const setClock = (c: Clock) => { clock = c; };
const OWNERS: Record<string, [string, number]> = {
  'news-untold': ['relay', 1],
  silent: ['relay', 1],
  stalled: ['relay', 2],
  'dev-gone': ['relay', 2]
};
const WAITS: Record<string, [string, number]> = {
  review: ['relay', 1],
  queued: ['relay', 1],
  'changes-requested': ['dev', 3],
  'pm-check-held': ['you', 4],
  'proposal-open': ['you', 4],
  'marked-hold': ['you', 4],
  'pm-check': ['pm', 3],
  'proposal-wait': ['pm', 3],
  'update-wait': ['relay', 1],
  'pause-person': ['you', 4],
  'pause-manager': ['you', 4],
  'pause-usage-limit': ['relay', 1],
  'pause-sign-in': ['you', 4],
  'gate-merge': ['you', 4],
  'gate-triage': ['you', 4],
  'gate-triage-full': ['you', 4]
};
const TASK_CODES: Record<string, string> = { in_review: 'review', queued: 'queued', changes_requested: 'changes-requested' };
const NOT_WAITING = ['building', 'done'];

type Row = { item: { kind: string; id: string }, channel: string, state: string, owner: string, code: string, reason: string, pr: string | null, since: string, lookAt: string, step: number, tries: number, answers?: string[] };

const ownsFile = claim(FILE);
const rows: Record<string, Row> = files.load(FILE, {}, files.isRecordOf((r) => files.isRecord(r) && files.isRecord(r.item)));
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, rows);
  } catch (e) { console.error('Could not save the work table to ' + FILE + ': ' + e.message); }
}
const keyOf = (channel: string, kind: string, id: string) => channel + ' ' + kind + ' ' + id;
const ownerOf = (code: string): [string, number] => OWNERS[code] || WAITS[code] || ['you', 4];
const lookIn = (owner: string) => (owner === 'relay' ? RELAY_LOOK_MS : PERSON_LOOK_MS);
type Item = { kind: string; id: string; pr?: string | null };
type Options = { at?: number; lookAt?: number; answers?: string[] };
function hold(channel: string, item: Item, to: string, code: string, reason: string, options: Options = {}): Row {
  const key = keyOf(channel, item.kind, item.id);
  const [owner, step] = ownerOf(code);
  const at = options.at === undefined ? clock.now() : options.at;
  const before = rows[key];
  const same = before && before.code === code && before.state === to;
  const look = options.lookAt !== undefined && options.lookAt > at ? options.lookAt : at + lookIn(owner);
  rows[key] = {
    item: { kind: item.kind, id: item.id },
    channel,
    state: to,
    owner,
    code,
    reason: oneLine(reason || code, REASON_CUT),
    pr: item.pr || null,
    since: same ? before.since : new Date(at).toISOString(),
    lookAt: new Date(look).toISOString(),
    step,
    tries: same ? before.tries : 0,
    ...(options.answers ? { answers: options.answers } : {})
  };
  save();
  return rows[key];
}
function release(channel: string, kind: string, id: string): boolean {
  const key = keyOf(channel, kind, id);
  if (!rows[key]) return false;
  delete rows[key];
  save();
  return true;
}
const getItem = (channel: string, kind: string, id: string): Row | null => rows[keyOf(channel, kind, id)] || null;
const put = (channel: string, task: { id: string; pr?: string | null }, to: string, code: string, reason: string, at?: number): Row => hold(channel, { kind: 'task', id: task.id, pr: task.pr }, to, code, reason, { at });
const drop = (channel: string, task: { id: string }): boolean => release(channel, 'task', task.id);
const get = (channel: string, task: { id: string }): Row | null => getItem(channel, 'task', task.id);
const list = (): Row[] => Object.values(rows);
const due = (at: number = clock.now()): Row[] => list().filter((r) => Date.parse(r.lookAt) <= at);
function looked(row: Row): Row | null {
  const key = keyOf(row.channel, row.item.kind, row.item.id);
  const now = rows[key];
  if (!now || now.lookAt !== row.lookAt) return null;
  now.tries++;
  now.lookAt = new Date(clock.now() + lookIn(now.owner)).toISOString();
  save();
  return now;
}

function ticketHold(ticket: any): { code: string; reason: string } | null {
  if (!ticket) return null;
  const p = ticket.proposal;
  if (p && typeof p === 'object') {
    const what = (p.action || 'change') + (Array.isArray(p.ids) && p.ids.length ? ' ' + p.ids.join(', ') : '');
    if (p.by === 'relay') return { code: 'pm-check-held', reason: 'The relay holds it before the PM check, and a proposal to ' + what + ' waits for the person: ' + (p.why || 'no reason given') };
    return { code: 'proposal-open', reason: 'A proposal by ' + (p.by || 'a session') + ' to ' + what + ' waits for the person: ' + (p.why || 'no reason given') };
  }
  if (ticket.mark === 'hold' && ['triage', 'ready'].includes(ticket.status)) return { code: 'marked-hold', reason: 'The person marked it hold, so it does not start until they clear the mark.' };
  return null;
}
function syncTicket(channel: string, ticket: any): Row | null {
  const held = ticketHold(ticket);
  if (!held) { release(channel, 'ticket', String(ticket && ticket.id)); return null; }
  return hold(channel, { kind: 'ticket', id: String(ticket.id) }, 'held', held.code, held.reason);
}

type Want = { id: string; state: string; code: string; reason: string; pr?: string | null; at?: number; lookAt?: number };
function reconcileKind(channel: string, kind: string, wants: Want[]): { added: number; dropped: number } {
  let added = 0, dropped = 0;
  const wanted = new Set(wants.map((w) => keyOf(channel, kind, w.id)));
  for (const w of wants) {
    const before = getItem(channel, kind, w.id);
    if (before && before.code === w.code && before.state === w.state) continue;
    hold(channel, { kind, id: w.id, pr: w.pr }, w.state, w.code, w.reason, { at: w.at, lookAt: w.lookAt });
    added++;
  }
  for (const [key, row] of Object.entries(rows)) {
    if (row.channel === channel && row.item.kind === kind && !wanted.has(key)) { delete rows[key]; dropped++; }
  }
  if (dropped) save();
  return { added, dropped };
}
function reconcile(tasks: Record<string, any[]>): { added: number; dropped: number } {
  let added = 0, dropped = 0;
  const waiting = new Set<string>();
  for (const [channel, all] of Object.entries(tasks)) {
    for (const t of Array.isArray(all) ? all : []) {
      if (!t || NOT_WAITING.includes(t.state)) continue;
      const code = t.state === 'waiting_on_you' ? 'unknown' : TASK_CODES[t.state];
      if (!code) continue;
      waiting.add(keyOf(channel, 'task', t.id));
      if (get(channel, t)) continue;
      const moved = (t.history || []).filter((h) => h.type === 'moved' && h.to === t.state).pop();
      const when = moved && Date.parse(moved.at) ? Date.parse(moved.at) : clock.now();
      put(channel, t, t.state, code, (moved && moved.note) || (t.state === 'waiting_on_you' ? 'Found in Waiting on you with no row.' : 'Found in ' + t.state + ' with no row.'), when);
      added++;
    }
  }
  for (const [key, row] of Object.entries(rows)) {
    if (row.item.kind === 'task' && !waiting.has(key)) { delete rows[key]; dropped++; }
  }
  if (added || dropped) save();
  return { added, dropped };
}

export { put, drop, get, list, due, looked, reconcile, hold, release, getItem, reconcileKind, syncTicket, ticketHold, setClock, ownerOf, OWNERS, WAITS, TASK_CODES, NOT_WAITING, RELAY_LOOK_MS, PERSON_LOOK_MS, FILE };
export type { Row };
