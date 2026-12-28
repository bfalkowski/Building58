// The mechanic's tick comes from the clock it is given (relay/mechanic.ts begin, config.every), in process with the fake clock. A test moves time by hand and waits on the
// settled tick:mechanic line, so none waits on the real PR watch interval. The mechanic is on by default and has no task here, so a tick only ends with its settled line. While the switch is off no tick ends.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { fakeClock } from './fake-clock.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mechanic-clock-')));
Object.assign(process.env, { RELAY_STATE_DIR: dir, RELAY_TEST_SETTLED: '1' });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const lines: string[] = [], waiting: Array<() => void> = [];
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = ((chunk: any, ...rest: any[]) => { if (String(chunk).startsWith('SETTLED ')) { lines.push(String(chunk).trim()); for (const w of waiting.splice(0)) w(); return true; } return write(chunk, ...rest); }) as typeof process.stdout.write;
const config = await import('../config.ts');
const mechanic = await import('../mechanic.ts');
const clock = fakeClock();
mechanic.begin({ log: () => {} }, clock);
const ticks = () => lines.filter((l) => l === 'SETTLED tick:mechanic').length;
const settledAfter = (n: number) => new Promise<void>((resolve) => { const check = () => { if (ticks() > n) resolve(); else waiting.push(check); }; check(); });

test('the mechanic ticks when the fake clock passes the PR watch interval, and not before', async () => {
  const seconds = config.get('prWatchSeconds');
  clock.advance(5000 - 1);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(ticks(), 0, 'the first tick is not due yet');
  const before = ticks();
  clock.advance(1);
  await settledAfter(before);
  assert.strictEqual(ticks(), before + 1, 'the first tick is due at 5 s');
  clock.advance(seconds * 1000 - 1);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(ticks(), before + 1, 'the next tick is not due yet');
  clock.advance(1);
  await settledAfter(before + 1);
  assert.strictEqual(ticks(), before + 2, 'the next tick is due at the interval');
});

test('with the mechanic off, the interval passes and no tick ends', async () => {
  config.set({ values: { mechanic: false } });
  const before = ticks();
  clock.advance(config.get('prWatchSeconds') * 1000 * 3);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(ticks(), before);
});
