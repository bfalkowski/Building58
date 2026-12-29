// A review the room posted that no comment check lists (relay/pr-comments.ts). It goes to the person as a
// handed-over item on the stuck list, for the PR of a session and for a task whose Autopilot does not
// answer, but only after 5 checks that worked and at least RELAY_UNLISTED_MIN_MS since the post, so a
// short poll time does not hand it over in seconds. The clock is the test's and each check is run by it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { writeAnswers } = require('./helpers.ts');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-unlisted-')));
const ghDir = path.join(home, 'gh');
fs.mkdirSync(ghDir);
Object.assign(process.env, {
  RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(home, 'ticket-history.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'),
  RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_SESSION_PRS_FILE: path.join(home, 'session-prs.json'), RELAY_STUCK_FILE: path.join(home, 'stuck.json'),
  GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_REVIEW_POLL_SECONDS: '60',
});
delete process.env.RELAY_UNLISTED_MIN_MS;
const pr = (n) => 'https://github.com/o/r/pull/' + n;
writeAnswers(ghDir, JSON.stringify({ api: { 'repos/o/r/issues/21/comments': [] } }));
const fake = { everyone: () => [], all: () => [], leadOf: () => null, notSafeToType: () => 'ended', onWork: () => {}, onEnd: () => {}, find: () => null, typeIfSafe: () => {} };
require('./fake-module.ts').plant('terminal.ts', fake);
const sessionPrs = require('../session-prs.ts');
const prComments = require('../pr-comments.ts');
const stuck = require('../stuck.ts');
test.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('a session PR whose posted review no check lists goes to the person, but not before its minimum age', async (t) => {
  const RealDate = Date;
  let at = RealDate.parse('2026-12-05T10:00:00.000Z');
  (global as any).Date = class extends RealDate {
    constructor(...a) { super(...((a.length ? a : [at]) as [any])); }
    static now() { return at; }
  };
  t.after(() => { global.Date = RealDate; });
  const w = sessionPrs.watch('test', { id: 't-1', sessionId: 'session-1' }, pr(21));
  prComments.reviewPosted('test', pr(21), pr(21) + '#issuecomment-900');
  for (let i = 0; i < 8; i++) { at += 1000; assert.strictEqual(await prComments.checkNow('test', w), true); }
  assert.strictEqual(w.reviews.posted.seen, false);
  assert.ok(w.reviews.posted.misses >= 5, 'enough checks that worked');
  assert.deepStrictEqual(stuck.list('test'), [], 'five checks in seconds hand nothing over');
  at += 5 * 60 * 1000;
  await prComments.checkNow('test', w);
  const items = stuck.list('test');
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].id, 'pr ' + pr(21));
  assert.strictEqual(items[0].kind, 'handed-over');
  assert.strictEqual(items[0].owner, 'person');
  assert.match(items[0].text, /was not listed by 5 comment checks that worked/);
  assert.ok(w.history.some((h) => /was not listed by 5 comment checks/.test(h.note || '')));
  assert.strictEqual(stuck.raise('test', { kind: 'handed-over', id: 'pr ' + pr(21), text: 'Autopilot says so.' }).fresh, false, 'a second hand-over of the same PR is kept once');
  writeAnswers(ghDir, JSON.stringify({ api: { 'repos/o/r/issues/21/comments': [] }, prs: { [pr(21)]: { state: 'MERGED' } } }));
  at += 1000;
  await prComments.checkNow('test', w);
  assert.deepStrictEqual(stuck.list('test'), [], 'a merged PR leaves no item on the stuck list');
});

test('a posted review with no link is seen only when the room\'s own login is known and it wrote a later review', async () => {
  const review = { id: 77, user: { login: 'office-bot' }, body: '## Review of abcdef1', state: 'COMMENTED', submitted_at: new Date(Date.now() + 60000).toISOString() };
  const api = { 'repos/o/r/issues/22/comments': [], 'repos/o/r/pulls/22/reviews': [review] };
  const w = sessionPrs.watch('test', { id: 't-2', sessionId: 'session-2' }, pr(22));
  prComments.reviewPosted('test', pr(22), '');
  writeAnswers(ghDir, JSON.stringify({ api, self: '' }));
  prComments.forgetSelf();
  assert.strictEqual(await prComments.checkNow('test', w), true);
  assert.strictEqual(w.reviews.posted.seen, false, 'with no login from gh, no review is the room\'s own');
  writeAnswers(ghDir, JSON.stringify({ api, self: 'office-bot' }));
  prComments.forgetSelf();
  assert.strictEqual(await prComments.checkNow('test', w), true);
  assert.strictEqual(w.reviews.posted.seen, true, 'with the login, the review is listed');
});
