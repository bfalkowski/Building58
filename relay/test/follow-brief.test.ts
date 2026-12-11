// The follow-up reviewer's brief says not to reverse an earlier round's finding without saying why (T-297).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { followBrief, prBrief } = require('../../office/reviews.js');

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
