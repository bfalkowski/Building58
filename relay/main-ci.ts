// Main's CI: whether the last CI run on main passed, for each repo this room works in. Two PRs that each
// pass can break main when they merge minutes apart, so CI runs on each push to main, and a red main is
// shown where the person and the Lead look.
//
// Every mainCiPollSeconds (Settings, 120) the relay asks gh run list --branch <base> --event push once for
// each repo and base branch that a task of this room uses, and for each one Autopilot is about to start a
// ticket in. A task that is done keeps its branch asked about for 15 intervals, so the run that its merge
// starts is seen. After that, and for a ticket Autopilot has not asked about for 3 intervals, the branch is
// not asked about, and its red line on Needs you clears. It keeps the last answer in memory, and asks
// again about a branch only once that answer is mainCiPollSeconds old. For each workflow it takes the
// newest finished run that a push started and that was not cancelled. Weekly and by-hand runs test more,
// such as Node 24 and 26, so they do not count. Main is
//   red      the newest such run of a workflow failed, timed out or could not start
//   green    every workflow's newest such run passed, or was skipped or neutral
//   none     there is no such run yet
//   unknown  gh did not answer, or sent something unreadable. A red main stays red through it for 10 minutes without an answer, so a held or failed look never lets a PR merge past a red main.
// Only red holds anything back: Needs you shows it with the failed run's link (relay/needs-you-plan.ts), the
// Lead's Floor shows it (relay/floor.ts), and Autopilot merges into that base branch only the fix of the red, which it also starts first (relay/autopilot.ts, relay/main-red.ts). It still starts other tickets.
// Below half the hour's calls it asks spacing() times less often, and under 100 calls it does not ask, and keeps the
// last answer (relay/gh.ts). When two workflows fail on one push (Audit and CI, ticket 2480), redOf names the newest failed run, as before, and failedOf names each failed run, which relay/main-red.ts looks at, so a failed CI run is rerun once while Audit is also red. It also keeps whether each finished run in that answer passed (runOf), for the wake condition of a parked ticket (relay/wake.ts). A run that is still going changes nothing, so main stays red until a run passes.
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as config from './config.ts';
import { oneLine } from './clean.ts';
import * as incidentsModule from './incidents.ts';
import * as tasksModule from './tasks.ts';

import * as door from './gh.ts';
import * as tasks from './tasks.ts';
import { classifyWord } from './ci-conclusion.ts';
import * as stuck from './stuck.ts';
import * as updates from './updates.ts';
const FIELDS = 'databaseId,workflowName,status,conclusion,url,headSha,event,createdAt';
const up = (x) => String(x || '').toUpperCase();

function stateOf(runs) {
  if (!Array.isArray(runs)) return { state: 'unknown', error: 'gh sent something unreadable' };
  const newest = new Map();
  const done = runs.filter((r) => r && r.event === 'push' && up(r.status) === 'COMPLETED' && ['fail', 'pass', 'skipped'].includes(classifyWord(r.conclusion)))
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  for (const r of done) if (!newest.has(r.workflowName || '')) newest.set(r.workflowName || '', r);
  if (!newest.size) return { state: 'none' };
  const failing = [...newest.values()].filter((r) => classifyWord(r.conclusion) === 'fail');
  const failed = failing[0];
  if (!failed) return { state: 'green', at: new Date(Math.max(...[...newest.values()].map((r) => Date.parse(r.createdAt) || 0)) || Date.now()).toISOString() };
  const shape = (r) => ({ at: oneLine(r.createdAt, 40), workflow: oneLine(r.workflowName, 80) || 'CI', sha: oneLine(r.headSha, 64), url: oneLine(r.url, 300), conclusion: oneLine(r.conclusion, 40).toLowerCase() });
  return { state: 'red', run: shape(failed), runs: failing.map(shape) };
}

const RUNS_KEPT = 500;
const runs = new Map();
function remember(list) {
  if (!Array.isArray(list)) return;
  for (const r of list) {
    if (!r || !r.databaseId || up(r.status) !== 'COMPLETED') continue;
    const id = String(r.databaseId);
    runs.delete(id);
    runs.set(id, classifyWord(r.conclusion) === 'pass' ? 'met' : 'not-met');
  }
  while (runs.size > RUNS_KEPT) runs.delete(runs.keys().next().value);
}
const runOf = (id) => runs.get(String(id)) || null;

const keyOf = (repo, branch) => repo + '\n' + branch;
const seen = new Map();
const wanted = new Map();
const WANTED_INTERVALS = 3;
const AFTER_DONE_INTERVALS = 15;
const afterDone = new Map();
const on = () => config.get('mainCiPollSeconds') > 0;

async function list(repo, branch) {
  const r = await door.exec(['run', 'list', '--branch', branch, '--event', 'push', '--limit', '20', '--json', FIELDS], { cwd: repo && fs.existsSync(repo) ? repo : os.homedir(), timeout: 20000 });
  if (r.err) return { state: 'unknown', error: door.said(r).slice(0, 160) };
  try { const parsed = JSON.parse(r.stdout); remember(parsed); return stateOf(parsed); } catch (e) { return { state: 'unknown', error: 'gh sent something unreadable' }; }
}
const UNCONFIRMED_MS = 10 * 60 * 1000;
const settle = (was, now, at = Date.now()) => (now.state === 'unknown' && was && was.state === 'red' && at - (was.confirmed || was.at || 0) < UNCONFIRMED_MS ? { ...was, error: now.error } : now);
const asking = new Map();
function ask(repo, branch) {
  const key = keyOf(repo, branch);
  if (asking.has(key)) return asking.get(key);
  const done = list(repo, branch).then((answer) => {
    const was = seen.get(key), now = settle(was, answer);
    if (now.state === 'red' && (!was || was.state !== 'red')) console.log(new Date().toISOString().slice(11, 19), 'Main is red: ' + branch + ' in ' + repo + ', ' + now.run.workflow + ' ' + now.run.url);
    if (was && was.state === 'red' && now.state === 'green') console.log(new Date().toISOString().slice(11, 19), 'Main is green again: ' + branch + ' in ' + repo + '.');
    for (const channel of tasks.channels()) {
      if (!reposOf(channel).has(key)) continue;
      if (now.state === 'red') stuck.raise(channel, { kind: 'main-red', id: 'main ' + repo + ' ' + branch, text: 'Main is red: ' + branch + ' in ' + repo + ', ' + now.run.workflow + ' ' + now.run.url });
      else if (now.state === 'green') stuck.clear(channel, 'main ' + repo + ' ' + branch);
    }
    updates.noteMain(repo, branch, now);
    const long = now.state === 'red' ? updates.longRed(repo, branch, Date.now()) : null;
    if (long) incidentsModule.reportAll({ kind: 'main-red-long', id: long.sha + ' ' + long.since, commit: long.sha, pr: updates.prOf(long.sha), minutes: long.minutes, since: long.since });
    seen.set(key, Object.assign(now, { repo, branch, at: Date.now(), confirmed: now.confirmed || Date.now() }));
    return seen.get(key);
  }).finally(() => asking.delete(key));
  asking.set(key, done);
  return done;
}

const lived = (entry, intervals) => Date.now() - entry.at <= config.get('mainCiPollSeconds') * 1000 * intervals;
function reposOf(channel) {
  const out = new Map();
  for (const t of tasksModule.list(channel)) {
    if (!t.repo || !t.base) continue;
    const key = keyOf(t.repo, t.base);
    if (t.state !== 'done' || (afterDone.has(key) && lived(afterDone.get(key), AFTER_DONE_INTERVALS))) out.set(key, [t.repo, t.base]);
  }
  for (const [key, entry] of wanted.get(channel) || []) if (lived(entry, WANTED_INTERVALS)) out.set(key, entry.pair);
  return out;
}

const fresh = (key) => { const was = seen.get(key); return was && (door.paused() || Date.now() - was.at < config.get('mainCiPollSeconds') * 1000 * door.spacing()) ? was : null; };
async function check(channel, repo, branch) {
  if (!on() || !repo || !branch) return null;
  const key = keyOf(repo, branch);
  if (!wanted.has(channel)) wanted.set(channel, new Map());
  wanted.get(channel).set(key, { pair: [repo, branch], at: Date.now() });
  return fresh(key) || (door.paused() ? null : ask(repo, branch));
}

let polling = false;
async function poll() {
  if (polling || door.paused()) return;
  polling = true;
  try {
    const all = new Map();
    for (const channel of tasks.channels()) {
      for (const t of tasks.list(channel)) if (t.repo && t.base && t.state !== 'done') afterDone.set(keyOf(t.repo, t.base), { at: Date.now() });
      for (const [key, entry] of wanted.get(channel) || []) if (!lived(entry, WANTED_INTERVALS)) wanted.get(channel).delete(key);
    }
    for (const channel of tasks.channels()) for (const [key, pair] of reposOf(channel)) all.set(key, pair);
    for (const [key, entry] of afterDone) if (!lived(entry, AFTER_DONE_INTERVALS)) afterDone.delete(key);
    for (const [key, was] of seen) {
      if (all.has(key)) continue;
      for (const channel of tasks.channels()) stuck.clear(channel, 'main ' + was.repo + ' ' + was.branch);
      seen.delete(key);
    }
    for (const [key, [repo, branch]] of all) if (!fresh(key)) await ask(repo, branch);
  } finally { polling = false; }
}
config.every('mainCiPollSeconds', () => { poll().catch((e) => console.error('Main CI: ' + e.message)); }, 5000, 1000, undefined, true);

function redOf(channel) {
  if (!on()) return [];
  const out = [];
  for (const key of reposOf(channel).keys()) {
    const s = seen.get(key);
    if (s && s.state === 'red') out.push({ repo: s.repo, name: path.basename(s.repo), branch: s.branch, run: s.run });
  }
  return out;
}

function failedOf(channel) {
  if (!on()) return [];
  const out = [];
  for (const key of reposOf(channel).keys()) {
    const s = seen.get(key);
    if (s && s.state === 'red') for (const run of s.runs || [s.run]) out.push({ repo: s.repo, name: path.basename(s.repo), branch: s.branch, run });
  }
  return out;
}

const latest = (repo, branch) => seen.get(keyOf(repo, branch)) || null;

export { stateOf, settle, check, poll, redOf, failedOf, latest, runOf, remember };
