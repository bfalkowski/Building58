// CODING_STANDARDS.md is the reviewer's, short, and named in the brief of every review (T-999).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
const { prBrief, followBrief } = require('../../office/reviews.js');

const PR = 'https://github.com/acme/widgets/pull/51';
const FILE = path.join(import.meta.dirname, '..', '..', 'CODING_STANDARDS.md');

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
