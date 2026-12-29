// The Criteria heading may carry marks and words (ticket 2222): criteriaListOf opens the list on any line that starts with Criteria,
// a review with no such heading is still refused, and a merge verdict with no readable list gets one tell (relay/autopilot-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import { whyNotReview, criteriaListOf, criteriaUnreadable, criteriaTurn, CRITERIA_TELL } from '../autopilot-plan.ts';
import { pageScript } from '../page-script.ts';

const { readBlock } = pageScript('reviews.js');
const head = '## Review of 04fe778\n\nI read the diff and ran every changed test.\n\n';
const body = (heading) => head + heading + '\n1. met: a.test.ts line 3\n2. met: b.test.ts line 9\n\nVerdict: merge\n';
const ctx = { count: 2, earlier: [] };

test('each heading form opens the list, and a review with no heading is still refused', () => {
  for (const h of ['Criteria:', 'Criteria', 'Criteria (note):', '**Criteria:**', '## Criteria', '**Criteria (the new commits do not touch them; the last counted review stands):**', '- Criteria of the ticket:']) {
    assert.strictEqual(criteriaListOf(body(h)).size, 2, h);
    assert.strictEqual(whyNotReview(body(h), 'merge', ctx), null, h);
  }
  for (const h of ['Criteria are listed below', 'The criteria:', 'Acceptance criteria:']) {
    assert.strictEqual(criteriaListOf(body(h)), null, h);
  }
  assert.match(whyNotReview(head + '1. met: a.test.ts\n2. met: b.test.ts\n\nVerdict: merge\n', 'merge', ctx), /no Criteria list/);
});

test('the real review of PR 2199 counts as a merge', () => {
  const real = fs.readFileSync(new URL('./fixtures/review-2199.md', import.meta.url), 'utf8');
  assert.strictEqual(whyNotReview(real, 'merge', { count: 4, earlier: [] }), null);
});

test('only a merge with no readable list gets the tell', () => {
  assert.strictEqual(criteriaUnreadable(head + 'Verdict: merge\n', 'merge', ctx), true);
  assert.strictEqual(criteriaUnreadable(body('Criteria (note):'), 'merge', ctx), false);
  assert.strictEqual(criteriaUnreadable(head + 'Verdict: fix\n', 'fix', ctx), false);
  assert.strictEqual(criteriaUnreadable(head + 'Verdict: merge\n', 'merge', null), false);
  assert.match(CRITERIA_TELL, /^[^.]*Criteria:[^.]*\.$/);
});

test('the reviewer brief gives the exact heading and an example', () => {
  const brief = readBlock({ ticket: { id: '5', title: 't', body: 'Acceptance criteria:\n- a\n- b\n' } });
  assert.match(brief, /Criteria:/);
  assert.match(brief, /on its own line/);
  assert.match(brief, /Example:/);
});

test('the reviewer is told once, the new review is held once, and then it is given up', () => {
  let turn = criteriaTurn(null, 'post', true);
  assert.strictEqual(turn.act, 'tell');
  turn = criteriaTurn(turn.state, 'post', true);
  assert.strictEqual(turn.act, 'none', 'a second unreadable post is not told again');
  turn = criteriaTurn(turn.state, 'end');
  assert.strictEqual(turn.act, 'hold', 'the first end after the tell waits for the corrected comment');
  assert.strictEqual(criteriaTurn(turn.state, 'end').act, 'give', 'the second end goes on to the new review');
  assert.strictEqual(criteriaTurn(null, 'post', false).act, 'none', 'a readable review is not told');
  assert.strictEqual(criteriaTurn(null, 'end').act, 'give', 'a review that was never told is not held');
});
