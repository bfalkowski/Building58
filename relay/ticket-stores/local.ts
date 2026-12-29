// The ticket store: a JSON file on this computer. To use a real tracker instead, write a module
// with the same shape and start the relay with RELAY_TICKET_STORE=/path/to/it.ts.
//
// A store exports open(), which returns an object with these methods. All return promises, since
// a real tracker is across a network. `project` is the relay's channel: map it to whatever the
// tracker calls a project. relay/test/ticket-store-contract.ts is the test a store has to pass.
//
//   name                          a short name, shown on the board
//   local                         true if it keeps tickets on this computer. Only then does a deleted chat
//                                 channel leave a summary on its ticket (relay/chat.ts).
//   list(project)                 every ticket, oldest first
//   triaged(project)              optional, not a promise: { id, title } of each ticket in Triage, for Needs you
//   held(project)                 optional, not a promise: { id, title, status, mark, holdReason, holdUntil } of each ticket on hold with a look again day, for Needs you
//   parked(project)               optional, not a promise: { id, title, status, parkedReason, wake } of each parked ticket with a wake condition, for Needs you (relay/wake.ts)
//   statusOf(project, id)         optional, not a promise: the status of one ticket, or null when there is none, for a wake condition on a ticket closing
//   readyCount(project)           optional, not a promise: how many tickets are in Ready, for Needs you, or null while a store that reads from elsewhere has not listed yet (Metrics keeps no sample then)
//   get(project, id)              one ticket, or null
//   create(project, fields)       a new ticket; the store picks its id, which can be any short text
//   update(project, id, changes)  the changed ticket, or null if there is no such ticket
//
// An id is the store's text (1044, T-12, B58-123): safe in a route and a branch name (relay/ticket-id.ts), never read as a number. A store that has a page for a ticket sets issueUrl on it; the room links there and builds no link of its own.
//
// A ticket: { id, title, body, status, priority, repo, base, createdBy, blockedBy: [id], createdAt, updatedAt }
// A store only keeps tickets. The rules about them are in relay/tickets.ts, and the checkout and
// worker doing one are in relay/tasks.ts, so none of that has to move when the store does.
import * as state from '../state.ts';
import * as files from '../store.ts';
import { claim } from '../lockfile.ts';

const approves = (by) => by === 'you' || by === 'Lead';
function open(options) {
  const file = (options && options.file) || state.file('tickets.json', 'RELAY_TICKETS_FILE');
  const owns = claim(file);
  const data = new Map<string, { next: number, tickets: any[] }>(Object.entries(files.load(file, {}, files.isRecordOf((p) => files.isRecord(p) && Number.isInteger(p.next) && files.isListOfRecords(p.tickets))) as Record<string, any>));
  const projectOf = (p) => { if (!data.has(p)) data.set(p, { next: 1, tickets: [] }); return data.get(p); };
  function save() {
    if (!owns) return;
    files.save(file, Object.fromEntries(data));
  }
  const copy = (t) => (t ? JSON.parse(JSON.stringify(t)) : null);
  return {
    name: 'local',
    local: true,
    async list(project) { return projectOf(project).tickets.map(copy); },
    triaged(project) { return projectOf(project).tickets.filter((t) => t.status === 'triage').map((t) => ({ id: t.id, title: t.title })); },
    held(project) { return projectOf(project).tickets.filter((t) => t.mark === 'hold' && t.holdUntil).map((t) => ({ id: t.id, title: t.title, status: t.status, mark: t.mark, holdReason: t.holdReason, holdUntil: t.holdUntil })); },
    parked(project) { return projectOf(project).tickets.filter((t) => t.status === 'parked' && t.wake).map((t) => ({ id: t.id, title: t.title, status: t.status, parkedReason: t.parkedReason, wake: t.wake })); },
    statusOf(project, id) { const t = projectOf(project).tickets.find((x) => x.id === id); return t ? t.status : null; },
    readyCount(project) { return projectOf(project).tickets.filter((t) => t.status === 'ready').length; },
    async get(project, id) { return copy(projectOf(project).tickets.find((t) => t.id === id)); },
    async create(project, fields) {
      const p = projectOf(project), at = new Date().toISOString();
      const ticket = Object.assign({}, fields, approves(fields.approvedBy) ? { approvedAt: at } : {}, { id: 'T-' + p.next++, createdAt: at, updatedAt: at });
      p.tickets.push(ticket); save();
      return copy(ticket);
    },
    async update(project, id, changes) {
      const t = projectOf(project).tickets.find((x) => x.id === id);
      if (!t) return null;
      const { id: _id, createdAt: _at, ...rest } = changes;
      Object.assign(t, rest, 'approvedBy' in rest && rest.approvedBy !== t.approvedBy ? { approvedAt: approves(rest.approvedBy) ? new Date().toISOString() : null } : {}, { updatedAt: new Date().toISOString() }); save();
      return copy(t);
    }
  };
}
export { open };
