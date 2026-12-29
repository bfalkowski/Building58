// The server check through a real relay: Autopilot with a ticket ready starts nothing while free memory is low or the load is high, and its idle
// line names memory or load; with enough memory and a low load the same ticket starts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { relay, makeRepo, until } from './helpers.ts';

function proc(availKb, load5) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-'));
  fs.writeFileSync(dir + '/meminfo', 'MemTotal: 16000000 kB\nMemAvailable: ' + availKb + ' kB\n');
  fs.writeFileSync(dir + '/loadavg', '1.00 ' + load5 + ' 1.00 1/100 1\n');
  return dir;
}
async function office(t, dir) {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200', RELAY_HOST_PROC_DIR: dir, RELAY_HOST_CORES: '8', RELAY_MIN_FREE_MEMORY_MB: '1024', RELAY_MAX_LOAD_PER_CORE: '2' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  assert.strictEqual((await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo })).status, 201);
  await R.call('POST', '/autopilot', { on: true });
  return { R, count: async () => (await R.call('GET', '/tasks')).body.tasks.length };
}
const idleOf = async (R, re) => until(async () => { const i = (await R.call('GET', '/autopilot')).body.idle || ''; return re.test(i) && i; }, 'the idle line');

test('free memory under the limit: no start and the idle line names memory', async (t) => {
  const { R, count } = await office(t, proc(200 * 1024, '1.00'));
  assert.match(await idleOf(R, /free memory/), /200 MB/);
  assert.strictEqual(await count(), 0);
});

test('enough free memory: the ticket starts', async (t) => {
  const { count } = await office(t, proc(8 * 1024 * 1024, '1.00'));
  await until(async () => (await count()) === 1, 'Autopilot to start the ticket');
});

test('a load of 20 on 8 cores: no start and the idle line names load', async (t) => {
  const { R, count } = await office(t, proc(8 * 1024 * 1024, '20.00'));
  assert.match(await idleOf(R, /load/), /20\.0 on 8 cores/);
  assert.strictEqual(await count(), 0);
});

test('a load of 10 on 8 cores: the ticket starts', async (t) => {
  const { count } = await office(t, proc(8 * 1024 * 1024, '10.00'));
  await until(async () => (await count()) === 1, 'Autopilot to start the ticket');
});

test('the Needs you item shows after 15 minutes of refusal and goes when the server recovers, with no start look between', async () => {
  const { gate, needsOf } = await import('../host-load.ts');
  const before = process.env.RELAY_HOST_PROC_DIR, cores = process.env.RELAY_HOST_CORES;
  process.env.RELAY_HOST_CORES = '8';
  const busy = proc(8 * 1024 * 1024, '20.00'), calm = proc(8 * 1024 * 1024, '1.00');
  try {
    for (let round = 0; round < 2; round++) {
      const t0 = round * 10 * 3600 * 1000 + 1000;
      process.env.RELAY_HOST_PROC_DIR = busy;
      assert.strictEqual(gate(t0).ok, false);
      assert.deepStrictEqual(needsOf(t0 + 14 * 60 * 1000), []);
      const shown = needsOf(t0 + 15 * 60 * 1000);
      assert.strictEqual(shown.length, 1);
      assert.match(shown[0].line, /load/);
      process.env.RELAY_HOST_PROC_DIR = calm;
      assert.deepStrictEqual(needsOf(t0 + 16 * 60 * 1000), []);
      process.env.RELAY_HOST_PROC_DIR = busy;
      assert.deepStrictEqual(needsOf(t0 + 17 * 60 * 1000), [], 'a new refusal starts a new 15 minutes');
      process.env.RELAY_HOST_PROC_DIR = calm;
      assert.deepStrictEqual(needsOf(t0 + 18 * 60 * 1000), []);
    }
  } finally {
    if (before === undefined) delete process.env.RELAY_HOST_PROC_DIR; else process.env.RELAY_HOST_PROC_DIR = before;
    if (cores === undefined) delete process.env.RELAY_HOST_CORES; else process.env.RELAY_HOST_CORES = cores;
  }
});
