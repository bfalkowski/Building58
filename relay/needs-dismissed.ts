// What the person dismissed from Needs you (relay/needs-you.ts). Each item has an id, which says what it is
// about, and a cause, which says why it is there now: its words with the counts of time taken out, its task's
// state and its PR's head. A dismissed item stays hidden while its cause is the same. When the cause changes, or the
// item leaves the list and comes back, it shows again.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import * as state from './state.ts';
const files = require('./store.ts');
import { claim } from './lockfile.ts';

const FILE = state.file('needs-dismissed.json', 'RELAY_NEEDS_DISMISSED_FILE');
const KEPT = 200;
const ownsFile = claim(FILE);
let store = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecord);
function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the dismissed Needs you items to ' + FILE + ': ' + e.message); }
}
const of = (channel) => store[channel] || (store[channel] = {});

const idOf = (i) => i.id || [i.kind, i.terminal, i.task, i.ticket, i.pr].map((x) => x || '').join('|') + (i.terminal || i.task || i.ticket || i.pr ? '' : '|' + timeless(i.line).slice(0, 80));
const timeless = (line) => String(line || '').replace(/\b\d+ (seconds?|minutes?|hours?|days?)\b/g, 'N $1');
const causeOf = (i, extra?) => [timeless(i.line), extra || ''].join('|');

function dismiss(channel, id, cause) {
  const mine = of(channel);
  delete mine[id];
  mine[id] = cause;
  for (const k of Object.keys(mine).slice(0, Math.max(0, Object.keys(mine).length - KEPT))) delete mine[k];
  save();
}
function visible(channel, items) {
  const mine = of(channel), ids = new Set(items.map((i) => i.id));
  let forgot = false;
  for (const id of Object.keys(mine)) if (!ids.has(id)) { delete mine[id]; forgot = true; }
  if (forgot) save();
  return items.filter((i) => mine[i.id] !== i.cause);
}

export { dismiss, visible, idOf, causeOf };
