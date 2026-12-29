// The Update record: one entry for each Update that ended, kept 90 days in RELAY_UPDATES_FILE (updates.json in
// the state folder), and the times main's CI went red and green. relay/update.ts writes an entry for each
// Update, and relay/main-ci.ts writes the red and green times. relay/dora.ts makes the DORA measures of the
// Metrics page from them (relay/metrics.ts). An entry holds only ids and times:
//   startedAt, endedAt  when the Update began and when it ended
//   from, to            the commit it came from and the commit it went to
//   waitedMs            how long it waited for a quiet moment before it pulled
//   result              done (new code came in), rolled_back, or refused
//   commits, prs        the first-parent commits it brought in, and for each merged PR its number, merge
//                       commit, merge time, its first commit's time, and the PR it reverts, if it is a revert
// A step of the one-merge-at-a-time Update (RELAY_ROLLBACK=1) is an entry of its own.
import * as state from './state.ts';
import * as dora from './dora.ts';
import { claim } from './lockfile.ts';
import * as files from './store.ts';
import * as tasks from './tasks.ts';
import * as incidentsModule from './incidents.ts';
import * as incidentPlanModule from './incident-plan.ts';

const KEEP_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;
const MAX_UPDATES = 2000;
const MAX_REDS = 500;
const MAX_COMMITS = 100;
const RESULTS = ['done', 'rolled_back', 'refused'];
const FILE = state.file('updates.json', 'RELAY_UPDATES_FILE');

const store = shape(files.load(FILE, {}, files.isRecord));
const ownsFile = claim(FILE);
function shape(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return { updates: Array.isArray(s.updates) ? s.updates : [], reds: Array.isArray(s.reds) ? s.reds : [] };
}
function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store, { compact: true }); } catch (e) { console.error('Could not save the Update record to ' + FILE + ': ' + e.message); }
}
function prune(now) {
  const from = now - KEEP_DAYS * DAY;
  store.updates = store.updates.filter((u) => Date.parse(u.endedAt) >= from).slice(-MAX_UPDATES);
  store.reds = store.reds.filter((r) => Date.parse(r.since) >= from).slice(-MAX_REDS);
}

const sha = (x) => (typeof x === 'string' && /^[0-9a-f]{7,64}$/.test(x) ? x : null);
const git = (dir, args) => tasks.git(dir, args).catch(() => '');
async function describe(dir, from, to) {
  if (!sha(from) || !sha(to) || from === to) return { commits: [], prs: [] };
  const raw = await git(dir, ['log', '--first-parent', '-n', String(MAX_COMMITS), '--format=%H%x09%P%x09%cI%x09%s%x09%b%x1e', from + '..' + to]);
  const lines = raw.split('\x1e').map((r) => r.replace(/^\n/, '').split('\n')[0]).filter(Boolean);
  const merges = lines.map((l) => l.split('\t')).filter((f) => f[1] && f[1].split(' ').length > 1);
  const firsts = new Map();
  for (const f of merges) {
    const [p, q] = f[1].split(' ');
    const dates = (await git(dir, ['log', '-n', '500', '--format=%aI', p + '..' + q])).split('\n').filter(Boolean).map((d) => Date.parse(d)).filter(Number.isFinite);
    if (dates.length) firsts.set(p + ' ' + q, new Date(Math.min(...dates)).toISOString());
  }
  return { commits: lines.map((l) => l.split('\t')[0]).filter(sha), prs: dora.prsOf(lines.join('\n'), (p, q) => firsts.get(p + ' ' + q) || null).slice(0, MAX_COMMITS) };
}

function make(info) {
  const at = (x) => (Number.isFinite(Number(x)) ? new Date(Number(x)).toISOString() : null);
  const startedAt = at(info.startedAt), endedAt = at(info.endedAt);
  if (!startedAt || !endedAt || !RESULTS.includes(info.result)) return null;
  return { startedAt, endedAt, from: sha(info.from), to: sha(info.to), waitedMs: Math.max(0, Math.round(Number(info.waitedMs) || 0)), result: info.result, commits: info.commits || [], prs: info.prs || [] };
}
async function note(dir, info) {
  try {
    const entry = make(Object.assign({ endedAt: Date.now() }, info));
    if (!entry) return null;
    if (entry.result === 'done' && entry.from && entry.from === entry.to) return null;
    if (entry.result !== 'refused') Object.assign(entry, await describe(dir, entry.from, entry.to));
    store.updates.push(entry);
    prune(Date.now());
    save();
    failuresOf(entry);
    return entry;
  } catch (e) {
    console.error('Could not note the Update: ' + e.message);
    return null;
  }
}
function failuresOf(entry) {
  try {
    const incidents = incidentsModule;
    if (entry.result === 'rolled_back' && entry.to) incidents.reportAll({ kind: 'rollback', id: entry.to, commit: entry.to, pr: prOf(entry.to), since: entry.startedAt });
    if (entry.result !== 'done') return;
    for (const p of entry.prs) {
      if (!p.revert) continue;
      const broke = typeof p.revert === 'number' ? store.updates.flatMap((u) => u.prs).find((x) => x.pr === p.revert) : null;
      incidents.reportAll({ kind: 'revert', id: String(p.pr), revert: String(p.pr), commit: broke && broke.sha, pr: typeof p.revert === 'number' ? String(p.revert) : null, since: broke && broke.mergedAt });
    }
  } catch (e) {
    console.error('Could not raise an incident from the Update: ' + e.message);
  }
}
function noteMain(repo, branch, now) {
  const was = store.reds;
  store.reds = dora.noteMain(was, { repo, branch, state: now.state, run: now.run && { sha: now.run.sha, createdAt: now.run.at }, at: now.at });
  if (store.reds !== was) { prune(Date.now()); save(); }
}
function markRed(repo, branch, sha, timeout) {
  const red = store.reds.find((r) => r.repo === repo && r.branch === branch && r.sha === sha && r.timeout === undefined);
  if (!red) return;
  red.timeout = !!timeout;
  save();
}
function longRed(repo, branch, now) {
  return incidentPlanModule.longRed(store.reds, repo, branch, now);
}
function prOf(sha) {
  const found = sha && store.updates.flatMap((u) => u.prs).find((p) => p.sha === sha);
  return found ? String(found.pr) : null;
}

const updatesList = () => store.updates.slice();
const redsList = (repos) => store.reds.filter((r) => !repos || repos.includes(r.repo));

export { note, noteMain, markRed, longRed, prOf, describe, updatesList, redsList, KEEP_DAYS, FILE };
