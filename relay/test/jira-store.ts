// A ticket store with ids in three styles, 1044, T-12 and B58-123, so a test can show that nothing outside a store
// matches a pattern on an id. The tickets are Ready, so the only list can name them.
import * as memory from './memory-store.ts';
function open() {
  const base = memory.open();
  const at = '2026-01-01T00:00:00.000Z';
  const seed = (id, labels) => ({ id, title: 'Ticket ' + id, body: 'x', status: 'ready', priority: 'normal', createdBy: 'you', approvedBy: 'you', labels, createdAt: at, updatedAt: at });
  const tickets = [seed('1044', ['flaky']), seed('T-12', []), seed('B58-123', [])];
  return { ...base, async list() { return tickets.map((t) => ({ ...t })); }, async get(p, id) { const t = tickets.find((x) => x.id === id); return t ? { ...t } : null; } };
}
export { open };
