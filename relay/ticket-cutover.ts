// The ticket cutover (ticket 2160, part 3 of 2150). One setting, swapped, kept in ticket-cutover.json (RELAY_TICKET_CUTOVER_FILE): false while the
// room works from its own store (GitHub) and mirrors to the second (Jira), true once the second store is the one the room works from and the first is
// the mirror. Going back is the same cutover the other way. Before it the room uses the first store's ids, after it the second's (Jira keys).
//   cutover(to)       to is true or false. It refuses with queue_not_empty while a write waits in the mirror's queue, and with compare_differences
//                     (or no_compare) when a compare it runs now finds a difference. Otherwise it saves the setting and answers
//                     { swapped, applied: false }: the stores swap at the next start of the relay, so no write is made to the wrong store.
//   settle(mirrorFile) runs at start, before the mirror is attached, and answers which store is the room's: the setting's, when the mirror's
//                     queue is empty (its map is turned around, and the old map is kept as the aliases), else the one in use now, and the
//                     cutover waits for the next start. The map file says which way it faces (swapped).
//   alias(store)      wraps get, update and addNote of the room's store so an id of the other store, in a branch name, a task or a PR link of a task
//                     opened before the cutover, finds its ticket through the old map.
// See relay/test/ticket-cutover.test.ts.
import * as state from './state.ts';
import * as files from './store.ts';

type Map2 = Record<string, Record<string, string>>;
type Saved = { swapped: boolean; aliases: Map2 };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function open(options: { file?: string } = {}) {
  const file = options.file || state.file('ticket-cutover.json', 'RELAY_TICKET_CUTOVER_FILE');
  const loaded = files.load(file, {}, files.isRecord) as Partial<Saved>;
  const saved: Saved = { swapped: loaded.swapped === true, aliases: files.isRecord(loaded.aliases) ? loaded.aliases as Map2 : {} };
  const save = () => files.save(file, saved);

  function settle(mirrorFile: string): boolean {
    const m = files.load(mirrorFile, {}, files.isRecord) as { swapped?: boolean; map?: Map2; queue?: unknown[] };
    const facing = m.swapped === true;
    if (facing === saved.swapped) return facing;
    if (Array.isArray(m.queue) && m.queue.length) { console.error('The ticket cutover waits for the next start: the mirror still has writes to send.'); return facing; }
    const map: Map2 = files.isRecord(m.map) ? m.map as Map2 : {};
    saved.aliases = Object.fromEntries(Object.entries(map).map(([c, ids]) => [c, { ...ids }]));
    const turned: Map2 = Object.fromEntries(Object.entries(map).map(([c, ids]) => [c, Object.fromEntries(Object.entries(ids).map(([a, b]) => [b, a]))]));
    save();
    files.save(mirrorFile, { ...m, swapped: saved.swapped, map: turned });
    return saved.swapped;
  }

  async function cutover(to: boolean, mirror: any, compare: any) {
    if (mirror.length() > 0) return { ok: false as const, error: 'queue_not_empty', message: 'The ticket mirror still has ' + mirror.length() + ' write(s) to send. Wait until it is empty.' };
    if (!compare) return { ok: false as const, error: 'no_compare', message: 'The compare tool is not running, so the stores cannot be checked.' };
    const result = await compare.run();
    if (result.count > 0) return { ok: false as const, error: 'compare_differences', message: 'The compare found ' + result.count + ' difference(s) between the stores. Fix them, then run the cutover again.', count: result.count };
    if (mirror.length() > 0) return { ok: false as const, error: 'queue_not_empty', message: 'A write was queued during the compare. Run the cutover again.' };
    if (!same(saved.swapped, to)) { saved.swapped = to; save(); }
    return { ok: true as const, swapped: saved.swapped, applied: false };
  }

  function alias(store: any) {
    const turn = (channel: string, id: string) => {
      const ids = saved.aliases[channel];
      return ids && Object.hasOwn(ids, id) ? ids[id] : id;
    };
    const get = store.get.bind(store), update = store.update.bind(store);
    store.get = (channel: string, id: string, ...rest: any[]) => get(channel, turn(channel, id), ...rest);
    store.update = (channel: string, id: string, ...rest: any[]) => update(channel, turn(channel, id), ...rest);
    if (typeof store.addNote === 'function') {
      const addNote = store.addNote.bind(store);
      store.addNote = (channel: string, id: string, ...rest: any[]) => addNote(channel, turn(channel, id), ...rest);
    }
    return store;
  }
  return { cutover, settle, alias, swapped: () => saved.swapped, aliases: (): Map2 => saved.aliases };
}

export { open };
