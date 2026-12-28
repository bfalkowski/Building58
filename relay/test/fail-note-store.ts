// A test ticket store: the local store, except that a note fails while the file named by FAIL_NOTE_FLAG exists.
import fs from 'fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const local = require('../ticket-stores/local.ts');

function open(options?) {
  const store = local.open(options);
  store.addNote = async (project, id, note) => {
    if (process.env.FAIL_NOTE_FLAG && fs.existsSync(process.env.FAIL_NOTE_FLAG)) throw new Error('note write failed');
    const now = await store.get(project, id);
    return store.update(project, id, { notes: ((now && now.notes) || []).concat(note) });
  };
  return store;
}
export { open };
