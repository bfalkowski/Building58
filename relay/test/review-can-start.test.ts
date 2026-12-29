// reviews.canStartNow (ticket 2229): a follow-up review whose Dev is in a turn cannot start now, so it holds no start in Autopilot; with the Dev idle it can and does.
// It uses the real followUpReady, with the terminal list handed in by the test.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

test('a pending follow-up whose Dev is in a turn cannot start now; one whose Dev is idle can', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-can-start-'));
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const n = (x) => 'https://github.com/a/b/pull/' + x;
  const rec = (dev) => ({ count: 1, head: 'h', first: null, waits: false, pending: { from: '/x', dev, at: 1, tries: 0, watch: true } });
  fs.writeFileSync(process.env.RELAY_REVIEWS_FILE, JSON.stringify({ c: { prs: { [n(1)]: rec('busy'), [n(2)]: rec('calm'), [n(3)]: { count: 0, head: null, pending: null, waits: false, first: { at: 1 } } } } }));
  const { fake } = require('./fake-module.ts');
  fake('terminal.ts', { all: () => [{ id: 'busy', sessionId: 's1', state: 'working', role: 'dev' }, { id: 'calm', sessionId: 's2', state: 'idle', role: 'dev' }] });
  try {
    const reviews = require('../reviews.ts');
    assert.strictEqual(reviews.canStartNow('c', n(1)), false, 'the Dev is in a turn');
    assert.strictEqual(reviews.canStartNow('c', n(2)), true, 'the Dev is idle');
    assert.strictEqual(reviews.canStartNow('c', n(3)), true, 'a first review');
  } finally { fake('terminal.ts', {}); fs.rmSync(dir, { recursive: true, force: true }); }
});
