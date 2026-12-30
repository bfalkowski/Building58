// Low-load mode through a real relay: with the mode on (seeded in its state file), Autopilot starts no ticket and its idle line says so, nothing
// running is touched, and the setting Low-load mode off lets the same ticket start.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { relay, makeRepo, until } from './helpers.ts';

test('the mode on holds the start and says why, and the setting off lets the ticket start', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'low-load-'));
  const file = path.join(dir, 'low-load.json');
  fs.writeFileSync(file, JSON.stringify({ state: { on: true, aboveSince: null, insideSince: null, why: 'Over the normal top tenth for 5 minutes: memory pressure 20%.' }, marks: [{ at: 1, on: true, why: 'x' }] }));
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200', RELAY_LOW_LOAD_FILE: file });
  t.after(async () => { await R.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = makeRepo(R.home);
  assert.strictEqual((await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo })).status, 201);
  const count = async () => (await R.call('GET', '/tasks')).body.tasks.length;
  await R.call('POST', '/autopilot', { on: true });
  const idle = await until(async () => { const i = (await R.call('GET', '/autopilot')).body.idle || ''; return /Not starting: low-load mode is on/.test(i) && i; }, 'the idle line');
  assert.match(idle, /memory pressure 20%/);
  assert.strictEqual(await count(), 0, 'nothing started');
  const metrics = (await R.call('GET', '/metrics?range=1d')).body;
  assert.strictEqual(metrics.load.lowLoad.on, true);
  assert.strictEqual(metrics.load.lowLoad.marks.length, 1);

  assert.strictEqual((await R.call('POST', '/settings', { values: { lowLoad: false } })).status, 200);
  await until(async () => (await count()) === 1, 'Autopilot to start the ticket');
  assert.strictEqual((await R.call('GET', '/metrics?range=1d')).body.load.lowLoad.on, false);
});
