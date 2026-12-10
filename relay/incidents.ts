// The change failures the room learns from. report() is called by whatever sees one (an Update that rolled
// back or a relay that came back from a rollback, an Update that brought in a revert PR, the main CI check
// seeing main red for over an hour). The same failure seen twice, by any of them, is one incident: it logs one
// jam of its kind (relay/jams.js, by room) and shows one line on Needs you (relay/needs-you-plan.ts) that says
// what happened and that a review is under way. Incidents are kept 90 days in RELAY_INCIDENTS_FILE
// (incidents.json in the state folder), so a restart does not raise one again, and the line stays on Needs you
// for 3 days or until the person dismisses it. The plain rules are in relay/incident-plan.ts.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import * as state from './state.ts';
const files = require('./store.ts');
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import * as plan from './incident-plan.ts';

const KEEP_DAYS = 90;
const SHOWN_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;
const FILE = state.file('incidents.json', 'RELAY_INCIDENTS_FILE');
const ownsFile = claim(FILE);
let store = files.load(FILE, {}, files.isRecord);
if (!store || typeof store !== 'object' || Array.isArray(store)) store = {};

function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store, { compact: true }); } catch (e) { console.error('Could not save the incidents to ' + FILE + ': ' + e.message); }
}
const of = (channel) => (Array.isArray(store[channel]) ? store[channel] : (store[channel] = []));

function report(channel, found) {
  if (!channel || !plan.KINDS.includes(found.kind)) return null;
  const key = plan.keyOf(found.kind, found.id), list = of(channel);
  if (list.some((i) => i.key === key)) return null;
  const now = Date.now();
  const incident: Record<string, any> = { key, kind: found.kind, commit: oneLine(found.commit, 64) || null, pr: found.pr ? oneLine(found.pr, 20) : null, revert: found.revert ? oneLine(found.revert, 20) : null, why: oneLine(found.why, 120) || null, minutes: found.minutes || null, since: found.since || null, at: new Date(now).toISOString() };
  incident.line = plan.lineOf(incident);
  list.push(incident);
  store[channel] = list.filter((i) => Date.parse(i.at) >= now - KEEP_DAYS * DAY);
  save();
  const since = Date.parse(found.since);
  require('./jams.js').record(channel, { kind: found.kind, by: 'room', fix: oneLine(incident.line, 200), pr: incident.pr ? '#' + incident.pr : undefined, since: Number.isFinite(since) && since <= now ? new Date(since).toISOString() : undefined });
  return incident;
}
const channels = () => require('./tasks.ts').channels();
const reportAll = (found) => channels().map((c) => report(c, found)).filter(Boolean);

const listOf = (channel) => of(channel).slice();
const needsOf = (channel, now) => of(channel).filter((i) => now - Date.parse(i.at) < SHOWN_DAYS * DAY).map((i) => ({ id: 'incident|' + i.key, kind: i.kind, line: i.line, pr: i.pr, commit: i.commit }));

export { report, reportAll, listOf, needsOf, KEEP_DAYS, FILE };
