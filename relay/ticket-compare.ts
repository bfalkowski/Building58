// The ticket mirror's compare tool (ticket 2159, part 2 of 2150). compare(room, mirrorStore, mirror) reads each ticket the mirror
// holds in both stores and lists each difference in title, body, status, priority, notes and blockers, as
// { channel, id, mirrorId, field, room, mirror }. It only reads: an edit a person made in the mirror (Jira) is listed here and is
// never taken into the room. A ticket with a write still in the queue is skipped, since its difference is the write on its way.
// An open ticket the mirror does not hold is a difference of field 'ticket' (room 'present', mirror 'missing'), and a mirror ticket
// the map does not know is one with room 'missing'. Notes are compared by author and text, blockers by room id (a mirror id is
// turned back through the map).
//   create(room, mirrorStore, mirror, options)  { run, begin, view }. run() compares every channel the mirror knows, keeps the time and
//     the count in ticket-compare.json (RELAY_TICKET_COMPARE_FILE) and answers { at, count, differences }. begin() runs it once a day on
//     the clock (a day after the last run kept in the file, at once when none), and a run that fails is logged and tried the next day.
//   view() is { tickets, queue, oldest, stuck, compare: { at, count } | null }; stuck is true when the oldest unsent write is older than 15 minutes (Health shows it red, ticket 2253): the mirror line on Health (GET /health and Metrics health.mirror).
import * as state from './state.ts';
import * as files from './store.ts';
import { realClock } from './clock.ts';
import type { Clock } from './clock.ts';
import { MIRROR_MS as STUCK_MS } from './store-health-plan.ts';

type Difference = { channel: string; id: string; mirrorId: string | null; field: string; room: unknown; mirror: unknown };
const DAY_MS = 24 * 60 * 60 * 1000;
const FIELDS = ['title', 'body', 'status', 'priority'];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const notesOf = (t: any) => (Array.isArray(t && t.notes) ? t.notes : []).map((n: any) => ({ by: n && n.by, text: n && n.text }));
const blockersOf = (t: any, roomOf: Record<string, string>) => (Array.isArray(t && t.blockedBy) ? t.blockedBy : []).map((b: string) => roomOf[String(b)] || String(b)).sort();

function diff(channel: string, roomList: any[], mirrorList: any[], ids: Record<string, string>, skip: Set<string>): Difference[] {
  const out: Difference[] = [], theirs = new Map(mirrorList.map((t) => [t.id, t])), roomOf = Object.fromEntries(Object.entries(ids).map(([r, m]) => [m, r]));
  const seen = new Set<string>();
  for (const t of roomList) {
    const mid = ids[t.id], m = mid ? theirs.get(mid) : null;
    if (mid) seen.add(mid);
    if (skip.has(t.id)) continue;
    if (!m) {
      if (mid || (t.status !== 'done' && t.status !== 'rejected')) out.push({ channel, id: t.id, mirrorId: mid || null, field: 'ticket', room: 'present', mirror: 'missing' });
      continue;
    }
    for (const f of FIELDS) if (!same(t[f] === undefined ? null : t[f], m[f] === undefined ? null : m[f])) out.push({ channel, id: t.id, mirrorId: mid, field: f, room: t[f] ?? null, mirror: m[f] ?? null });
    if (!same(notesOf(t), notesOf(m))) out.push({ channel, id: t.id, mirrorId: mid, field: 'notes', room: notesOf(t), mirror: notesOf(m) });
    const a = blockersOf(t, {}), b = blockersOf(m, roomOf);
    if (!same(a, b)) out.push({ channel, id: t.id, mirrorId: mid, field: 'blockers', room: a, mirror: b });
  }
  for (const m of mirrorList) if (!seen.has(m.id)) out.push({ channel, id: roomOf[m.id] || m.id, mirrorId: m.id, field: 'ticket', room: 'missing', mirror: 'present' });
  return out;
}

function create(room: any, mirrorStore: any, mirror: any, options: { file?: string; clock?: Clock } = {}) {
  const file = options.file || state.file('ticket-compare.json', 'RELAY_TICKET_COMPARE_FILE');
  const clock = options.clock || realClock;
  const loaded = files.load(file, {}, files.isRecord) as { at?: string; count?: number };
  let last: { at: string; count: number } | null = typeof loaded.at === 'string' && Number.isInteger(loaded.count) ? { at: loaded.at, count: loaded.count as number } : null;
  let running: Promise<any> | null = null;

  async function pass() {
    const differences: Difference[] = [];
    for (const channel of mirror.channels()) {
      const ids = mirror.ids(channel), before = mirror.queued(channel);
      const roomList = await room.list(channel), mirrorList = await mirrorStore.list(channel);
      differences.push(...diff(channel, roomList, mirrorList, ids, new Set([...before, ...mirror.queued(channel)])));
    }
    last = { at: new Date(clock.now()).toISOString(), count: differences.length };
    try { files.save(file, last); } catch (e) { console.error('Could not save the ticket compare to ' + file + ': ' + e.message); }
    return { ...last, differences };
  }
  const run = () => (running = running || pass().finally(() => { running = null; }));
  function begin() {
    const wait = last ? Math.max(0, Date.parse(last.at) + DAY_MS - clock.now()) : 0;
    const daily = () => run().catch((e) => console.error('The ticket compare failed: ' + e.message));
    clock.setTimeout(() => { daily(); clock.setInterval(daily, DAY_MS).unref(); }, wait).unref();
  }
  const view = () => { const t = mirror.trouble ? mirror.trouble() : null; return { tickets: mirror.total(), queue: mirror.length(), oldest: mirror.oldest(), stuck: !!t && clock.now() - t.since >= STUCK_MS, compare: last }; };
  return { run, begin, view };
}

export { create, diff, DAY_MS };
export type { Difference };
