// The Jira ticket store while Jira does not answer (ticket 2154, part 2 of 2122). wrap(store, options) gives the store the room uses; it is the Jira store
// (relay/ticket-stores/jira.ts) with the three things below, and the same methods. relay/tickets.ts wraps the store when RELAY_TICKET_STORE is jira.
//   reads    list and get ask Jira. When Jira does not answer (an error with down: true, see jira.ts) they give the last good answer, with the
//            queued writes applied, so the room keeps working on what it has. A project or ticket never read has nothing to give: the error is thrown.
//   writes   update and addNote ask Jira. When it does not answer, or when writes already wait (so the order holds), the write is added to a queue and the
//            call returns the ticket as it will be (the last good ticket with the queued writes applied). create is never queued, since the id is
//            Jira's: while Jira is down, or writes wait, it throws and files nothing. A create whose fields hold an id (the ticket already has its Jira key) is refused with 409 (ticket 2428). This guard only catches a caller that passes the key; the mirror strips the id, so its double-create prevention is its map and the key in the create error (relay/ticket-mirror.ts). An error Jira gave on purpose (a 400, a 401, a missing
//            blocker) is thrown to the caller, never queued.
//   links    putLink(channel, id, link) sends one remote link (a PR, ticket 2258) the same way as a note, and the queued link does not change the ticket as read.
//   files    putAttachment(channel, id, { name, data }) sends one attached file (ticket 2258, part 7) the same way as a link.
//   queue    kept in jira-outbox.json (RELAY_JIRA_OUTBOX_FILE), oldest first, one write sent at a time, so Jira sees them in the order they were made. Writes
//            are made one at a time too, so a write that waits is never passed by a later one. A write that fails because Jira does not answer, or
//            refuses the login (401, 403), stays at the head and is tried again after a wait that doubles from 1 second to 5 minutes (retryMs,
//            maxRetryMs). A write Jira refuses on purpose (a 400, a 404) is moved to refused in the file (the last 50), logged, and the queue goes on.
//            A restart sends what is left, but the last good reads are not kept: until Jira answers once, list and get throw for what was not read.
//   health() { store: 'jira', lastGoodReadAt, lastError, queue, oldest, since } for Health (relay/store-health.ts). lastGoodReadAt is when a read last
//            worked; lastError is the last error as one line (never the token: relay/jira-settings.ts redactJira); since is when the trouble began
//            (the first failure after the last good answer, or the head of the queue failing), or null. trouble() is { since, queue, error } or null.
//   idle() resolves when a pass over the queue ends; drained() when the queue is empty; length() is the writes waiting.
// Time comes from the clock handed in (relay/clock.ts), so a test moves it by hand. Tests: relay/test/jira-outbox.test.ts.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { realClock } from './clock.ts';
import { oneLine } from './clean.ts';
import { redactJira } from './jira-settings.ts';
import type { Clock, Timer } from './clock.ts';

type Pending = { seq: number; channel: string; id: string; kind: 'update' | 'note' | 'link' | 'attachment'; data: any; person: boolean; at: string; tries: number; error: string | null };
type Options = { file?: string; clock?: Clock; env?: Record<string, string | undefined>; retryMs?: number; maxRetryMs?: number };

const PRIVATE = ['id', 'createdAt', 'updatedAt', 'notes'];
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

function wrap(inner: any, options: Options = {}) {
  const file = options.file || state.file('jira-outbox.json', 'RELAY_JIRA_OUTBOX_FILE');
  const clock = options.clock || realClock;
  const env = options.env || process.env;
  const base = options.retryMs || 1000, cap = options.maxRetryMs || 5 * 60000;
  const owns = claim(file);
  const loaded = files.load(file, {}, files.isRecord) as { next?: number; queue?: Pending[]; refused?: Pending[] };
  const saved = { next: Number.isInteger(loaded.next) ? loaded.next as number : 1, queue: Array.isArray(loaded.queue) ? loaded.queue : [] as Pending[], refused: Array.isArray(loaded.refused) ? loaded.refused : [] as Pending[] };
  const good = new Map<string, Map<string, any>>(), listed = new Set<string>();
  let lastGoodReadAt: number | null = null, lastError: string | null = null, downSince: number | null = null, stuckSince: number | null = null;
  let timer: Timer | null = null, running: Promise<void> | null = null, idleWaiters: Array<() => void> = [], emptyWaiters: Array<() => void> = [];

  const safe = (e: any) => Object.assign(new Error(oneLine(redactJira(e && e.message ? e.message : e, env), 400)), { status: e && e.status, down: !!(e && e.down) });
  const save = () => {
    if (!owns) return;
    try { files.save(file, saved); } catch (e) { console.error('Could not save the Jira write queue to ' + file + ': ' + safe(e).message); }
  };
  const answered = () => { downSince = null; };
  const failed = (e: any) => { lastError = safe(e).message; if (downSince === null) downSince = clock.now(); };
  const channelOf = (channel: string) => { if (!good.has(channel)) good.set(channel, new Map()); return good.get(channel) as Map<string, any>; };
  const remember = (channel: string, t: any) => { if (t && t.id) channelOf(channel).set(t.id, t); return t; };
  const copy = (t: any) => JSON.parse(JSON.stringify(t));
  const onTop = (channel: string, t: any) => {
    const out = copy(t);
    for (const w of saved.queue) {
      if (w.channel !== channel || w.id !== t.id) continue;
      if (w.kind === 'link' || w.kind === 'attachment') continue;
      if (w.kind === 'note') out.notes = (out.notes || []).concat([copy(w.data)]);
      else Object.assign(out, copy(w.data));
      out.updatedAt = w.at;
    }
    return out;
  };

  async function pass() {
    while (saved.queue.length) {
      const head = saved.queue[0];
      try {
        const sent = head.kind === 'link' ? await inner.putLink(head.channel, head.id, head.data) : head.kind === 'attachment' ? await inner.putAttachment(head.channel, head.id, head.data) : head.kind === 'note' ? await inner.addNote(head.channel, head.id, head.data) : await inner.update(head.channel, head.id, head.data, { person: head.person });
        if (sent) remember(head.channel, copy(sent));
      } catch (e) {
        head.tries++;
        head.error = safe(e).message;
        lastError = head.error;
        const holds = !!(e && (e.down || e.status === 401 || e.status === 403));
        if (!holds) {
          console.error('The Jira write queue dropped a write Jira refused: ' + head.error);
          saved.refused = saved.refused.concat([saved.queue.shift() as Pending]).slice(-50);
          save();
          continue;
        }
        if (e.down) { if (downSince === null) downSince = clock.now(); } else if (stuckSince === null) stuckSince = clock.now();
        save();
        const wait = Math.min(cap, base * 2 ** Math.min(head.tries - 1, 20));
        if (timer) clock.clear(timer);
        timer = clock.setTimeout(() => { timer = null; kick(); }, wait);
        timer.unref();
        return;
      }
      answered();
      stuckSince = null;
      saved.queue.shift();
      save();
    }
    const empty = emptyWaiters;
    emptyWaiters = [];
    for (const fn of empty) fn();
  }
  function kick() {
    if (running) return running;
    if (timer) { clock.clear(timer); timer = null; }
    running = pass().catch((e) => console.error('The Jira write queue stopped a pass: ' + safe(e).message)).then(() => {
      running = null;
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const fn of waiters) fn();
    });
    return running;
  }
  function queue(channel: string, id: string, kind: Pending['kind'], data: any, person: boolean) {
    const seen = good.get(channel) && (good.get(channel) as Map<string, any>).get(id);
    saved.queue.push({ seq: saved.next++, channel, id, kind, data: copy(data), person, at: iso(clock.now()) as string, tries: 0, error: null });
    save();
    kick();
    return onTop(channel, seen);
  }
  const known = (channel: string, id: string) => (good.get(channel) ? (good.get(channel) as Map<string, any>).get(id) : undefined);

  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const run = chain.then(fn, fn); chain = run.catch(() => undefined); return run; };
  const one = (channel: string, id: string, kind: Pending['kind'], data: any, person: boolean, direct: () => Promise<any>) => serial(() => write(channel, id, kind, data, person, direct));
  async function write(channel: string, id: string, kind: Pending['kind'], data: any, person: boolean, direct: () => Promise<any>) {
    if (!saved.queue.length) {
      try {
        const done = await direct();
        answered();
        if (done) remember(channel, copy(done));
        return done;
      } catch (e) {
        if (!e || !e.down) throw safe(e);
        failed(e);
        if (!known(channel, id)) throw safe(e);
      }
    } else if (!known(channel, id)) throw new Error('Jira has not answered since writes began to wait, and ticket ' + id + ' has not been read, so this write cannot be kept.');
    return queue(channel, id, kind, data, person);
  }

  const out = {
    ...inner,
    async list(channel: string, ...rest: any[]) {
      try {
        const tickets = await inner.list(channel, ...rest);
        if (!saved.queue.length) answered();
        lastGoodReadAt = clock.now();
        listed.add(channel);
        const m = channelOf(channel);
        m.clear();
        for (const t of tickets) m.set(t.id, copy(t));
        return saved.queue.length ? tickets.map((t: any) => onTop(channel, t)) : tickets;
      } catch (e) {
        if (!e || !e.down) throw safe(e);
        failed(e);
        if (!listed.has(channel)) throw safe(e);
        return [...channelOf(channel).values()].map((t) => onTop(channel, t));
      }
    },
    async get(channel: string, id: string, ...rest: any[]) {
      try {
        const t = await inner.get(channel, id, ...rest);
        if (!saved.queue.length) answered();
        lastGoodReadAt = clock.now();
        if (t) remember(channel, copy(t)); else channelOf(channel).delete(id);
        return t && saved.queue.length ? onTop(channel, t) : t;
      } catch (e) {
        if (!e || !e.down) throw safe(e);
        failed(e);
        const seen = known(channel, id);
        if (!seen) throw safe(e);
        return onTop(channel, seen);
      }
    },
    create: (channel: string, fields: any, ...rest: any[]) => serial(async () => {
      if (fields && typeof fields.id === 'string' && fields.id) throw Object.assign(new Error('Ticket ' + oneLine(fields.id, 40) + ' already has a Jira key, so a second one is not made. Update it instead.'), { status: 409 });
      if (saved.queue.length) throw new Error('Jira has not answered, and ' + saved.queue.length + ' writes wait to be sent, so no ticket is filed now. Try again when Health shows Jira back.');
      try {
        const made = await inner.create(channel, fields, ...rest);
        answered();
        remember(channel, copy(made));
        return made;
      } catch (e) {
        if (e && e.down) failed(e);
        throw safe(e);
      }
    }),
    async update(channel: string, id: string, changes: any, options?: any) {
      const data = Object.fromEntries(Object.entries(changes || {}).filter(([k]) => !PRIVATE.includes(k)));
      return one(channel, id, 'update', data, !!(options && options.person), () => inner.update(channel, id, changes, options));
    },
    async addNote(channel: string, id: string, note: any, ...rest: any[]) {
      return one(channel, id, 'note', { by: note.by, text: note.text, at: iso(clock.now()) }, false, () => inner.addNote(channel, id, note, ...rest));
    },
    async putLink(channel: string, id: string, link: any) {
      return one(channel, id, 'link', link, false, () => inner.putLink(channel, id, link));
    },
    async putAttachment(channel: string, id: string, file: any) {
      return one(channel, id, 'attachment', file, false, () => inner.putAttachment(channel, id, file));
    },
    kick,
    idle: (): Promise<void> => (running ? new Promise<void>((resolve) => idleWaiters.push(resolve)) : Promise.resolve()),
    drained: (): Promise<void> => (saved.queue.length ? new Promise<void>((resolve) => emptyWaiters.push(resolve)) : Promise.resolve()),
    length: () => saved.queue.length,
    trouble: () => {
      const since = [downSince, stuckSince].filter((t): t is number => t !== null).sort((a, b) => a - b)[0];
      return since === undefined ? null : { since, queue: saved.queue.length, error: lastError };
    },
    health: () => ({
      store: 'jira', lastGoodReadAt: iso(lastGoodReadAt), lastError, queue: saved.queue.length,
      oldest: saved.queue.length ? saved.queue[0].at : null,
      since: iso([downSince, stuckSince].filter((t): t is number => t !== null).sort((a, b) => a - b)[0] ?? null)
    })
  };
  return out;
}

export { wrap };
