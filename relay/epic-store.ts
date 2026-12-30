// The epics of each channel, kept in epics.json in the state folder (relay/store.ts), and what the ticket list needs from them. No git, no gh
// and no ticket store here, so relay/tickets.ts can import it. relay/epics.ts acts on the epics (the branch, the landing PR, the routes).
// How an epic works is in relay/epic-plan.ts.
//   listOf(channel) / add(channel, epic) / change(channel, id, fields) / drop(channel, id)   read and write; a save that fails throws.
//   holds(channel, ticketId)    true while the ticket is in an open epic: its done task does not make it Done.
//   decorate(channel, list, taskOf)   puts epic (the epic's id) on each ticket in an open epic, and mergedToEpic (the same id) on one whose task
//                                      merged into the epic branch, so relay/blockers.ts counts it as settled for its siblings.
//   landingRefused(channel, ref)      true when ref is the landing PR of an epic.
//   itemsOf(channel)                  the epic's Needs you items (relay/epic-plan.ts).
import * as state from './state.ts';
import * as files from './store.ts';
import * as plan from './epic-plan.ts';

const FILE = state.file('epics.json');
const isLists = (v) => files.isRecord(v) && Object.values(v).every((l) => Array.isArray(l) && l.every((e) => files.isRecord(e) && Array.isArray(e.tickets)));
const kept: Record<string, any[]> = files.load(FILE, {}, isLists);

const listOf = (channel) => kept[channel] || [];
const save = () => files.save(FILE, kept, { compact: true });

function add(channel, epic) {
  const before = kept[channel];
  kept[channel] = (before || []).concat(epic);
  try { save(); } catch (e) { if (before) kept[channel] = before; else delete kept[channel]; throw e; }
}
function change(channel, id, fields) {
  const epic = listOf(channel).find((e) => e.id === id);
  if (!epic) return null;
  const was = { ...epic };
  Object.assign(epic, fields);
  try { save(); } catch (e) { Object.assign(epic, was); throw e; }
  return epic;
}
function drop(channel, id) {
  const before = kept[channel];
  kept[channel] = listOf(channel).filter((e) => e.id !== id);
  try { save(); } catch (e) { kept[channel] = before; throw e; }
}

const holds = (channel, ticketId) => !!plan.ofTicket(listOf(channel), ticketId);

function decorate(channel, list, taskOf) {
  const epics = listOf(channel);
  for (const t of list) {
    const epic = plan.ofTicket(epics, t.id);
    if (!epic) { delete t.epic; delete t.mergedToEpic; continue; }
    t.epic = epic.id;
    if (plan.mergedTo(epic, taskOf(t))) t.mergedToEpic = epic.id; else delete t.mergedToEpic;
  }
  return list;
}

const landingRefused = (channel, ref) => plan.landingRefused(listOf(channel), ref);
const itemsOf = (channel) => plan.itemsOf(listOf(channel));

export { listOf, add, change, drop, holds, decorate, landingRefused, itemsOf };
