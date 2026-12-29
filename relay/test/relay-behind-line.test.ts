// The line "behind by N merges since T" (relay/relay-behind.ts lineOf) shows while the relay is behind main and not when it is up to date,
// and the manager's behind sign (relay/manager-rules.ts) shows only after managerBehindMinutes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { fake } = require('./fake-module.ts');
const test = require('node:test');
const assert = require('node:assert');
const { findings } = require('../manager-rules.ts');
const config = require('../config.ts');

const MIN = 60000, NOW = 1e12;

test('the line shows while the relay is behind, with the merges counted once, and is gone when it is up to date', async (t) => {
  const behind = require('../relay-behind.ts');
  t.after(() => { fake('update.ts', {}); fake('tasks.ts', {}); behind.reset(); });
  const since = Date.parse('2026-12-26T01:30:00Z');
  fake('tasks.ts', { git: async (dir, args) => (args[0] === 'cat-file' ? '' : args[0] === 'diff' ? 'relay/x.ts' : args.includes('--reverse') ? [since / 1000, since / 1000 + 60, since / 1000 + 120].join('\n') : '1700000000') });
  fake('update.ts', { leftOff: async () => null, loaded: () => 'run1', updating: () => false, fileRollbackTicket() {}, isRelayFile: () => true, DIR: '/x', ctxOf: () => null });
  assert.strictEqual(behind.lineOf(), null, 'nothing measured yet');
  await behind.check('main2', NOW);
  assert.strictEqual(behind.lineOf().says, 'behind by 3 merges since 2026-12-26 01:30 UTC');
  assert.strictEqual(behind.lineOf().merges, behind.behindOf(since + 61 * MIN).merges, 'the same count Needs you says');
  fake('update.ts', { leftOff: async () => null, loaded: () => 'main2', updating: () => false, fileRollbackTicket() {}, ctxOf: () => null });
  await behind.check('main2', NOW);
  assert.strictEqual(behind.lineOf(), null, 'up to date');
});

test('the line is not shown for merges that change nothing the relay runs', async (t) => {
  const behind = require('../relay-behind.ts');
  t.after(() => { fake('update.ts', {}); fake('tasks.ts', {}); behind.reset(); });
  fake('tasks.ts', { git: async (dir, args) => (args[0] === 'diff' ? 'README.md' : args.includes('--reverse') ? '1700000100' : args[0] === 'cat-file' ? '' : '1700000000') });
  fake('update.ts', { leftOff: async () => null, loaded: () => 'run1', updating: () => false, fileRollbackTicket() {}, isRelayFile: () => false, DIR: '/x', ctxOf: () => null });
  await behind.check('main2', NOW);
  assert.strictEqual(behind.lineOf(), null);
});

test('the behind sign shows after the limit and not before', () => {
  const limits = { buildingMs: 60 * MIN, checkFails: 3, briefMs: 10 * MIN, slotMs: 10 * MIN, handoffs: 3, waitingMs: 60 * MIN, behindMs: 30 * MIN };
  const at = (min, behind?) => findings({ now: NOW, limits, tasks: [], seats: [], runs: [], ready: [], behind: behind === undefined ? { merges: 2, since: NOW - min * MIN, says: 'behind by 2 merges since 2026-12-26 01:30 UTC' } : behind });
  const [f] = at(31);
  assert.strictEqual(f.kind, 'behind');
  assert.strictEqual(f.key, 'behind');
  assert.match(f.say, /behind by 2 merges since/);
  assert.deepStrictEqual(at(29), [], 'not yet');
  assert.deepStrictEqual(at(30), [], 'not at the limit');
  assert.deepStrictEqual(at(0, null), [], 'up to date');
});

test('the setting is 30 minutes by default', () => {
  assert.strictEqual(config.get('managerBehindMinutes'), 30);
});
