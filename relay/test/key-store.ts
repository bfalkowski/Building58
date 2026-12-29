// A ticket store whose ids are Jira keys, B58-123, B58-124 and on, kept in memory. The tests run on it beside the local store
// (T-1) and the GitHub one (digits) to show that nothing outside a store reads a number out of an id, sorts by it or builds a link from it.
import * as memory from './memory-store.ts';
function open() {
  const base = memory.open();
  let next = 123;
  return { ...base, name: 'jira keys', async create(p, fields) { const t = await base.create(p, fields), id = 'B58-' + next++; return base.rename(p, t.id, id); } };
}
export { open };
