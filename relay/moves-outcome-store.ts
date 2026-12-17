// The outcome posts of tickets with a Moves line (relay/moves-outcome.ts), kept in RELAY_MOVES_OUTCOME_FILE
// (moves-outcome.json in the state folder): which tickets were posted, and what each post said (the tile name, the two
// numbers, the outcome and the time), so the list stays after a restart. This file loads only the state folder and
// the file store, so a test of the posting loop (relay/moves-outcome-run.ts) does not load the tickets or the chat.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';

const FILE = state.file('moves-outcome.json', 'RELAY_MOVES_OUTCOME_FILE');
const ownsFile = claim(FILE);
const store = ownsFile ? files.load(FILE, { posted: {}, results: {} }, (v) => files.isRecord(v) && files.isRecordOfRecords(v.posted) && (v.results === undefined || files.isRecordOfRecords(v.results))) : { posted: {}, results: {} };
store.results = store.results || {};
const postedOf = (channel) => store.posted[channel] || (store.posted[channel] = {});
const resultsOf = (channel) => store.results[channel] || (store.results[channel] = {});
function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the outcome posts to ' + FILE + ': ' + e.message); }
}

export { postedOf, resultsOf, save, FILE };
