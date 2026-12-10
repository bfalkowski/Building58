'use strict';
// 2026-11-25, ticket 225: Autopilot nudged a Dev to open a PR, the Dev answered there was nothing to open,
// and the task went to the person as stalled. The nudge now points the Dev at ticket.ts not-needed, and a
// Dev that says the work is on main with a commit is not counted as stalled.
const test = require('node:test');
const assert = require('node:assert');
const { nudgeText, noPrWhy, claimsMain } = require('../nudge.ts');
const { heldCommit } = require('../on-main.ts');
const { summarize, onMainCommit } = require('../office-hook.ts');

const now = Date.parse('2026-11-25T12:00:00Z');
const task = { id: 'task-1', ticket: 'T-225' };
const idleDev = (commit) => ({ state: 'idle', lastActAt: now - 60 * 60000, onMain: commit || null });

test('the nudge names ticket.ts not-needed with the ticket and the commit', () => {
  const text = nudgeText(task);
  assert.match(text, /ticket\.ts not-needed T-225 --commit <sha> --why/);
  assert.match(text, /already on main|on main/);
  assert.match(text, /open the PR/);
});

test('a task with no ticket gets the nudge without the command', () => {
  assert.doesNotMatch(nudgeText({ id: 'task-2' }), /not-needed/);
});

test('a Dev that says its work is on main with a commit is found', () => {
  assert.strictEqual(onMainCommit('Nothing to open: the work is already on main in commit 7db2737.'), '7db2737');
  assert.strictEqual(onMainCommit('Already on origin/main, see 7DB2737ab.'), '7db2737ab');
});

test('a Dev that gives no commit, or does not say main, is not found', () => {
  assert.strictEqual(onMainCommit('Nothing to open, it is already on main.'), null);
  assert.strictEqual(onMainCommit('I fixed it in 7db2737 and will open the PR.'), null);
  assert.strictEqual(onMainCommit('Plain numbers like 12345678 on main do not count.'), null);
  assert.strictEqual(onMainCommit('Session 7db2737a-1b2c-4d3e-8f90-123456789abc ran on main.'), null);
  assert.strictEqual(onMainCommit(undefined), null);
});

test('a hash far from main, or a main that is only a plan, is not found', () => {
  assert.strictEqual(onMainCommit('I will rebase on main, my last commit is 7db2737'), null);
  assert.strictEqual(onMainCommit('My last commit is 7db2737. I will merge main next.'), null);
  assert.strictEqual(onMainCommit('Fixed in 7db2737.\nThe tests run on main in CI.'), null);
  assert.strictEqual(onMainCommit('The domain name 7db2737 is not main-line.'), null);
});

test('a hash within a few words of main is found, in either order', () => {
  assert.strictEqual(onMainCommit('On main it is commit 7db2737.'), '7db2737');
  assert.strictEqual(onMainCommit('Commit 7db2737 is on main.'), '7db2737');
  assert.strictEqual(onMainCommit('Rebase notes: abc1234 first. Already on main as 7db2737.'), '7db2737');
  assert.strictEqual(onMainCommit('Already on main, and my last commit is 7db2737.'), '7db2737');
});

test('a negated claim is not found, and origin/main and two hashes work', () => {
  assert.strictEqual(onMainCommit('My commit 7db2737 is not already on main yet.'), null);
  assert.strictEqual(onMainCommit("It isn't already on main: 7db2737."), null);
  assert.strictEqual(onMainCommit('Already on origin/main as 7db2737.'), '7db2737');
  assert.strictEqual(onMainCommit('Tried abc1234 and def5678, then found it already on main in def5678.'), 'def5678');
});

test('the hand-over reason says it is not a stall and names the command', () => {
  const why = noPrWhy('office', {}, task, idleDev('7db2737'), now);
  assert.strictEqual(why, 'its Dev says the work is already on main in commit 7db2737, so this is not a stall: it can close the ticket with ticket.ts not-needed T-225 --commit 7db2737 --why');
});

test('the hook sends only the commit of such a claim, never the words', () => {
  const stop = (last_assistant_message) => summarize({ hook_event_name: 'Stop', session_id: 'abc', last_assistant_message });
  const out = stop('Nothing to open. The work is on main in 7db2737, secret words here.');
  assert.strictEqual(out.on_main, '7db2737');
  assert.ok(!JSON.stringify(out).includes('secret'));
  assert.strictEqual(stop('Done, PR opened.').on_main, undefined);
});

test('a task with no ticket gets the reason without a command that cannot work', () => {
  assert.strictEqual(noPrWhy('office', {}, { id: 'task-2' }, idleDev('7db2737'), now), 'its Dev says the work is already on main in commit 7db2737, so this is not a stall');
});

test('the commit is held when it is a hash, and a bad value is ignored', () => {
  assert.strictEqual(heldCommit({ on_main: '7db2737' }), '7db2737');
  assert.strictEqual(heldCommit({ on_main: 'rm -rf /' }), null);
  assert.strictEqual(heldCommit({}), null);
});

test('only a Dev with a claim and no PR skips the nudge', () => {
  assert.strictEqual(claimsMain(task, idleDev('7db2737')), true);
  assert.strictEqual(claimsMain({ id: 'task-1', pr: 'https://github.com/a/b/pull/1' }, idleDev('7db2737')), false);
  assert.strictEqual(claimsMain(task, idleDev(null)), false);
  assert.strictEqual(claimsMain(task, null), false);
});
