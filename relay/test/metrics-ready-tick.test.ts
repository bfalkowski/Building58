// The Ready sample of the metrics tick (relay/metrics.ts useReady, relay/metrics-plan.ts noteReady): the tick asks
// the function it was given for each channel, keeps one sample for a UTC day, keeps none while the count is null
// (a ticket store that has not listed yet), and takes the first real count of that day after it. It runs in this
// process on a throwaway state folder that already knows the channel t.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-ready-tick-'));
process.env.RELAY_STATE_DIR = scratch;
fs.writeFileSync(path.join(scratch, 'metrics.json'), JSON.stringify({ desks: { t: [] } }));

test('the tick keeps no Ready sample while the count is null, then one for the day, and one more the next day', async (t) => {
  t.after(async () => { await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000); fs.rmSync(scratch, { recursive: true, force: true }); });
  const log = console.log;
  console.log = () => {};
  t.after(() => { console.log = log; });
  const metrics = require('../metrics.ts');
  let count = null;
  metrics.useReady(() => count);
  const day = Date.parse('2026-06-10T00:00:00Z');
  const ready = (at) => metrics.inputOf('t', '7d', at).ready.map((x) => x.count);
  metrics.tick(day + 60000);
  assert.deepStrictEqual(ready(day + 60000), [], 'a store that has not listed gives no sample');
  count = 4;
  metrics.tick(day + 120000);
  count = 9;
  metrics.tick(day + 180000);
  assert.deepStrictEqual(ready(day + 180000), [4], 'one sample for the day, the first real count');
  metrics.tick(day + 24 * 3600000 + 60000);
  assert.deepStrictEqual(ready(day + 24 * 3600000 + 60000), [4, 9], 'the next day has its own sample, in order');
});
