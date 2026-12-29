// 2289: a reviewer refused by auto mode is stopped and a fresh review of the same head is queued once; a second refusal on the same head
// marks the PR's review failed with the command and the reason, which gives one Needs you item; a new head starts over.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { reviewerMoveOf } from '../refused-plan.ts';
import { listOf } from '../needs-you-plan.ts';

test('refusal one restarts the review, refusal two on the same head gives one item, a new head starts over', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-refused-reviewer-'));
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const pr = 'https://github.com/a/b/pull/9';
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify({ c: { prs: { [pr]: { count: 1, head: 'aaa', pending: null, waits: false, from: '/work/b' } } } }));
  const reviews = require('../reviews.ts');
  const disk = () => JSON.parse(fs.readFileSync(process.env.RELAY_REVIEWS_FILE, 'utf8')).c.prs[pr];
  const refuse = (at) => reviewerMoveOf({ rec: reviews.refusedOf('c', pr), reviewer: { live: 'idle', denied: { tool: 'Bash', command: 'gh pr comment 9', reason: 'writes to a PR', at }, posted: null } });
  const items = () => listOf({ tasks: [{ id: 't1', ticket: 'T-9', title: 'x', state: 'in_review', pr, prOpen: true, owner: null, reviewRuns: false, reviewFailed: reviews.failedOf('c', pr) }] });

  const one = refuse(1);
  assert.strictEqual(one.act, 'restart');
  assert.strictEqual(reviews.reviewRefused('c', pr, one), true);
  assert.ok(disk().pending && disk().pending.again && disk().pending.watch, 'a fresh review is queued');
  assert.strictEqual(disk().count, 1, 'the restart is not a new count');
  assert.strictEqual(items().length, 0, 'one refusal gives no item');

  const two = refuse(2);
  assert.strictEqual(two.act, 'hand');
  assert.strictEqual(reviews.reviewRefused('c', pr, two), false);
  assert.strictEqual(disk().pending, null, 'no third review starts');
  assert.strictEqual(items().length, 1);
  assert.match(items()[0].line, /gh pr comment 9/);
  assert.match(items()[0].line, /writes to a PR/);
  assert.strictEqual(refuse(3), null, 'a third refusal adds nothing');

  const rec = JSON.parse(fs.readFileSync(process.env.RELAY_REVIEWS_FILE, 'utf8'));
  rec.c.prs[pr].head = 'bbb'; delete rec.c.prs[pr].failed;
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify(rec));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.strictEqual(reviewerMoveOf({ rec: { head: 'bbb', refused: two.refused }, reviewer: { live: 'idle', denied: { tool: 'Bash', command: 'x', reason: '', at: 4 }, posted: null } }).act, 'restart', 'a new head starts over');
});
