// A follow-up review held for CI is owed, so Autopilot's stall check does not hand its PR over while the card says
// it waits for that review (PR 445). A held first review stays not owed (PR 354).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

test('a follow-up review held for CI is owed; a held first review is not (PR 445)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-reviews-'));
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const rec = (extra) => Object.assign({ count: 1, head: 'abc', first: null, waits: false }, extra);
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify({ c: { prs: {
    'https://github.com/a/b/pull/1': rec({ pending: { from: '/w', at: 1 }, why: 'Waiting for CI.' }),
    'https://github.com/a/b/pull/2': rec({ pending: { from: '/w', at: 1 }, why: 'Waiting for CI.', failed: 'gh said no' }),
    'https://github.com/a/b/pull/3': rec({ pending: { from: '/w', at: 1 }, why: 'Waiting for CI.', waits: true }),
  } } }));
  const reviews = require('../reviews.ts');
  const n = (x) => 'https://github.com/a/b/pull/' + x;
  assert.deepStrictEqual([1, 2, 3].map((x) => reviews.owes('c', n(x))), [true, false, false]);
  assert.deepStrictEqual(reviews.waiting('c'), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
