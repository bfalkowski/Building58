// A proposal the PM leaves undecided past the limit goes to Needs you, and every proposal that names a PR wakes the PM (ticket 1880).
import test from 'node:test';
import assert from 'node:assert';
import { lateOf, waitingOn } from '../proposal-wait.ts';
import { listOf } from '../needs-you-plan.ts';

const PR = 'https://github.com/o/r/pull/7';
const LIMIT = 30 * 60 * 1000;
const p = (o?) => Object.assign({ id: 'P2', title: 'Add the rest', at: 1000, fromPr: PR }, o);

test('a proposal of a PR past the limit is late and names the proposal and the PR; one inside the limit, or with no PR, is not', () => {
  const [late] = lateOf([p()], 1000 + LIMIT, LIMIT);
  assert.strictEqual(late.proposal, 'P2');
  assert.match(late.line, /P2 "Add the rest".*30 minutes.*https:\/\/github\.com\/o\/r\/pull\/7/);
  assert.deepStrictEqual(lateOf([p()], 1000 + LIMIT - 1, LIMIT), []);
  assert.strictEqual(lateOf([p({ fromPr: null })], 1000 + LIMIT, LIMIT)[0].pr, null, 'with no PR it is still late, and names no PR');
  assert.deepStrictEqual(lateOf([p()], 1000 + LIMIT, LIMIT, () => false), [], 'a PR that is merged or closed no longer waits');
});

test('each late proposal gives one Needs you item with the PR as its link, so two proposals show two items', () => {
  const late = lateOf([p(), p({ id: 'P4', fromPr: PR + '0' })], 1000 + LIMIT, LIMIT);
  const items = listOf({ seats: [], tasks: [], lateProposals: late });
  assert.deepStrictEqual(items.map((i) => i.kind), ['proposal-late', 'proposal-late']);
  assert.deepStrictEqual(items.map((i) => i.pr), [PR, PR + '0']);
  assert.deepStrictEqual(listOf({ seats: [], tasks: [], lateProposals: [] }), []);
});

test('waitingOn finds the undecided proposals that name a task PR, whatever the case of the owner and repo', () => {
  const mixed = 'https://github.com/Bob/Repo/pull/7';
  const list = [p({ id: 'P1', fromPr: mixed.toLowerCase() }), p({ id: 'P2', fromPr: mixed.toLowerCase(), decided: { outcome: 'no' } }), p({ id: 'P3', fromPr: 'https://github.com/bob/repo/pull/8' }), p({ id: 'P4', fromPr: null })];
  assert.deepStrictEqual(waitingOn(list, mixed), ['P1'], 'a decided proposal, another PR and no PR do not show');
  assert.deepStrictEqual(waitingOn(list, null), []);
});
