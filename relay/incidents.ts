// The change failures the room learns from. report() is called by whatever sees one (an Update that rolled
// back or a relay that came back from a rollback, an Update that brought in a revert PR, the main CI check
// seeing main red for over an hour). The same failure seen twice, by any of them, is one incident: it logs one
// jam of its kind (relay/jams.ts, by room) and shows one line on Needs you (relay/needs-you-plan.ts) that says
// what happened and that a review is under way. Incidents are kept 90 days in RELAY_INCIDENTS_FILE
// (incidents.json in the state folder), so a restart does not raise one again, and the line stays on Needs you
// for 3 days or until the person dismisses it. The plain rules are in relay/incident-plan.ts.
//
// A pause by the manager (relay/pause.ts, why manager) is also an incident, of kind manager-pause, kept the same 90 days:
// at (when), reason, evidence (the manager's optional --evidence), resumedBy and resumedAt (who resumed and when), minutes
// (how long the room was paused), and what changed meanwhile: filed (tickets filed while paused), merged (PRs merged) and
// reverted (revert PRs that merged). It is not a jam and gives no line until the room resumes. Then Needs you asks the person
// "Was this pause needed?" (kind pause-review) until they answer yes, partly or no, with an optional line why:
//   answerPause(channel, key, { needed, why }) -> the incident, or null when it is not a pause or not there
// The manager may also write a retro on a resumed pause (retroPause, bun relay/ticket.ts retro pause ID --needed yes|no|partly --why "line"),
// kept in the incident's own retro field, apart from the person's needed and why: it never fills, replaces or hides them. A second retro
// replaces the first. pastPauses(channel) gives the last 20 pauses, newest first, each with its id (the pause's start in ms), reason,
// evidence, verdict (the person's, or null), retro (the manager's, or null) and counted: the person's verdict when there is one, else the
// retro's, else null, so the person's answer wins when they differ. pastCount(channel) is { needed, judged, total }: how many pauses
// counted yes, how many counted at all, how many there are. pauseMonths(channel) is the same pauses by month for the Metrics card
// (relay/pause-months-plan.ts). The ntfy push for a new pause says it.
import * as state from './state.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import * as plan from './incident-plan.ts';
import * as pauseMonthsPlan from './pause-months-plan.ts';
import * as files from './store.ts';
import * as jamsModule from './jams.ts';
import * as tasksModule from './tasks.ts';
import * as hooks from './hooks.ts';
import { mergedAtOf } from './merged-at.ts';

const KEEP_DAYS = 90;
const SHOWN_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;
const FILE = state.file('incidents.json', 'RELAY_INCIDENTS_FILE');
const ownsFile = claim(FILE);
const store = files.load(FILE, {}, files.isRecordOfLists);

function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store, { compact: true }); } catch (e) { console.error('Could not save the incidents to ' + FILE + ': ' + e.message); }
}
const of = (channel) => store[channel] || (store[channel] = []);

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
  jamsModule.record(channel, { kind: found.kind, by: 'room', fix: oneLine(incident.line, 200), pr: incident.pr ? '#' + incident.pr : undefined, since: Number.isFinite(since) && since <= now ? new Date(since).toISOString() : undefined });
  return incident;
}
const channels = () => tasksModule.channels();
const reportAll = (found) => channels().map((c) => report(c, found)).filter(Boolean);

const PAUSE = 'manager-pause';
const NEEDED = ['yes', 'partly', 'no'];
const pauseKey = (since) => PAUSE + ' ' + since;
const openPause = (channel, since) => of(channel).find((i) => i.key === pauseKey(since));

function pauseStarted(channel, p) {
  if (!channel || openPause(channel, p.since)) return null;
  const incident: Record<string, any> = { key: pauseKey(p.since), kind: PAUSE, at: new Date(p.since).toISOString(), reason: oneLine(p.reason, 200), evidence: oneLine(p.evidence, 400) || null, resumedBy: null, resumedAt: null, minutes: null, filed: 0, merged: null, reverted: null, needed: null, why: null, retro: null };
  of(channel).push(incident);
  store[channel] = of(channel).filter((i) => Date.parse(i.at) >= Date.now() - KEEP_DAYS * DAY);
  save();
  return incident;
}
function pauseFiled(channel) {
  const open = of(channel).find((i) => i.kind === PAUSE && !i.resumedAt);
  if (!open) return;
  open.filed += 1;
  save();
}
function pauseEnded(channel, p, by, now) {
  const incident = channel && openPause(channel, p.since);
  if (!incident || incident.resumedAt) return null;
  let merged = 0;
  try { merged = tasksModule.list(channel).filter((t) => Date.parse(mergedAtOf(t)) >= p.since).length; } catch (e) { console.error('Could not count the PRs merged during the pause: ' + e.message); }
  incident.resumedBy = oneLine(by || 'the person', 40);
  incident.resumedAt = new Date(now).toISOString();
  incident.minutes = Math.max(1, Math.round((now - p.since) / 60000));
  incident.merged = merged;
  incident.reverted = of(channel).filter((i) => i.kind === 'revert' && Date.parse(i.at) >= p.since).length;
  save();
  return incident;
}
function answerPause(channel, key, answer) {
  const incident = of(channel).find((i) => i.key === key && i.kind === PAUSE && i.resumedAt);
  if (!incident) return null;
  if (!NEEDED.includes(answer && answer.needed)) return null;
  incident.needed = answer.needed;
  incident.why = oneLine(answer.why, 200) || null;
  save();
  return incident;
}
function retroPause(channel, id, retro) {
  const key = /^\d+$/.test(String(id)) ? pauseKey(String(id)) : String(id);
  const incident = of(channel).find((i) => i.key === key && i.kind === PAUSE && i.resumedAt);
  if (!incident) return null;
  if (!NEEDED.includes(retro && retro.needed)) return null;
  incident.retro = { needed: retro.needed, why: oneLine(retro.why, 200) || null, at: new Date().toISOString() };
  save();
  return incident;
}
const countedOf = (i) => (i.needed || (i.retro && i.retro.needed) || null);
function pastPauses(channel) {
  return of(channel).filter((i) => i.kind === PAUSE).slice(-20).reverse().map((i) => ({
    id: i.key.slice(PAUSE.length + 1), at: i.at, reason: i.reason, evidence: i.evidence, resumedBy: i.resumedBy, resumedAt: i.resumedAt, minutes: i.minutes,
    filed: i.filed, merged: i.merged, reverted: i.reverted,
    verdict: i.needed ? { needed: i.needed, why: i.why } : null,
    retro: i.retro ? { needed: i.retro.needed, why: i.retro.why, at: i.retro.at } : null,
    counted: countedOf(i),
  }));
}
const pauseRows = (channel) => of(channel).filter((i) => i.kind === PAUSE).map((i) => ({ at: i.at, minutes: i.minutes, verdict: countedOf(i) }));
function pauseMonths(channel) { return pauseMonthsPlan.monthsOf(pauseRows(channel)); }
function pastCount(channel) {
  const all = of(channel).filter((i) => i.kind === PAUSE);
  return { needed: all.filter((i) => countedOf(i) === 'yes').length, judged: all.filter((i) => countedOf(i)).length, total: all.length };
}
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
function pauseLine(i) {
  const filed = plural(i.filed, 'ticket', 'tickets') + ' filed', merged = plural(i.merged || 0, 'PR', 'PRs') + ' merged', reverted = (i.reverted || 0) + ' reverted';
  return oneLine('The manager paused the room at ' + i.at.slice(0, 16).replace('T', ' ') + ' UTC: ' + String(i.reason).replace(/[.\s]+$/, '') + (i.evidence ? ' (evidence: ' + String(i.evidence).replace(/[.\s]+$/, '') + ')' : '') + '. ' + (i.resumedBy || 'The person') + ' resumed it after ' + plural(i.minutes, 'minute', 'minutes') + '. Meanwhile: ' + filed + ', ' + merged + ', ' + reverted + '. Was this pause needed?', 600);
}

hooks.paused((p, fresh) => {
  if (!fresh || p.why !== 'manager') return;
  try { pauseStarted(p.channel, p); } catch (e) { console.error('Could not keep the manager pause as an incident: ' + e.message); }
});
hooks.resumed((p, ms, by) => {
  if (p.why !== 'manager') return;
  try { pauseEnded(p.channel, p, by, p.since + ms); } catch (e) { console.error('Could not close the manager pause incident: ' + e.message); }
});
hooks.ticketFiled((channel) => { try { pauseFiled(channel); } catch (e) { console.error('Could not count a ticket filed during the pause: ' + e.message); } });

const listOf = (channel) => of(channel).slice();
const pausesOf = (channel) => of(channel).filter((i) => i.kind === PAUSE).slice();
const needsOf = (channel, now) => of(channel).filter((i) => i.kind !== PAUSE && now - Date.parse(i.at) < SHOWN_DAYS * DAY).map((i) => ({ id: 'incident|' + i.key, kind: i.kind, line: i.line, pr: i.pr, commit: i.commit })).concat(of(channel).filter((i) => i.kind === PAUSE && i.resumedAt && !i.needed).map((i) => ({ id: 'pause-review|' + i.key, pause: i.key, line: pauseLine(i) })));

export { report, reportAll, listOf, pausesOf, needsOf, answerPause, retroPause, pastPauses, pastCount, pauseMonths, pauseStarted, pauseEnded, NEEDED, KEEP_DAYS, FILE };
