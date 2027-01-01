// The ticket mirror (ticket 2150, part 1 of 3): while the room works from one ticket store (GitHub), each write to it is also
// written to a second store (Jira) through the same store contract (relay/ticket-stores/local.ts). The room reads only from the
// first store. Off by default; RELAY_TICKET_MIRROR=jira turns it on (relay/ticket-stores/jira.ts), and a path names another store
// module, as RELAY_TICKET_STORE does. When the named store cannot be loaded the relay logs why and runs without the mirror.
//
// attach(store, mirror, options) replaces store.create and store.update, and store.addNote when the store has it (the GitHub store keeps notes
// as comments). The room's own write runs first and its answer, or its
// error, is the room's alone. Then the write is added to a queue and the call returns: a slow, down or failing mirror never slows
// or fails it, and a failure to save the queue is only logged.
//   queue   a list of writes in the order they were made, kept in ticket-mirror.json (RELAY_TICKET_MIRROR_FILE) with the map. One
//           write is sent at a time, oldest first, so the mirror sees them in order. A write that fails stays at the head and is
//           tried again after a wait that doubles from 1 second to 5 minutes (retryMs, maxRetryMs). retry() tries at once.
//   failed  a write that fails with an error a retry cannot fix (a 4xx answer other than 401, 408 and 429, or a refusal with
//           refused: true, such as a property the relay's key did not sign) 5 times (SET_ASIDE) moves from the queue to failed in the file
//          , with its error, and the queue goes on with the next write. Later writes of the same ticket stay in the queue and
//           are passed over, so order holds for each ticket. Any other failure (a 5xx, 401, 408, 429, no answer) keeps the write at the head.
//           failed() lists them; retryFailed() puts them back in the queue, in order, and returns how many; attach() does it at each start, so a restart after the fix tries them again.
//           drained() resolves when the queue is empty or holds only writes behind a failed one. length() counts the queue and
//           failed, so the cutover refuses while either holds a write.
//   notes   a note is its own write (kind note) and makes one comment in the mirror, with who wrote it, through mirror.addNote (a store with none
//           gets the note appended to its notes list). Before ticket 2257 the write was the ticket's whole notes list sent as an update, and the Jira store drops
//           notes from an update (a comment is made only by addNote), so the mirror never made a comment. A note changes the mirror once: the same note
//           (time, writer, text) added again, or listed again in an update, is not queued twice (noted in the file). A note of a store with no addNote comes
//           from the notes list of an update. Text goes through scrub (relay/scrub.ts) and keepLines.
//   comment comment(channel, id, { by, text }) queues one comment with no check for a repeat: the progress comments of relay/jira-comments.ts use it,
//           so they reach the mirror in order with the notes. It returns false for empty text.
//   attachment  attachment(channel, id, { name, data }) queues one file (data is base64, ticket 2258, part 7) for mirror.putAttachment, with no check for a repeat. A store with no putAttachment skips it.
//   link    link(channel, id, link) queues one remote link (a PR) with no check for a repeat; the mirror's putLink makes it once or updates it by its globalId (ticket 2258, part 1). A store with no putLink skips it.
//   signing the Jira store signs a room property that has none when the issue is in this map (store.owns, set here): see relay/ticket-stores/jira.ts.
//   trouble() { since, queue, ticket, error } or null: since is when the oldest unsent write was made, ticket its ticket, error the last failure of
//           the oldest write that failed. relay/store-health-plan.ts makes the Needs you item (kind ticket-mirror) at 15 minutes and the push at 60.
//   log     the first failure of a write, and one more each hour it keeps failing, is one line in the log, with the Jira token taken out.
//   map     { channel: { roomId: mirrorId } } in the same file. A ticket is made in the mirror once: a create (or the first update
//           of a ticket not yet in the map) makes it and saves its mirror id at once, and later writes use that id. A crash between
//           the mirror's answer and that save is the one way a ticket could be made twice. A create the mirror made but could not finish (and could not delete) carries the key
//           in the error (made), the map keeps it, and the retry of the create sends an update, so no second issue is made (ticket 2428).
//   late    a write that is not a create (an update, note, comment, link or attachment) of a ticket the map does not hold makes the ticket first, from the room's copy, only when
//           that ticket is not done or rejected. For a done or rejected one the write is dropped, so a write to an old ticket makes no Jira ticket. fill(channel, { done: true }) and a create stay the ways to copy a done ticket.
//   batch   each pass that sent or dropped writes ends with one line in the log: how many writes were sent, how many tickets it made as new (a create) and how many because
//           they had no copy yet, and how many writes it dropped for done or rejected tickets, so no burst of tickets is left without a reason.
//   ids     blockedBy, closedFor and fromTicket of a write are turned to mirror ids when it is sent; an id not in the map keeps its room id. A write whose title is "N part K: ..." carries partParent, the mirror id of ticket N, when N is in the map, so the part gets its parent in Jira (ticket 2258, part 4; relay/jira-relations.ts).
//   parents once, at the first attach with this file, each part already in the map whose parent is in the map gets an update of its title (ticket 2258, part 5), which sends partParent, so the part gets its parent in Jira and loses the prefix "N part K: " in its summary.
//           parented in the file says it was done; backfillParts() does it again on request and returns how many it queued.
//   fill    fill(channel, { done }) queues a create for each open ticket (with done, each ticket) not in the map yet.
//   views   channels(), ids(channel), queued(channel) and total() read the map and queue for the compare tool and Health; none changes them.
//   drained drained() resolves when the queue is empty.
//   kick    a write queued while a pass ends is sent by a new pass at once, never left until the next write (ticket 2257).
//   idle    idle() resolves when a pass over the queue ends: the queue is empty, or its head failed and waits to be tried again.
// An edit made in the mirror is never read back: the room does not change. The compare tool (relay/ticket-compare.ts, ticket 2159) lists such edits, and the
// cutover (ticket 2160) refuses to run while the queue is not empty. See relay/test/ticket-mirror.test.ts.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine, keepLines } from './clean.ts';
import { scrub } from './scrub.ts';
import { redactJira } from './jira-settings.ts';
import { partOfTitle } from './jira-relations.ts';
import { realClock } from './clock.ts';
import type { Clock, Timer } from './clock.ts';

type Write = { seq: number; channel: string; id: string; kind: 'create' | 'update' | 'note' | 'link' | 'attachment'; fields: Record<string, any>; at: string; tries: number; error: string | null; logged?: number };
type Saved = { swapped?: boolean; parented?: boolean; noted: Record<string, string[]>; next: number; map: Record<string, Record<string, string>>; queue: Write[]; failed: Write[] };
type Options = { file?: string; clock?: Clock; retryMs?: number; maxRetryMs?: number };

const SET_ASIDE = 5, LOG_EVERY = 60 * 60000;
const PRIVATE = ['id', 'createdAt', 'updatedAt'];
const without = (fields: Record<string, any>) => Object.fromEntries(Object.entries(fields).filter(([k]) => !PRIVATE.includes(k)));

function attach(store: any, mirror: any, options: Options = {}) {
  const file = options.file || fileOf();
  const clock = options.clock || realClock;
  const base = options.retryMs || 1000, cap = options.maxRetryMs || 5 * 60000;
  const owns = claim(file);
  const loaded = files.load(file, {}, files.isRecord) as Partial<Saved>;
  const saved: Saved = { swapped: loaded.swapped === true, parented: loaded.parented === true, noted: files.isRecord(loaded.noted) ? loaded.noted as Saved['noted'] : {}, next: Number.isInteger(loaded.next) ? loaded.next as number : 1, map: files.isRecord(loaded.map) ? loaded.map as Saved['map'] : {}, queue: Array.isArray(loaded.queue) ? loaded.queue : [], failed: Array.isArray(loaded.failed) ? loaded.failed : [] };
  function restore(): number {
    const back: Write[] = saved.failed.map(({ logged: _logged, ...w }) => ({ ...w, tries: 0 }));
    saved.failed = [];
    saved.queue = back.concat(saved.queue).sort((a, b) => a.seq - b.seq);
    return back.length;
  }
  restore();
  let timer: Timer | null = null, running: Promise<void> | null = null, idleWaiters: Array<() => void> = [], emptyWaiters: Array<() => void> = [];

  function save() {
    if (!owns) return;
    try { files.save(file, saved); } catch (e) { console.error('Could not save the ticket mirror to ' + file + ': ' + e.message); }
  }
  const permanent = (e: any) => !!e && (e.refused === true || (Number.isInteger(e.status) && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)));
  const same = (a: Write, b: Write) => a.channel === b.channel && a.id === b.id;
  const mapOf = (channel: string) => (saved.map[channel] = saved.map[channel] || {});
  function push(channel: string, id: string, kind: Write['kind'], fields: Record<string, any>) {
    saved.queue.push({ seq: saved.next++, channel, id, kind, fields: JSON.parse(JSON.stringify(without(fields))), at: new Date(clock.now()).toISOString(), tries: 0, error: null });
    save();
    kick();
  }
  const noteKey = (n: any) => [n.at || '', n.by || '', n.text || ''].join('\u0000');
  function pushNote(channel: string, id: string, note: any, once: boolean) {
    const text = keepLines(scrub(note && note.text), 4000).trim();
    if (!text) return false;
    const fields = { by: oneLine(scrub(note.by || 'the room'), 60), text, ...(note.at ? { at: note.at } : {}), ...(note.role ? { role: note.role } : {}) };
    if (once) {
      const slot = channel + '/' + id, seen = saved.noted[slot] || (saved.noted[slot] = []), key = noteKey(fields);
      if (seen.includes(key)) return false;
      seen.push(key);
    }
    push(channel, id, 'note', fields);
    return true;
  }
  function pushLink(channel: string, id: string, link: any) {
    if (!link || !link.url) return false;
    push(channel, id, 'link', link);
    return true;
  }
  function pushAttachment(channel: string, id: string, file: any) {
    if (!file || !file.name || typeof file.data !== 'string') return false;
    push(channel, id, 'attachment', file);
    return true;
  }
  const toMirrorIds = (channel: string, fields: Record<string, any>) => {
    const map = mapOf(channel), out = { ...fields };
    const ids = (list: unknown) => (Array.isArray(list) ? list.map((b: string) => map[b] || b) : list);
    if (Array.isArray(out.blockedBy)) out.blockedBy = ids(out.blockedBy);
    if (Array.isArray(out.closedFor)) out.closedFor = ids(out.closedFor);
    if (typeof out.fromTicket === 'string') out.fromTicket = map[out.fromTicket] || out.fromTicket;
    const part = typeof out.title === 'string' ? partOfTitle(out.title) : null;
    if (part && map[part.of]) out.partParent = map[part.of];
    return out;
  };
  const batch = { sent: 0, asNew: 0, late: 0, skipped: 0, skippedTickets: new Set<string>() };
  const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);
  function flush() {
    const { sent, skipped: dropped } = batch;
    if (!sent && !dropped) { batch.asNew = batch.late = 0; return; }
    const made = [batch.asNew ? plural(batch.asNew, 'ticket', 'tickets') + ' made as new' : '', batch.late ? plural(batch.late, 'ticket', 'tickets') + ' made because it had no copy yet' : ''].filter(Boolean);
    const skipped = batch.skipped ? 'skipped ' + plural(batch.skipped, 'write', 'writes') + ' to ' + plural(batch.skippedTickets.size, 'done or rejected ticket', 'done or rejected tickets') + ' the mirror does not hold' : '';
    console.log('The ticket mirror ' + [batch.sent ? 'sent ' + plural(batch.sent, 'write', 'writes') + (made.length ? ' (' + made.join(', ') + ')' : '') : '', skipped].filter(Boolean).join(', '));
    batch.sent = batch.asNew = batch.late = batch.skipped = 0;
    batch.skippedTickets.clear();
  }
  async function make(w: Write, fields: Record<string, any>, cause: 'asNew' | 'late') {
    const map = mapOf(w.channel);
    if (map[w.id]) return map[w.id];
    let made;
    try { made = await mirror.create(w.channel, toMirrorIds(w.channel, without(fields))); } catch (e) {
      if (e && typeof e.made === 'string') { map[w.id] = e.made; save(); }
      throw e;
    }
    map[w.id] = made.id;
    batch[cause]++;
    save();
    return made.id;
  }
  async function late(w: Write): Promise<boolean> {
    const now = await store.get(w.channel, w.id);
    if (!now) return false;
    if (now.status === 'done' || now.status === 'rejected') {
      batch.skipped++;
      batch.skippedTickets.add(w.channel + '/' + w.id);
      return false;
    }
    await make(w, now, 'late');
    return true;
  }
  async function sendNote(w: Write) {
    const map = mapOf(w.channel);
    if (!map[w.id] && !(await late(w))) return;
    const put = async (id: string) => (typeof mirror.addNote === 'function' ? mirror.addNote(w.channel, id, w.fields) : mirror.update(w.channel, id, { notes: (((await mirror.get(w.channel, id)) || {}).notes || []).concat([w.fields]) }));
    if ((await put(map[w.id])) !== null) return;
    delete map[w.id];
    if (!(await late(w))) return;
    await put(map[w.id]);
  }
  async function sendLink(w: Write) {
    if (typeof mirror.putLink !== 'function') return;
    const map = mapOf(w.channel);
    if (!map[w.id] && !(await late(w))) return;
    if ((await mirror.putLink(w.channel, map[w.id], w.fields)) !== null) return;
    delete map[w.id];
    if (!(await late(w))) return;
    await mirror.putLink(w.channel, map[w.id], w.fields);
  }
  async function sendAttachment(w: Write) {
    if (typeof mirror.putAttachment !== 'function') return;
    const map = mapOf(w.channel);
    if (!map[w.id] && !(await late(w))) return;
    if ((await mirror.putAttachment(w.channel, map[w.id], w.fields)) !== null) return;
    delete map[w.id];
    if (!(await late(w))) return;
    await mirror.putAttachment(w.channel, map[w.id], w.fields);
  }
  async function send(w: Write) {
    if (w.kind === 'attachment') return sendAttachment(w);
    if (w.kind === 'note') return sendNote(w);
    if (w.kind === 'link') return sendLink(w);
    const map = mapOf(w.channel);
    if (w.kind === 'create' || !map[w.id]) {
      if (w.kind === 'create') {
        if (map[w.id]) await mirror.update(w.channel, map[w.id], toMirrorIds(w.channel, without(w.fields)));
        else await make(w, w.fields, 'asNew');
        return;
      }
      await late(w);
      return;
    }
    const sent = await mirror.update(w.channel, map[w.id], toMirrorIds(w.channel, w.fields));
    if (sent === null) {
      delete map[w.id];
      await late(w);
    }
  }
  function report(w: Write, text: string) {
    const now = clock.now();
    if (w.logged !== undefined && now - w.logged < LOG_EVERY) return;
    w.logged = now;
    console.error('The ticket mirror could not send write ' + w.seq + ' (' + w.kind + ' of ticket ' + w.id + ', try ' + w.tries + '): ' + text);
  }
  async function pass() {
    for (;;) {
      const held = saved.failed;
      const head = saved.queue.find((w) => !held.some((f) => same(f, w)));
      if (!head) break;
      try {
        const skipped = batch.skipped;
        await send(head);
        if (batch.skipped === skipped) batch.sent++;
      } catch (e) {
        head.tries++;
        head.error = oneLine(redactJira((e && e.message) || e, process.env), 200);
        report(head, head.error);
        if (head.tries >= SET_ASIDE && permanent(e)) {
          saved.queue.splice(saved.queue.indexOf(head), 1);
          saved.failed = saved.failed.concat([head]);
          save();
          continue;
        }
        save();
        const wait = Math.min(cap, base * 2 ** Math.min(head.tries - 1, 20));
        if (timer) clock.clear(timer);
        timer = clock.setTimeout(() => { timer = null; kick(); }, wait);
        timer.unref();
        flush();
        return;
      }
      saved.queue.splice(saved.queue.indexOf(head), 1);
      save();
    }
    flush();
    const empty = emptyWaiters;
    emptyWaiters = [];
    for (const fn of empty) fn();
  }
  function kick() {
    if (running) return running;
    if (timer) { clock.clear(timer); timer = null; }
    running = pass().catch((e) => console.error('The ticket mirror stopped a pass: ' + e.message)).then(() => {
      running = null;
      if (!timer && saved.queue.some((w) => !saved.failed.some((f) => same(f, w)))) { kick(); return; }
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const fn of waiters) fn();
    });
    return running;
  }

  async function backfillParts(): Promise<number> {
    let queued = 0;
    for (const channel of Object.keys(saved.map)) {
      const map = mapOf(channel);
      for (const t of await store.list(channel)) {
        const part = partOfTitle(t.title);
        if (!part || !map[part.of] || !map[t.id]) continue;
        push(channel, t.id, 'update', { title: t.title });
        queued++;
      }
    }
    saved.parented = true;
    save();
    return queued;
  }
  if (owns && !saved.parented) backfillParts().catch((e) => console.error('The ticket mirror could not queue the parents of old parts: ' + e.message));

  if ('owns' in mirror) mirror.owns = (channel: string, key: string) => Object.values(mapOf(channel)).includes(key);

  const create = store.create.bind(store), update = store.update.bind(store);
  store.create = async (project: string, fields: any, ...rest: any[]) => {
    const made = await create(project, fields, ...rest);
    try { if (made) push(project, made.id, 'create', made); } catch (e) { console.error('The ticket mirror could not queue a create: ' + e.message); }
    return made;
  };
  store.update = async (project: string, id: string, changes: any, ...rest: any[]) => {
    const now = await update(project, id, changes, ...rest);
    try {
      if (now && changes && Array.isArray(changes.notes)) for (const n of changes.notes) pushNote(project, id, n, true);
      if (now && changes) {
        const { notes: _notes, ...others } = changes;
        if (Object.keys(without(others)).length) push(project, id, 'update', others);
      }
    } catch (e) { console.error('The ticket mirror could not queue a write: ' + e.message); }
    return now;
  };

  if (typeof store.addNote === 'function') {
    const addNote = store.addNote.bind(store);
    store.addNote = async (project: string, id: string, note: any, ...rest: any[]) => {
      const noted = await addNote(project, id, note, ...rest);
      try { if (noted) pushNote(project, id, note, true); } catch (e) { console.error('The ticket mirror could not queue a note: ' + e.message); }
      return noted;
    };
  }

  return {
    kick,
    backfillParts,
    comment: (channel: string, id: string, note: { by?: string; text: string }): boolean => pushNote(channel, id, { ...note, at: new Date(clock.now()).toISOString() }, false),
    link: (channel: string, id: string, link: any): boolean => pushLink(channel, id, link),
    attachment: (channel: string, id: string, file: { name: string; data: string }): boolean => pushAttachment(channel, id, file),
    retry: () => kick(),
    idle: (): Promise<void> => (running ? new Promise<void>((resolve) => idleWaiters.push(resolve)) : Promise.resolve()),
    drained: (): Promise<void> => (saved.queue.length && saved.queue.some((w) => !saved.failed.some((f) => same(f, w))) ? new Promise<void>((resolve) => emptyWaiters.push(resolve)) : Promise.resolve()),
    length: () => saved.queue.length + saved.failed.length,
    failed: (): Write[] => saved.failed.map((w) => ({ ...w })),
    retryFailed(): number {
      const n = restore();
      save();
      kick();
      return n;
    },
    trouble: (): { since: number; queue: number; ticket: string; error: string | null } | null => {
      const all = saved.failed.concat(saved.queue);
      if (!all.length) return null;
      const oldest = all.reduce((a, b) => (Date.parse(b.at) < Date.parse(a.at) ? b : a));
      const failedOne = all.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).find((w) => w.error);
      return { since: Date.parse(oldest.at), queue: all.length, ticket: oldest.id, error: failedOne ? failedOne.error : null };
    },
    oldest: (): string | null => (saved.queue.length || saved.failed.length ? saved.failed.concat(saved.queue).map((w) => w.at).sort()[0] : null),
    mapped: (channel: string): number => Object.keys(mapOf(channel)).length,
    mirrorId: (channel: string, id: string): string | null => mapOf(channel)[id] || null,
    channels: (): string[] => Object.keys(saved.map),
    ids: (channel: string): Record<string, string> => ({ ...mapOf(channel) }),
    queued: (channel: string): Set<string> => new Set(saved.queue.filter((w) => w.channel === channel).map((w) => w.id)),
    total: (): number => Object.values(saved.map).reduce((n, m) => n + Object.keys(m).length, 0),
    async fill(channel: string, fill: { done?: boolean } = {}): Promise<number> {
      const map = mapOf(channel), queued = new Set(saved.queue.filter((w) => w.channel === channel).map((w) => w.id));
      const wanted = (await store.list(channel)).filter((t: any) => !map[t.id] && !queued.has(t.id) && (fill.done || (t.status !== 'done' && t.status !== 'rejected')));
      for (const t of wanted) push(channel, t.id, 'create', t);
      return wanted.length;
    }
  };
}

function open(spec: string | undefined, loader: any): any {
  if (!spec) return null;
  try { return loader.load(spec === 'jira' ? new URL('./ticket-stores/jira.ts', import.meta.url).pathname : loader.resolve(spec)).open(); } catch (e) {
    console.error('RELAY_TICKET_MIRROR=' + spec + ' is off: ' + e.message);
    return null;
  }
}

const fileOf = () => state.file('ticket-mirror.json', 'RELAY_TICKET_MIRROR_FILE');

export { attach, open, fileOf };
