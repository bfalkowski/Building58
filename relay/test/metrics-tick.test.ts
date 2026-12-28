// The metrics tick (relay/metrics.ts) and the relay's event-loop delay: a sample with no CPU reading is not
// stored, so it keeps the delay histogram for the next one; a stored sample resets it; an empty histogram reads
// null, not 0. It runs in this process on a throwaway state folder.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { setTimeout as sleep } from 'node:timers/promises';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-tick-'));
process.env.RELAY_STATE_DIR = scratch;

test('a sample with unknown CPU keeps the delay histogram, a stored one resets it, and an empty one reads null', async (t) => {
  t.after(async () => { await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000); });
  const { loopDelay, resetLoopDelay } = require('../loop-delay.ts'), metrics = require('../metrics.ts');
  const log = console.log;
  console.log = () => {};
  t.after(() => { console.log = log; });
  resetLoopDelay();
  assert.deepStrictEqual(loopDelay(), { p99: null, max: null }, 'nothing recorded is not a quiet relay');
  for (let i = 0; i < 50 && loopDelay().max === null; i++) await sleep(20);
  assert.notStrictEqual(loopDelay().max, null, 'the timer recorded something');
  const at = 1767225600000;
  metrics.tick(at);
  assert.notStrictEqual(loopDelay().max, null, 'the first tick has no CPU before it, so the histogram stays');
  let reset = false;
  for (let i = 1; i < 500 && !reset; i++) {
    metrics.tick(at + i * 6 * 60 * 1000);
    reset = loopDelay().max === null;
    if (!reset) await new Promise<any>((r) => setImmediate(r));
  }
  assert.ok(reset, 'a tick with a CPU reading stores the sample and resets the histogram');
});

test('the tick that stores a sample saves the file off the event loop, and the file is whole once the store has flushed', async (t) => {
  t.after(async () => { await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000); fs.rmSync(scratch, { recursive: true, force: true }); });
  const store = require('../store.ts'), metrics = require('../metrics.ts');
  const log = console.log;
  console.log = () => {};
  t.after(() => { console.log = log; });
  const real = { fsync: fs.fsyncSync, write: fs.writeFileSync, rename: fs.renameSync };
  const calls = [];
  fs.fsyncSync = (...a) => { calls.push('fsync'); return real.fsync(...a); };
  fs.writeFileSync = (...a) => { calls.push('write'); return real.write(...a); };
  fs.renameSync = (...a) => { calls.push('rename'); return real.rename(...a); };
  const at = 1767225600000 + 900 * 24 * 60 * 60 * 1000;
  try {
    metrics.tick(at);
    metrics.tick(at + 6 * 60 * 1000);
    metrics.tick(at + 12 * 60 * 1000);
  } finally { fs.fsyncSync = real.fsync; fs.writeFileSync = real.write; fs.renameSync = real.rename; }
  assert.deepStrictEqual(calls, [], 'no blocking write ran on the loop');
  assert.strictEqual(await store.flushWithin(store.inUse(), 5000), true);
  const saved = JSON.parse(fs.readFileSync(path.join(scratch, 'metrics.json'), 'utf8'));
  assert.ok(saved.at >= at, 'the sample is in the saved file');
});
