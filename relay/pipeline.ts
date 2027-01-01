// A PR's pipeline: what the checks on its latest commit say. Automatic reviews wait for it
// (relay/reviews.ts), and the Board shows it (relay/tasks.ts).
//
// The relay asks gh pr view --json headRefOid,statusCheckRollup every pipelinePollSeconds (Settings)
// for each PR that someone here watches, and keeps the last answer in memory. 0 stops asking, and
// then nothing waits for a pipeline. A pipeline is one of:
//   green    every check passed, or was skipped or neutral
//   red      a check failed
//   pending  a check has not finished
//   none     the PR has no checks at all. Right after a push GitHub may not have started them yet,
//            so this is waited on for pipelineNoChecksSeconds, and then it means no pipeline
//   unknown  gh did not answer, or sent something unreadable
// A PR's rollup lists a job only once GitHub has queued it, and a job that needs another is queued after
// it ends. So for seconds after a push the only checks listed can be the quick ones, all passed, while
// the tests have not been queued. That is green by the rule above and is not the pipeline. Only the
// aggregate check named pipeline, which needs every other job and always runs, says the run is over.
// A green rollup without it (aggregate false) makes a review wait as a PR with no checks does.
// A check name can appear once for each run on the commit. Only the newest run of each name counts
// (startedAt, then completedAt), so a cancelled older run does not turn a passed newer run red.
// A red pipeline whose newest runs are all cancelled or passed, none running, keeps them as cancelled (cancelledOf). It is not
// a failed pipeline: no Dev is told to fix it, and relay/ci-cancelled.ts reruns it once.
// It keeps the name and address of each failed check too (failed), for the shared failure channels (relay/failures.ts).
// It also keeps whether the PR is still open (open: false once it merged or closed), since a review
// that waits for a PR that is gone never starts.
import * as config from './config.ts';
import * as gh from './gh.ts';
import { classify, isBad } from './ci-conclusion.ts';

const CALM_MS = 10 * 60 * 1000;

function newestRuns(rollup) {
  const all = Array.isArray(rollup) ? rollup : [];
  const key = (c) => String(c.name || c.context || '');
  const at = (c) => [Date.parse(c.startedAt) || 0, Date.parse(c.completedAt) || 0];
  const newer = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);
  const best = new Map();
  for (const c of all) {
    if (!key(c) || !c.startedAt) continue;
    const had = best.get(key(c));
    if (!had || newer(at(c), had) > 0) best.set(key(c), at(c));
  }
  return all.filter((c) => !best.has(key(c)) || !c.startedAt || newer(at(c), best.get(key(c))) === 0);
}

function stateOf(rollup) {
  const checks = newestRuns(rollup);
  if (!checks.length) return 'none';
  if (checks.some(isBad)) return 'red';
  if (checks.some((c) => !['pass', 'skipped'].includes(classify(c)))) return 'pending';
  return 'green';
}

const AGGREGATE = 'pipeline';
function failingOf(rollup) {
  return newestRuns(rollup).some((c) => classify(c) === 'fail');
}
function hasAggregate(rollup) {
  return newestRuns(rollup).some((c) => String(c.name || c.context || '') === AGGREGATE);
}
function failedOf(rollup) {
  const out = [];
  for (const c of newestRuns(rollup)) {
    const name = String(c.name || c.context || '').slice(0, 80);
    if (name && name !== AGGREGATE && classify(c) === 'fail') out.push({ name, url: String(c.detailsUrl || c.targetUrl || '').slice(0, 300) });
  }
  return out;
}

function cancelledOf(rollup) {
  const checks = newestRuns(rollup);
  if (checks.some((c) => !['pass', 'skipped', 'cancelled'].includes(classify(c)))) return [];
  return checks.filter((c) => classify(c) === 'cancelled').map((c) => ({ name: String(c.name || c.context || '').slice(0, 80), url: String(c.detailsUrl || c.targetUrl || '').slice(0, 300), completedAt: Date.parse(c.completedAt) || 0 }));
}

const cancelledOnly = (p) => !!p && p.state === 'red' && !!p.cancelled && p.cancelled.length > 0;

function gate(p, { heldAt, lastHead, now, grace }) {
  const waited = (since) => now - Math.max(since || 0, heldAt || 0) >= grace;
  if (!p) return { go: false, why: 'Asking GitHub about its checks.' };
  if (p.open === false) return { go: false, gone: true, why: 'It was ' + (p.prState === 'MERGED' ? 'merged' : 'closed') + ' before its review started.' };
  if (p.conflict) return { go: false, conflict: true, why: 'It conflicts with main.' };
  if (p.state === 'unknown') return waited(p.since) ? { go: true, why: 'gh could not read its checks (' + p.error + '), so the review starts without them.' } : { go: false, why: 'gh could not read its checks: ' + p.error };
  if (lastHead && p.head === lastHead && !waited(0)) return { go: false, why: 'Waiting for GitHub to see the push.' };
  if (p.state === 'green' && p.aggregate === false) return waited(p.since) ? { go: true, why: 'It has no pipeline check, so the review starts with its other checks passed.' } : { go: false, why: 'Waiting for its pipeline check to appear.' };
  if (p.state === 'green') return { go: true };
  if (cancelledOnly(p)) return { go: false, cancelled: true, why: 'GitHub cancelled its run, so the relay reruns it.' };
  if (p.state === 'red') return { go: false, red: true, why: 'A check failed.' };
  if (p.state === 'pending') return { go: false, why: 'Its checks are running.' };
  return waited(p.since) ? { go: true, why: 'It has no checks, so the review starts with no pipeline.' } : { go: false, why: 'No checks have started yet.' };
}

const seen = new Map();
const sources = [];
const watch = (fn) => sources.push(fn);
const closers = [];
const onClosed = (fn) => closers.push(fn);
const on = () => config.get('pipelinePollSeconds') > 0;
const of = (pr) => (pr && seen.get(pr)) || null;
gh.waiting((pr) => { const p = seen.get(pr); return !!p && p.state !== 'pending' && p.state !== 'unknown' && p.open !== false && Date.now() - p.since > CALM_MS; });

async function view(pr, cwd, fresh) {
  try {
    const p = await gh.pr(pr, cwd, { fresh });
    const prState = String(p.state || 'OPEN').toUpperCase();
    return { state: stateOf(p.statusCheckRollup), failed: failedOf(p.statusCheckRollup), cancelled: cancelledOf(p.statusCheckRollup), failing: failingOf(p.statusCheckRollup), aggregate: hasAggregate(p.statusCheckRollup), conflict: p.mergeStateStatus === 'DIRTY' || p.mergeable === 'CONFLICTING', head: String(p.headRefOid || ''), body: typeof p.body === 'string' ? p.body : null, prState, open: prState === 'OPEN' };
  } catch (e) {
    return { state: 'unknown', error: e instanceof SyntaxError ? 'gh sent something unreadable' : e.message.slice(0, 160) };
  }
}
const asking = new Map();
function ask(pr, cwd, fresh?) {
  if (asking.has(pr)) return asking.get(pr);
  const done = view(pr, cwd, fresh).then((now) => {
    const was = seen.get(pr), at = Date.now();
    const same = was && was.state === now.state && (now.state === 'unknown' || was.head === now.head);
    seen.set(pr, Object.assign(now, { head: now.head || (was && was.head) || null, since: same ? was.since : at, at }));
    if (now.open === false && !(was && was.open === false)) for (const fn of closers) { try { fn(pr); } catch (e) { console.error('Pipeline: ' + e.message); } }
    return seen.get(pr);
  }).finally(() => asking.delete(pr));
  asking.set(pr, done);
  return done;
}
let polling = false;
async function poll() {
  if (polling || gh.paused()) return;
  polling = true;
  try {
    const wanted = new Map();
    for (const fn of sources) { try { for (const w of fn()) if (w && w.pr && !wanted.has(w.pr)) wanted.set(w.pr, w.cwd); } catch (e) { console.error('Pipeline: ' + e.message); } }
    for (const pr of seen.keys()) if (!wanted.has(pr)) seen.delete(pr);
    for (const [pr, cwd] of wanted) await ask(pr, cwd);
  } finally { polling = false; }
}
const soon = (pr, cwd?) => { if (on()) ask(pr, cwd, true).catch(() => {}); };
const summary = (pr) => { const p = of(pr); return p ? { state: p.state, head: p.head, open: p.open !== false, at: new Date(p.at).toISOString(), error: p.error || null } : null; };

let begun = false;
function begin() {
  if (begun) return;
  begun = true;
  config.every('pipelinePollSeconds', poll, 1000);
}

export { newestRuns, onClosed, cancelledOf, cancelledOnly, failingOf, hasAggregate, stateOf, failedOf, gate, watch, of, soon, summary, on, begin, poll };
