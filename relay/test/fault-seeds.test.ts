// relay/fault-seeds.ts: the seed list, the pass and fail of one seed, and the exit code and output of the command (ticket 1948).
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { seedsFrom, check } from '../fault-seeds.ts';
import { before1909 } from './fault-room.ts';

const cli = (...args) => spawnSync('bun', [new URL('../fault-seeds.ts', import.meta.url).pathname, ...args], { encoding: 'utf8' });

test('seedsFrom reads a number, a range and a list, and refuses the rest', () => {
  assert.deepStrictEqual(seedsFrom('7'), [7]);
  assert.deepStrictEqual(seedsFrom('1-3'), [1, 2, 3]);
  assert.deepStrictEqual(seedsFrom('1,5,9-10'), [1, 5, 9, 10]);
  for (const bad of ['', 'x', '3-1', '1-99999', '1;2', '-4']) assert.throws(() => seedsFrom(bad), /not a seed list/, bad);
});

test('check passes a seed that keeps the invariant and fails one that breaks it, naming the seed', () => {
  assert.deepStrictEqual(check(3), { seed: 3, ok: true, text: '' });
  const broken = check(1, { rules: before1909, only: ['focus'], faults: [{ kind: 'main-red-unknown', at: 20 }] });
  assert.strictEqual(broken.ok, false);
  assert.match(broken.text, /^seed 1 broke the invariant\./);
});

test('the command exits 0 for kept seeds, and 2 for a bad or missing argument', () => {
  const ok = cli('--seeds', '1-20');
  assert.strictEqual(ok.status, 0);
  assert.match(ok.stdout, /All 20 seeds keep the invariant/);
  assert.match(cli('--seed', '7').stdout, /All 1 seeds/);
  assert.strictEqual(JSON.parse(cli('--seeds', '1-5', '--json').stdout).failed.length, 0);
  assert.strictEqual(cli('--seed', 'x').status, 2);
  assert.strictEqual(cli().status, 2);
});
