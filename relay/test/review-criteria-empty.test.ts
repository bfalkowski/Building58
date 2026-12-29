// A review refused for a missing criterion takes the path of an empty review (ticket 2162): one new review, and the note names the criterion.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { whyNotReview, emptyNote } from '../autopilot-plan.ts';

const head = '## Review of 04fe778\n\nI read the diff and ran every changed test.\n\n';

test('a refused review starts one new review, and the note names the criterion', () => {
  const fault = whyNotReview(head + 'Criteria:\n1. met: a test\n2. not proven: needs a real room\n\nVerdict: merge\n', 'merge', { count: 3, earlier: [] });
  assert.match(emptyNote('9', fault, true), /^The review of PR 9 came back empty: its Criteria list leaves out criterion 3 of the ticket, so it does not count\. A new review starts\.$/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-criteria-'));
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const pr = 'https://github.com/a/b/pull/9';
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify({ c: { prs: { [pr]: { count: 1, head: 'abc', pending: null, waits: false, from: '/work/b' } } } }));
  const reviews = require('../reviews.ts');
  assert.strictEqual(reviews.reviewEmpty('c', pr, fault), true);
  assert.ok(JSON.parse(fs.readFileSync(process.env.RELAY_REVIEWS_FILE, 'utf8')).c.prs[pr].pending, 'one new review is queued');
  assert.strictEqual(reviews.reviewEmpty('c', pr, fault), false, 'a second refusal goes to the person');
  fs.rmSync(dir, { recursive: true, force: true });
});

