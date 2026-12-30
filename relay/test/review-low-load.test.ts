// Low-load mode holds an automatic review (relay/reviews.ts): with the mode on, a first review that is due waits and uses no try;
// when the mode ends, the relay tries to start it, so a try is counted then and not before.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, until } from './helpers.ts';

const PR = 'https://github.com/o/r/pull/9';

test('a first review waits while low-load mode is on, and is tried when it ends', { timeout: 40000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-review-low-load-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reviews = path.join(dir, 'reviews.json'), low = path.join(dir, 'low-load.json');
  const seed = { count: 0, head: null, pending: null, waits: false, first: { at: 1, desk: false, tries: 0, from: dir } };
  fs.writeFileSync(reviews, JSON.stringify({ t: { prs: { [PR]: seed } } }));
  fs.writeFileSync(low, JSON.stringify({ state: { on: true, aboveSince: null, insideSince: null, why: 'Over the normal top tenth.' }, marks: [] }));
  const R = await relay({ RELAY_REVIEWS_FILE: reviews, RELAY_LOW_LOAD_FILE: low, RELAY_REVIEW_RETRY_SECONDS: '1' }, null, { autoReview: true });
  t.after(R.stop);
  const first = () => { try { return JSON.parse(fs.readFileSync(reviews, 'utf8')).t.prs[PR].first; } catch (e) { return undefined; } };
  const held = await until(async () => (await R.call('GET', '/autopilot')).body.idle !== undefined, 'the relay to run its ticks');
  assert.ok(held);
  await assert.rejects(until(async () => first().tries > 0, 'a try while held', 35), 'a held review used a try');
  assert.strictEqual(first().tries, 0, 'held: no try used');
  assert.strictEqual((await R.call('POST', '/settings', { values: { lowLoad: false } })).status, 200);
  await until(async () => { const f = first(); return !f || f.tries > 0 || f.desk; }, 'the review to be tried once the mode ends', 200);
});
