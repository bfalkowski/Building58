// The work table (ticket 1940, part 1 of 3, of epic 1931): one row for each piece of work that waits, so nothing waits in silence.
// A row: { item: { kind, id }, channel, state, owner, code, reason, pr, since, lookAt, step, tries }.
//   item     what waits: kind task (id is the task's id). Ticket, PR and gate rows come with ticket 1969.
//   state    the task's state while it waits. Part 1 writes waiting_on_you only.
//   owner    who must act: relay, a session role (lead, pm) or you.
//   code     why, as a word the relay can test: a hand-over reason of relay/autopilot-runs.ts, or stalled, dev-gone, silent,
//            question, reviewer-not-started, moved (a person or the Lead moved the card) or unknown (found at start with no row).
//   reason   why, in words, for the page. Cut to one line.
//   since    when it began to wait, an ISO time. lookAt: when the relay looks again, an ISO time that is always set.
//   step     the rung of the ladder it is on: 1 a relay rule, 2 a relay retry, 3 a session, 4 the person (OWNERS gives each code its start).
//   tries    how many times the ladder acted on it. A new row starts at 0, and a row put again for the same code keeps its count.
// The ladder's own owner and step of each code are in OWNERS. A code that is not there waits on the person at step 4.
// The table is one state file (waits.json, a record keyed by item) in relay/store.ts, so the Postgres store keeps it as its own
// table and the files store as a file, in the same shape. put and drop are called by tasks.setState, in the same call that sets
// the task's state and before the task is saved, so a task is never saved in waiting_on_you without its row. reconcile(tasks),
// at start, adds a row for a task found in waiting_on_you with none (code unknown, from its last move) and drops a row of a task
// that no longer waits there. Part 1 writes rows and reads them (list, get). The loop that acts on a due row, GET /waits and the
// room page come with ticket 1970.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';

const FILE = state.file('waits.json', 'RELAY_WAITS_FILE');
const RELAY_LOOK_MS = 5 * 60000, PERSON_LOOK_MS = 60 * 60000;
const REASON_CUT = 300;
const OWNERS: Record<string, [string, number]> = {
  'news-untold': ['relay', 1],
  silent: ['relay', 1],
  stalled: ['relay', 2],
  'dev-gone': ['relay', 2]
};

type Row = { item: { kind: string; id: string }, channel: string, state: string, owner: string, code: string, reason: string, pr: string | null, since: string, lookAt: string, step: number, tries: number };

const ownsFile = claim(FILE);
const rows: Record<string, Row> = files.load(FILE, {}, files.isRecordOf((r) => files.isRecord(r) && files.isRecord(r.item)));
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, rows);
  } catch (e) { console.error('Could not save the work table to ' + FILE + ': ' + e.message); }
}
const keyOf = (channel: string, kind: string, id: string) => channel + ' ' + kind + ' ' + id;
const ownerOf = (code: string): [string, number] => OWNERS[code] || ['you', 4];
const lookIn = (owner: string) => (owner === 'relay' ? RELAY_LOOK_MS : PERSON_LOOK_MS);
function put(channel: string, task: { id: string; pr?: string | null }, to: string, code: string, reason: string, at: number = Date.now()): Row {
  const key = keyOf(channel, 'task', task.id);
  const [owner, step] = ownerOf(code);
  const before = rows[key];
  const same = before && before.code === code && before.state === to;
  rows[key] = {
    item: { kind: 'task', id: task.id },
    channel,
    state: to,
    owner,
    code,
    reason: oneLine(reason || code, REASON_CUT),
    pr: task.pr || null,
    since: same ? before.since : new Date(at).toISOString(),
    lookAt: new Date(at + lookIn(owner)).toISOString(),
    step,
    tries: same ? before.tries : 0
  };
  save();
  return rows[key];
}
function drop(channel: string, task: { id: string }): boolean {
  const key = keyOf(channel, 'task', task.id);
  if (!rows[key]) return false;
  delete rows[key];
  save();
  return true;
}
const get = (channel: string, task: { id: string }): Row | null => rows[keyOf(channel, 'task', task.id)] || null;
const list = (): Row[] => Object.values(rows);
function reconcile(tasks: Record<string, any[]>, at: number = Date.now()): { added: number; dropped: number } {
  let added = 0, dropped = 0;
  const waiting = new Set<string>();
  for (const [channel, all] of Object.entries(tasks)) {
    for (const t of Array.isArray(all) ? all : []) {
      if (!t || t.state !== 'waiting_on_you') continue;
      waiting.add(keyOf(channel, 'task', t.id));
      if (get(channel, t)) continue;
      const moved = (t.history || []).filter((h) => h.type === 'moved' && h.to === 'waiting_on_you').pop();
      put(channel, t, 'waiting_on_you', 'unknown', (moved && moved.note) || 'Found in Waiting on you with no row.', moved && Date.parse(moved.at) ? Date.parse(moved.at) : at);
      added++;
    }
  }
  for (const [key, row] of Object.entries(rows)) {
    if (row.item.kind === 'task' && !waiting.has(key)) { delete rows[key]; dropped++; }
  }
  if (added || dropped) save();
  return { added, dropped };
}

export { put, drop, get, list, reconcile, ownerOf, OWNERS, RELAY_LOOK_MS, PERSON_LOOK_MS, FILE };
export type { Row };
