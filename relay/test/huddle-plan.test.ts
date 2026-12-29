// What a huddle row says (relay/huddle-plan.ts), decided from data: no relay, no gh, no clock.
import test from 'node:test';
import assert from 'node:assert';
import { pipelineOf, decisionOf, statusOf, waitingOn } from '../huddle-plan.ts';

const approved = { statusCheckRollup: [{ conclusion: 'SUCCESS' }], baseRefName: 'main', mergeable: 'MERGEABLE', files: [{ path: 'relay/huddles.ts' }], changedFiles: 1 };

test('a green PR on main that merges cleanly with no rule file has no reason to wait on the person', () => {
  assert.strictEqual(decisionOf(approved), null);
});
for (const [what, over, why] of [
  ['a base other than main', { baseRefName: 'release' }, /^its base is release, not main$/],
  ['a missing base', { baseRefName: undefined }, /^its base is unknown, not main$/],
  ['a conflict', { mergeable: 'CONFLICTING' }, /^it conflicts with main$/],
  ['a merge GitHub has not checked', { mergeable: 'UNKNOWN' }, /^GitHub has not said it merges cleanly$/],
  ['a change to the constitution', { files: [{ path: 'docs/constitution.md' }] }, /^it changes docs\/constitution\.md, which only you merge$/],
  ['a change to CLAUDE.md among others', { files: [{ path: 'CLAUDE.md' }, { path: 'relay/x.js' }] }, /^it changes CLAUDE\.md, which only you merge$/],
  ['both rule files', { files: [{ path: 'CLAUDE.md' }, { path: 'docs/constitution.md' }] }, /CLAUDE\.md and docs\/constitution\.md/],
  ['no file list from gh', { files: undefined }, /^gh did not list its files$/],
  ['no checks reported yet', { statusCheckRollup: [] }, /^its pipeline has not reported$/],
  ['a failing check', { statusCheckRollup: [{ conclusion: 'FAILURE' }] }, /^its pipeline has not reported$/],
  ['a file list gh cut short', { changedFiles: 140, files: Array.from({ length: 100 }, (_, i) => ({ path: 'f' + i })) }, /^gh listed only 100 of its 140 files$/],
] as any[]) test('with ' + what + ', the PR is left to the person, and the reason says why', () => {
  assert.match(decisionOf({ ...approved, ...over }), why);
});
test('a complete file list is not cut short, and a rule file past the cut is the reason gh gives', () => {
  assert.strictEqual(decisionOf({ ...approved, changedFiles: 100, files: Array.from({ length: 100 }, (_, i) => ({ path: 'f' + i })) }), null);
});

test('the pipeline reads passing, failing or running, and a cancelled run is failing', () => {
  assert.strictEqual(pipelineOf([{ conclusion: 'SUCCESS' }]), 'passing');
  assert.strictEqual(pipelineOf([{ conclusion: 'FAILURE' }]), 'failing');
  assert.strictEqual(pipelineOf([{ conclusion: 'CANCELLED' }]), 'failing');
  assert.notStrictEqual(pipelineOf([]), 'passing');
});

test('a session is working or waiting as the hooks say, else new, finished or unknown', () => {
  assert.strictEqual(statusOf({ state: 'working' }), 'working');
  assert.strictEqual(statusOf({ state: 'waiting', spoke: true }), 'waiting');
  assert.strictEqual(statusOf({ state: 'idle', spoke: false }), 'new');
  assert.strictEqual(statusOf({ state: 'idle', spoke: true, hooked: true }), 'finished');
  assert.strictEqual(statusOf({ state: 'idle', spoke: true, hooked: false }), 'unknown');
});

const prs = (over?) => ({ worked: new Set(), leadMerges: false, mergeVerdict: () => false, ...over });
const pr = (over?) => ({ url: 'u', state: 'OPEN', pipeline: 'passing', review: 'none', comments: 0, decision: null, ...over });
const row = (over?) => ({ status: 'finished', live: 'live', pr: null, taskState: null, workflowPush: false, message: null, ...over });
const on = (r, p?) => waitingOn(r, p || prs()).on;

test('a gone session waits on the person, and says what to do with its PR', () => {
  assert.strictEqual(on(row({ status: 'gone', pr: pr({ state: 'MERGED' }) })), 'you to move its task to Done');
  assert.strictEqual(on(row({ status: 'gone', pr: pr({ state: 'CLOSED' }) })), 'you');
  assert.strictEqual(on(row({ status: 'gone', pr: pr() })), 'you to bring it back');
  assert.strictEqual(on(row({ status: 'gone', pr: { failed: 'x' } })), 'you to bring it back');
});
test('a quiet session waits on nobody known, a stuck one on the person, and a live one on neither', () => {
  assert.strictEqual(on(row({ status: 'working', live: 'quiet' })), 'nobody knows');
  assert.strictEqual(on(row({ status: 'working', live: 'stuck' })), 'you to look at its session');
  assert.strictEqual(on(row({ status: 'working', live: 'live' })), 'nothing');
  assert.strictEqual(on(row({ status: 'new', live: 'live' })), 'its first prompt');
});
test('a question, a workflow push and a task in Waiting on you wait on the person, unless its PR is failing or running', () => {
  assert.strictEqual(on(row({ status: 'waiting', message: 'Allow Bash?' })), 'you: Allow Bash?');
  assert.strictEqual(on(row({ status: 'waiting' })), 'you: needs your OK');
  assert.strictEqual(on(row({ workflowPush: true })), 'you: push the workflow file');
  assert.strictEqual(on(row({ taskState: 'waiting_on_you' })), 'you');
  assert.strictEqual(on(row({ taskState: 'waiting_on_you', pr: pr({ pipeline: 'failing' }) })), 'someone to fix the pipeline');
  assert.strictEqual(on(row({ taskState: 'waiting_on_you', pr: pr({ pipeline: 'running' }) })), 'the pipeline');
});
test('a finished session waits on what its PR needs', () => {
  assert.strictEqual(on(row({ pr: pr({ state: 'MERGED' }) })), 'nothing, its PR is merged');
  assert.strictEqual(on(row({ pr: pr({ state: 'CLOSED' }) })), 'you, its PR is closed');
  assert.strictEqual(on(row({ pr: pr({ review: 'CHANGES_REQUESTED' }) })), 'someone to make the changes');
  assert.strictEqual(on(row({ pr: pr() })), 'a review');
  assert.strictEqual(on(row({ pr: pr({ comments: 2 }) })), 'you to read its review and merge, or a fix');
  assert.strictEqual(on(row({ pr: { failed: 'x' } })), 'unknown, gh did not answer');
  assert.strictEqual(on(row()), 'a prompt');
});
test('a PR someone already works on is not waited on by name', () => {
  assert.strictEqual(on(row({ pr: pr({ pipeline: 'failing' }) }), prs({ worked: new Set(['u']) })), 'whoever is working on its PR');
});
test('an approved PR waits on the Lead only when the Lead may merge and nothing keeps it from the Lead', () => {
  const approvedPr = pr({ review: 'APPROVED' });
  const alone = waitingOn(row({ pr: approvedPr }), prs());
  assert.strictEqual(alone.on, 'you to merge');
  assert.strictEqual(alone.mergeWhy, 'approved and ready for you to merge');
  const lead = waitingOn(row({ pr: approvedPr }), prs({ leadMerges: true }));
  assert.strictEqual(lead.on, 'the Lead to merge, under the merge rung');
  assert.strictEqual(lead.mergeWhy, undefined);
  const held = waitingOn(row({ pr: pr({ review: 'APPROVED', decision: 'it changes CLAUDE.md, which only you merge' }) }), prs({ leadMerges: true }));
  assert.strictEqual(held.on, 'you to merge');
  assert.match(held.mergeWhy, /approved and ready for you to merge, since it changes CLAUDE\.md/);
});
test('a merge verdict on the head counts as the review, and one that is not on it does not', () => {
  const reviewed = waitingOn(row({ pr: pr({ comments: 1 }) }), prs({ leadMerges: true, mergeVerdict: () => true }));
  assert.strictEqual(reviewed.on, 'the Lead to merge, under the merge rung');
  const stale = waitingOn(row({ pr: pr({ comments: 1 }) }), prs({ leadMerges: true, mergeVerdict: () => false }));
  assert.strictEqual(stale.on, 'you to read its review and merge, or a fix');
  const reviewedHeld = waitingOn(row({ pr: pr({ comments: 1, decision: 'it changes CLAUDE.md, which only you merge' }) }), prs({ leadMerges: true, mergeVerdict: () => true }));
  assert.match(reviewedHeld.mergeWhy, /^reviewed and ready for you to merge, since it changes CLAUDE\.md/);
});
test('an approved PR someone already works on is waited on by that work, with no reason to give the person', () => {
  const r = waitingOn(row({ pr: pr({ review: 'APPROVED' }) }), prs({ worked: new Set(['u']) }));
  assert.strictEqual(r.on, 'whoever is working on its PR');
  assert.strictEqual(r.mergeWhy, null);
});
