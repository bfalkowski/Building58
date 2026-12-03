'use strict';
// CODING_STANDARDS.md is the reviewer's, short, and named in the brief of every review (T-999).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { prBrief, followBrief } = require('../../office/reviews.js');

const PR = 'https://github.com/acme/widgets/pull/51';
const FILE = path.join(__dirname, '..', '..', 'CODING_STANDARDS.md');

test('the file exists and is under 150 lines', () => {
  const lines = fs.readFileSync(FILE, 'utf8').split('\n').length;
  assert.ok(lines < 150, lines + ' lines');
});

test('every review brief tells the reviewer to read it and cite the rule by name', () => {
  for (const brief of [prBrief(PR), followBrief(PR), followBrief(PR, 'a'.repeat(40))]) {
    assert.ok(brief.includes('CODING_STANDARDS.md'));
    assert.ok(brief.includes('cite the rule by its name'));
    assert.ok(brief.includes('If there is a CODING_STANDARDS.md at the root'));
  }
});

test('the manual says the reviewer enforces it', () => {
  const roles = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'manual', 'roles.html'), 'utf8');
  assert.ok(/CODING_STANDARDS\.md/.test(roles));
});
