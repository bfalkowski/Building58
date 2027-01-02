// What the monitor (relay/monitor.ts) keeps, in RELAY_MONITOR_FILE (monitor.json in the state folder, or the database
// when the room's store is PostgreSQL, relay/store.ts): for each channel and repo, the time of the first look (issues
// opened before it are never filed), the number of looks, the issues seen and the tickets filed, the issues that wait
// for the day's limit at the last look, and the id of the ticket for each issue it filed. For each channel it also keeps
// stopped: set when the kept share fell under the floor and the monitor turned itself off, with the time and the words
// for Needs you. Tickets filed before that time are not counted again. This file loads only the state folder and the
// store, so a test of the loop (relay/monitor-run.ts) does not load the tickets or Needs you.
// waitingOf(channel, repos) adds the waiting counts of the listed repos, for the low Needs you line of relay/monitor.ts needsOf.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';

const FILE = state.file('monitor.json', 'RELAY_MONITOR_FILE');
const ownsFile = claim(FILE);
const store = ownsFile ? files.load(FILE, { repos: {}, stopped: {} }, (v) => files.isRecord(v) && files.isRecordOfRecords(v.repos) && (v.stopped === undefined || files.isRecordOfRecords(v.stopped))) : { repos: {}, stopped: {} };
store.stopped = store.stopped || {};
const reposOf = (channel) => store.repos[channel] || (store.repos[channel] = {});
const repoOf = (channel, repo) => { const r = reposOf(channel); return r[repo] || (r[repo] = { firstLook: null, looks: 0, seen: 0, filed: 0, waiting: 0, issues: {} }); };
const waitingOf = (channel, repos: string[]): number => Object.entries(reposOf(channel)).reduce((n: number, [name, r]: [string, any]) => n + (repos.includes(name) ? Number(r.waiting) || 0 : 0), 0);
const stoppedOf = (channel) => store.stopped[channel] || null;
const stop = (channel, at, line) => { store.stopped[channel] = { at, line }; };
function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the monitor to ' + FILE + ': ' + e.message); }
}

export { repoOf, waitingOf, stoppedOf, stop, save, FILE };
