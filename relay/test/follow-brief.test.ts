// The follow-up reviewer's brief says not to reverse an earlier round's finding without saying why (T-297).
import { pageScript } from '../page-script.ts';
import test from 'node:test';
import assert from 'node:assert';
const { followBrief, prBrief } = pageScript('reviews.js');

const PR = 'https://github.com/acme/widgets/pull/51';

test('the follow-up brief carries the no-silent-reversal rule, and the first brief does not', () => {
  const rule = 'Do not reverse a finding from an earlier round unless you say why.';
  assert.ok(followBrief(PR).includes(rule));
  assert.ok(followBrief(PR, 'a'.repeat(40)).includes(rule));
  assert.ok(!prBrief(PR).includes(rule));
});

test('the first and the follow-up reviewer brief say to run only the browser tests of the changed files, never the whole suite (T-1226)', () => {
  for (const brief of [prBrief(PR), followBrief(PR)]) {
    assert.match(brief, /name only the files in relay\/test\/browser for the files the PR changes/);
    assert.match(brief, /never bun run test:browser: CI runs the whole browser suite\. If no file matches, run none and say so\./);
  }
});

test('the first brief has the reduced scope, and the follow-up brief names only the earlier blocking and fix-now findings and the diff since the last verdict (1063)', () => {
  const since = 'b'.repeat(40);
  const first = prBrief(PR), follow = followBrief(PR, since);
  assert.match(first, /judge the diff against the ticket as the spec, against risk/);
  assert.match(first, /CODING_STANDARDS\.md/);
  assert.match(first, /Do no style polish/);
  assert.match(first, /becomes a ticket only if it can mislead people or lose data/);
  assert.match(follow, /earlier blocking and fix-now findings are listed below, and only those/);
  assert.ok(follow.includes('git diff ' + since + '..HEAD'));
  assert.ok(!follow.includes('gh pr view ' + PR + ' --comments'), 'it does not send the reviewer to every earlier comment');
});
