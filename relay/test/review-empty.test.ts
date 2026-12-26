// An empty or broken review is not a merge verdict: only a comment with a verdict line and words on what was
// checked counts, and a reviewer that leaves without one gets one new review, then the person (PR 425).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { countsAsReview, whyNotReview, emptyNote, reviewPostFor } from '../autopilot-plan.ts';
import { listOf } from '../needs-you-plan.ts';

const REAL = '## Review of 04fe778\n\nI read the diff and ran the tests; the route answers.\n\nVerdict: merge\n';

test('a comment of a dash, of whitespace, or with no verdict line does not count', () => {
  for (const body of ['-', ' \n\t ', '', null, undefined, '## Review of 04fe778\n\nI read the diff and ran the tests.\n', 'Verdict: merge', '## Review of 04fe778\n\nVerdict: fix\n']) {
    assert.strictEqual(countsAsReview(body), false, JSON.stringify(body));
  }
  assert.strictEqual(countsAsReview(REAL), true);
  assert.strictEqual(countsAsReview('Verdict: merge. I read the diff and ran the tests, all green.'), true, 'words on the verdict line count');
  assert.strictEqual(countsAsReview(REAL, 'merge'), true);
  assert.strictEqual(countsAsReview(REAL, 'fix'), false, 'a comment that says merge does not match a kept fix, nor the reverse');
  assert.strictEqual(countsAsReview('## Review of 04fe778\n\nOne bug in the route, see below.\n\n**Verdict: fix.**\n'), true);
});

test('a finding that quotes verdict fix does not beat the closing verdict line', () => {
  const body = '## Review of 04fe778\n\nI read the diff and ran the tests.\n\n1. The note text says "was posted with the verdict fix", which is a quote.\n\nVerdict: merge\n';
  assert.strictEqual(countsAsReview(body, 'merge'), true);
  assert.strictEqual(countsAsReview(body, 'fix'), false);
  assert.strictEqual(countsAsReview(body.replace('Verdict: merge', 'Verdict: fix'), 'fix'), true);
  assert.strictEqual(countsAsReview(REAL + '\n> Verdict: fix, quoted from the Dev reply, so it is not mine.\n', 'merge'), true, 'a quote line is not a verdict line');
  assert.strictEqual(countsAsReview('## Review of 04fe778\n\nVerdict: fix here, I read and ran all the tests.\n\nVerdict: merge\n', 'merge'), true, 'the last verdict line wins');
});

test('a long run of mark characters before the closing line is read at once', () => {
  const head = '## Review of 04fe778\n\nI read the diff and ran the tests.\n\n';
  const started = Date.now();
  for (const mark of ['-', '*', '_', '#', '- ', '*-']) {
    assert.strictEqual(whyNotReview(head + mark.repeat(200) + 'x\n\n' + mark.repeat(200) + ' Verdict: merge\n', 'merge'), null, mark);
    assert.match(whyNotReview(head + mark.repeat(200) + '\nVerdict: fix\n', 'merge'), /says fix/, mark);
  }
  assert.ok(Date.now() - started < 1000, 'no backtracking blow-up');
});

test('bold and heading verdict lines count, and an unclosed fence falls back to the last match in the body', () => {
  const head = '## Review of 04fe778\n\nI read the diff and ran the tests.\n\n';
  assert.strictEqual(whyNotReview(head + '**Verdict: merge**\n', 'merge'), null);
  assert.strictEqual(whyNotReview(head + '### Verdict: merge\n', 'merge'), null);
  assert.strictEqual(whyNotReview(head + '- **Verdict: merge**\n', 'merge'), null);
  assert.strictEqual(whyNotReview(head + '```\nsample\nVerdict: merge\n', 'merge'), null, 'with an unclosed fence no line counts, so the last match in the body decides');
  assert.strictEqual(whyNotReview(head + 'Verdict: merge\n```\nVerdict: fix\n', 'merge'), null, 'a verdict line before the open fence still counts, and the one inside it does not');
});

test('a review that does not count says which part failed', () => {
  assert.match(whyNotReview('## Review of 04fe778\n\nI read the diff and ran the tests.\n'), /no verdict line/);
  assert.match(whyNotReview(REAL, 'fix'), /says merge, not the fix that was recorded/);
  assert.match(whyNotReview('Verdict: merge'), /too few words/);
  assert.strictEqual(whyNotReview(REAL, 'merge'), null);
  assert.match(emptyNote('9', whyNotReview(REAL, 'fix'), true), /^The review of PR 9 came back empty: its verdict says merge, not the fix that was recorded, so it does not count\. A new review starts\.$/);
  assert.match(emptyNote('9', null, false), /no verdict line, a verdict that differs.*The person decides\./);
  const fenced = '## Review of 04fe778\n\nI read the diff and ran the tests.\n\nVerdict: merge\n\n```\nVerdict: fix\n```\n\n    Verdict: fix\n';
  assert.strictEqual(whyNotReview(fenced, 'merge'), null, 'a fenced or indented sample line after the real verdict is not the verdict');
});

test('the lookup for an unseen post skips a dash and a comment with no verdict', () => {
  const head = '04fe778091e19b67dc60a782f083d704434a7c31', since = Date.parse('2026-11-08T22:09:05Z');
  const c = (body, n) => ({ html_url: 'https://github.com/a/b/pull/1#issuecomment-' + n, user: { login: 'me' }, created_at: '2026-11-08T22:51:50Z', body });
  const find = (comments) => reviewPostFor(comments, { login: 'me', since, commit: head });
  assert.strictEqual(find([c('-', 1)]), null);
  assert.strictEqual(find([c('## Review of 04fe778\n\nI looked at it all and found nothing wrong.\n', 2)]), null);
  assert.strictEqual(find([c(REAL, 3), c('-', 4)]), 'https://github.com/a/b/pull/1#issuecomment-3');
  const quoting = '## Review of 04fe778\n\nI read the diff and ran the tests; a note says "posted with the verdict fix".\n\nVerdict: merge\n';
  assert.strictEqual(reviewPostFor([c(quoting, 5)], { login: 'me', since, commit: head, kind: 'merge' }), 'https://github.com/a/b/pull/1#issuecomment-5');
});

test('after an empty review a new one starts once, and a second empty one fails the PR to the person', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-empty-'));
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const pr = 'https://github.com/a/b/pull/9', queued = 'https://github.com/a/b/pull/10';
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify({ c: { prs: { [pr]: { count: 1, head: 'abc', pending: null, waits: false, from: '/work/b' }, [queued]: { count: 1, head: 'abc', pending: { from: '/work/b', tries: 2, notBefore: 5 }, waits: false } } } }));
  const reviews = require('../reviews.ts');
  assert.strictEqual(reviews.reviewEmpty('c', pr), true);
  const rec = JSON.parse(fs.readFileSync(process.env.RELAY_REVIEWS_FILE, 'utf8')).c.prs[pr];
  assert.ok(rec.pending && rec.pending.again && rec.pending.watch, 'a review is queued');
  assert.strictEqual(rec.count, 1, 'the restart does not change the count');
  assert.strictEqual(reviews.failedOf('c', pr), null);
  assert.strictEqual(reviews.reviewEmpty('c', queued), true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(process.env.RELAY_REVIEWS_FILE, 'utf8')).c.prs[queued].pending, { from: '/work/b', tries: 2, notBefore: 5 }, 'a review already queued is kept as it was');
  assert.strictEqual(reviews.reviewEmpty('c', pr, 'it has no verdict line'), false);
  assert.match(reviews.failedOf('c', pr), /came back empty: it has no verdict line/, 'the item says which part failed');
  assert.match(JSON.parse(fs.readFileSync(process.env.RELAY_REVIEWS_FILE, 'utf8')).c.prs[pr].emptyWhy, /no verdict line/, 'the reason is kept in the record, so a restart keeps it');
  assert.strictEqual(reviews.reviewEmpty('c', 'https://github.com/a/b/pull/404', 'x'), false);
  const task = { id: 't1', ticket: 'T-9', title: 'x', state: 'in_review', pr, prOpen: true, owner: null, reviewRuns: false, reviewFailed: reviews.failedOf('c', pr) };
  const items = listOf({ tasks: [task] });
  assert.ok(items.some((i) => /came back empty/.test(i.line)), JSON.stringify(items));
  fs.rmSync(dir, { recursive: true, force: true });
});
