// Copies the tickets of one store to another (ticket 2123), as the first fill of the Jira mirror (ticket 2150). GitHub stays the store
// the room works from: nothing here changes, stops or replaces it, apart from one note on each old ticket. It runs no model.
// It is run as bun relay/move-tickets.ts --copy-to jira (see that file for the flags). copy(options) is the work:
//   from, to        two stores of the ticket store contract (relay/ticket-stores/local.ts), and channel, the room channel in both
//   apply           false (the default) is a dry run: it reads and prints, and writes nothing, not the map and not a note
//   done            copy the done and rejected tickets too (off: only triage, ready, parked and started)
//   allowTasks      go on although a task is in work, and then move the ticket ids of those tasks to the new ids
//   tasks           { list(), retarget(map) }: the room's tasks, and how to give them new ticket ids
//   mapFile         { from, to, channel, map: { oldId: newId } }, saved after each ticket made. The map the mirror keeps
//                   (mirrorFile, ticket-mirror.json) is read as well, and each new pair is written to it, so the live mirror
//                   knows what the copy made and makes no second one
// A task is in work when its state is not done. Without allowTasks the tool stops before anything else, also in a dry run, and says which.
// What it does, each step safe to run again: it makes each wanted ticket not in the map, oldest first, with every field but its
// id, its dates, its link and its blockers (title, body, status, priority, kind, labels, notes, the order, holds, approvals); then it sets
// the blockers by new id (a blocker that was not copied keeps its old id, as the mirror does) where they differ; then it writes the notes that the new ticket lacks (a Jira create takes none), then it adds one
// note to each old ticket, "Copied to <store> as <id>.", unless it has it. A ticket whose notes are full gets no note and is counted.
// A run that stops (Jira down, a crash) is run again and goes on where the map says, and makes no ticket twice. The pairs stay in the map
// after the room moves on, so a branch, a PR link or a task of the old id is found by resolve(map, oldId).
import fs from 'fs';
import * as files from './store.ts';

const DROP = ['id', 'createdAt', 'updatedAt', 'issueUrl', 'changedOnGitHub', 'changedSinceStart', 'blockedBy'];
const MAX_NOTES = 30;
const CLOSED = ['done', 'rejected'];
const noteText = (to, id) => 'Copied to ' + to.name + ' as ' + id + '.';

function read(file) {
  if (!file || !fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function resolve(mapFile, oldId) {
  const saved = read(mapFile);
  return (saved && saved.map && saved.map[String(oldId)]) || null;
}
const inWork = (tasks) => tasks.filter((t) => t.state !== 'done');

async function copy(o): Promise<any> {
  const say = o.say || (() => {});
  const working = o.tasks ? inWork(await o.tasks.list()) : [];
  if (working.length && !o.allowTasks) return { stopped: 'tasks', tasks: working.map((t) => ({ id: t.id, state: t.state, ticket: t.ticket })) };
  const saved = read(o.mapFile) || {};
  if (saved.to && saved.to !== o.to.name) throw new Error(o.mapFile + ' is for ' + saved.to + ', not ' + o.to.name + '.');
  const mirror = read(o.mirrorFile) || {};
  const map: Record<string, string> = Object.assign({}, (mirror.map && mirror.map[o.channel]) || {}, saved.map || {});
  const all = await o.from.list(o.channel);
  const wanted = all.filter((t) => o.done || !CLOSED.includes(t.status));
  const fresh = wanted.filter((t) => !map[t.id]);
  const there = new Map<string, any>((await o.to.list(o.channel)).map((t) => [String(t.id), t]));
  const blockersOf = (t) => (t.blockedBy || []).map((b) => map[b] || b);
  const plan = {
    create: fresh.map((t) => t.id),
    skipped: wanted.length - fresh.length,
    closedLeft: all.length - wanted.length,
    blocked: wanted.filter((t) => (t.blockedBy || []).length).length,
    tasks: working.length
  };
  if (!o.apply) return Object.assign({ dryRun: true }, plan);

  const save = () => {
    files.save(o.mapFile, { from: o.fromName || null, to: o.to.name, channel: o.channel, savedAt: new Date().toISOString(), map });
    if (o.mirrorFile) {
      const now = read(o.mirrorFile) || {};
      now.map = Object.assign(now.map || {}, { [o.channel]: Object.assign({}, (now.map || {})[o.channel], map) });
      files.save(o.mirrorFile, now);
    }
  };
  for (const t of fresh) {
    const fields = Object.fromEntries(Object.entries(t).filter(([k]) => !DROP.includes(k)));
    const made = await o.to.create(o.channel, Object.assign(fields, { blockedBy: [] }));
    map[t.id] = String(made.id);
    there.set(String(made.id), made);
    save();
    say(t.id + ' -> ' + made.id + ' ' + t.title);
  }
  let linked = 0;
  for (const t of wanted) {
    const want = blockersOf(t), have = (there.get(map[t.id]) || {}).blockedBy || [];
    if (!want.length || (want.length === have.length && want.every((b) => have.includes(b)))) continue;
    await o.to.update(o.channel, map[t.id], { blockedBy: want });
    linked++;
  }
  let carried = 0;
  if (typeof o.to.addNote === 'function') {
    for (const t of wanted) {
      const have = new Set((((there.get(map[t.id]) || {}).notes) || []).map((x) => x.text));
      for (const n of (Array.isArray(t.notes) ? t.notes : [])) {
        if (!n || !n.text || have.has(n.text) || n.text === noteText(o.to, map[t.id])) continue;
        await o.to.addNote(o.channel, map[t.id], n);
        carried++;
      }
    }
  }
  let noted = 0, full = 0;
  for (const t of wanted) {
    const text = noteText(o.to, map[t.id]), notes = Array.isArray(t.notes) ? t.notes : [];
    if (notes.some((n) => n && n.text === text)) continue;
    if (notes.length >= MAX_NOTES) { full++; continue; }
    const note = { by: 'the copy tool', role: null, at: new Date().toISOString(), text };
    if (typeof o.from.addNote === 'function') await o.from.addNote(o.channel, t.id, note);
    else await o.from.update(o.channel, t.id, { notes: notes.concat(note) });
    noted++;
  }
  const moved = working.length && o.tasks ? await o.tasks.retarget(map) : 0;
  return Object.assign({ copied: fresh.length, linked, carried, noted, notesFull: full, tasksMoved: moved, mapped: Object.keys(map).length }, plan);
}

export { copy, resolve, inWork };
