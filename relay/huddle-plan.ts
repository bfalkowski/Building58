// What a huddle row says, decided from data (relay/huddles.ts reads the session, git and gh, and calls it). Plain
// functions with no side effects, so the tests give each row and each PR with no relay and no gh.
//
//   pipelineOf(checks)   passing, failing, running or none, from a PR's check rollup; a cancelled run counts as failing.
//   decisionOf(p)        why a PR that looks done is still left to the person, or null when the Lead may merge it under the
//                        merge rung: pipeline not passing, base not main, conflicts, an unlisted or cut-short file list,
//                        or a change to CLAUDE.md or docs/constitution.md.
//   statusOf(t)          working or waiting as the hooks say, else new (never spoken to), finished, or unknown (no hook heard).
//   waitingOn(row, prs)  who owes the next move for a row: { on, mergeWhy? }. prs says which PRs a session works on, whether
//                        the Lead may merge, and whether a PR has a merge verdict on its head.
import { oneLine, noHidden } from './clean.ts';
import { lookOf } from './ci-conclusion.ts';

const clean = (v, n) => oneLine(noHidden(v), n);
const pipelineOf = (checks) => { const look = lookOf(checks); return look === 'cancelled' ? 'failing' : look; };

const RULES = ['CLAUDE.md', 'docs/constitution.md'];
function decisionOf(p) {
  if (pipelineOf(p.statusCheckRollup) !== 'passing') return 'its pipeline has not reported';
  if (p.baseRefName !== 'main') return 'its base is ' + (clean(p.baseRefName, 60) || 'unknown') + ', not main';
  if (p.mergeable !== 'MERGEABLE') return p.mergeable === 'CONFLICTING' ? 'it conflicts with main' : 'GitHub has not said it merges cleanly';
  if (!Array.isArray(p.files)) return 'gh did not list its files';
  if (Number.isInteger(p.changedFiles) && p.files.length < p.changedFiles) return 'gh listed only ' + p.files.length + ' of its ' + p.changedFiles + ' files';
  const files = p.files.map((f) => f && f.path);
  const rules = RULES.filter((r) => files.includes(r));
  if (rules.length) return 'it changes ' + rules.join(' and ') + ', which only you merge';
  return null;
}

function statusOf(t) {
  if (t.state === 'working' || t.state === 'waiting') return t.state;
  if (!t.spoke) return 'new';
  return t.hooked ? 'finished' : 'unknown';
}
function waitingOn(row, prs): any {
  const pr = row.pr && !row.pr.failed ? row.pr : null;
  if (row.status === 'gone') {
    if (pr && pr.state === 'MERGED') return { on: 'you to move its task to Done' };
    if (pr && pr.state === 'CLOSED') return { on: 'you' };
    return { on: 'you to bring it back' };
  }
  if (row.workflowPush) return { on: 'you: push the workflow file' };
  if (row.status === 'waiting') return { on: 'you: ' + (row.message || 'needs your OK') };
  if (row.taskState === 'waiting_on_you' && !(pr && ['failing', 'running'].includes(pr.pipeline))) return { on: 'you' };
  if (row.live === 'quiet') return { on: 'nobody knows' };
  if (row.live === 'stuck') return { on: 'you to look at its session' };
  if (row.status !== 'finished' && row.status !== 'unknown') return { on: row.status === 'new' ? 'its first prompt' : 'nothing' };
  if (pr && pr.state === 'MERGED') return { on: 'nothing, its PR is merged' };
  if (pr) {
    const worked = prs.worked.has(pr.url), on = (who) => ({ on: worked ? 'whoever is working on its PR' : who });
    if (pr.state === 'CLOSED') return on('you, its PR is closed');
    if (pr.pipeline === 'failing') return on('someone to fix the pipeline');
    if (pr.review === 'CHANGES_REQUESTED') return on('someone to make the changes');
    if (pr.pipeline === 'running') return { on: 'the pipeline' };
    const passed = pr.review === 'APPROVED' ? 'approved' : prs.mergeVerdict(pr) ? 'reviewed' : null;
    if (passed && prs.leadMerges && !pr.decision) return on('the Lead to merge, under the merge rung');
    if (passed) return Object.assign(on('you to merge'), { mergeWhy: worked ? null : passed + ' and ready for you to merge' + (prs.leadMerges && pr.decision ? ', since ' + pr.decision : '') });
    return { on: pr.comments ? 'you to read its review and merge, or a fix' : 'a review' };
  }
  if (row.pr && row.pr.failed) return { on: 'unknown, gh did not answer' };
  return { on: 'a prompt' };
}

export { pipelineOf, decisionOf, statusOf, waitingOn };
