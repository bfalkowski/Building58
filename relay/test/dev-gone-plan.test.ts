// A task whose Dev is gone: the plan restarts it by itself, twice at most, or puts its ticket back in Ready (relay/dev-gone-plan.ts).
import { test } from 'node:test';
import assert from 'node:assert';
import * as p from '../dev-gone-plan.ts';

const none = { pr: false, commits: 0, dirty: false, restarts: [] };
test('no PR and no work: the ticket goes back to Ready; any work or doubt keeps the Dev', () => {
  assert.strictEqual(p.step(none).act, 'ready');
  assert.strictEqual(p.step({ ...none, commits: 1 }).act, 'revive');
  assert.strictEqual(p.step({ ...none, dirty: true }).act, 'revive');
  assert.strictEqual(p.step({ ...none, commits: null }).act, 'revive');
  assert.strictEqual(p.step({ ...none, dirty: null }).act, 'revive');
  assert.strictEqual(p.step({ ...none, fresh: 1 }).act, 'ready');
  assert.strictEqual(p.step({ ...none, fresh: 2 }).act, 'revive', 'a ticket that keeps losing its Dev is not started fresh forever');
});
test('a PR: bring the Dev back twice, then hand over', () => {
  const pr = { pr: true, commits: 3, dirty: false };
  assert.deepStrictEqual(p.step({ ...pr, restarts: [] }), { act: 'bring-back', n: 1 });
  assert.deepStrictEqual(p.step({ ...pr, restarts: [{ reason: 'a' }] }), { act: 'bring-back', n: 2 });
  assert.strictEqual(p.step({ ...pr, restarts: [{ reason: 'a' }, { reason: 'b' }] }).act, 'hand-over');
});
test('the hand-over words hold both reasons and the new one', () => {
  const why = p.handOverWhy([{ reason: 'ended at once.' }, { reason: 'went quiet' }], 'nothing moved it');
  assert.match(why, /First: ended at once\. Second: went quiet\. Now: nothing moved it\./);
});
test('the first prompt holds the PR, the findings and the reason', () => {
  const t = p.restartText({ pr: 'https://x/pull/9', review: 'https://x/pull/9#c1.', reason: 'its session ended', n: 2 });
  for (const w of ['https://x/pull/9', '#c1', 'its session ended', 'second time']) assert.ok(t.includes(w), w);
  assert.match(p.restartText({ pr: 'u', review: null, reason: 'r', n: 1 }), /No review is posted yet/);
});
