// A review that cannot start does not hold every start, through a real relay (relay/review-wait-plan.ts). A first review sits in back-off and never starts.
// Inside the limit Autopilot says the review goes first and starts nothing; after it the next Ready ticket starts, one jam is logged for the PR,
// and Needs you shows one item that names it. The limit is set small by RELAY_REVIEW_START_LIMIT_MS; the rule's own clock is tested in review-wait-plan.test.ts.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const PR = 'https://github.com/o/r/pull/7';

test('a review that does not start within the limit lets the next ticket start: one jam, one item', { timeout: 40000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-review-wait-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'reviews.json');
  fs.writeFileSync(file, JSON.stringify({ t: { prs: { [PR]: { count: 0, head: null, pending: null, waits: false, first: { at: 1, desk: false, tries: 1, notBefore: 4102444800000 } } } } }));
  const R = await relay({ RELAY_REVIEWS_FILE: file, RELAY_AUTOPILOT_TICK_MS: '200', RELAY_REVIEW_START_LIMIT_MS: '4000' }, null, { autoReview: true });
  t.after(R.stop);
  const repo = makeRepo(R.home);
  const next = (await R.call('POST', '/tickets', { title: 'Next one', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: next.id });
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const idle = await until(async () => (await R.call('GET', '/autopilot')).body.idle, 'the idle line');
  assert.strictEqual(idle, 'Waiting for the review of PR #7 to start: it goes first.');
  assert.ok(!(await tasks()).some((x) => x.ticket === next.id), 'nothing starts inside the limit');
  await until(async () => (await tasks()).some((x) => x.ticket === next.id), 'the next ticket to start after the limit', 20000);
  const jams = (await R.call('GET', '/jams')).body.jams.filter((j) => j.kind === 'no-first-review' && j.pr === PR);
  assert.strictEqual(jams.length, 1);
  const items = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'review-stuck');
  assert.strictEqual(items.length, 1);
  assert.match(items[0].line, /pull\/7/);
});
