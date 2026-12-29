// The Lead's heartbeat waits longer while the list is unchanged (relay/lead-check.ts): 1x, 1x, 1x, then 2x, then 4x, the cap.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';

const saved = [], pending = [];
const { plant } = require('./fake-module.ts');
let minutes = 60;
plant('terminal.ts', { everyone: () => [], leadOf: () => ({ id: 'lead' }), onEnd() {} });
plant('tasks.ts', { channels: () => ['t'], list: () => [], events: new (require('events'))() });
plant('delivery.ts', { pending: () => pending, save: (c, d) => { saved.push(d); pending.splice(0, pending.length, d); }, drop: (c, k) => { const i = pending.findIndex((d) => d.key === k); if (i >= 0) pending.splice(i, 1); }, onStuck() {} });
let open = [], leadLinesCalls = 0;
let ask = '';
plant('shadow.ts', { asks: () => ask });
plant('failures.ts', { rooms: () => open, leadLines: () => { leadLinesCalls++; return open.map((r) => '#' + r.name); } });
plant('config.ts', { get: (n) => (n === 'leadCheckMinutes' ? minutes : n === 'leadUnstick'), every() {}, onChange() {} });
const stuck = require('../stuck.ts');
const lead = require('../lead-check.ts');
lead.begin();

test.beforeEach(() => { stuck.reset(); lead.reset(); saved.length = 0; pending.length = 0; minutes = 60; ask = ''; open = []; leadLinesCalls = 0; });

const ticks = (n) => { let sent = 0; for (let i = 0; i < n; i++) { pending.length = 0; const before = saved.length; lead.heartbeat(); sent += saved.length - before; } return sent; };
const gaps = (n) => { const out = []; let last = 0; for (let i = 1; i <= n; i++) { pending.length = 0; const b = saved.length; lead.heartbeat(); if (saved.length > b) { out.push(i - last); last = i; } } return out; };

test('the same list three times doubles the wait, then four times it, and stops there', () => {
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'Main is red' });
  assert.strictEqual(saved.length, 1);
  assert.deepStrictEqual(gaps(20), [1, 1, 2, 4, 4, 4, 4]);
});

test('a new item prompts at once and the wait starts again', () => {
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'first' });
  gaps(8);
  const before = saved.length;
  stuck.raise('t', { kind: 'push-refused', id: 'push 2', text: 'second' });
  assert.strictEqual(saved.length, before + 1);
  assert.deepStrictEqual(gaps(8), [1, 1, 2, 4]);
});

test('a closed item prompts at the next tick, even in the middle of a long wait', () => {
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'first' });
  stuck.raise('t', { kind: 'push-refused', id: 'push 2', text: 'second' });
  gaps(8);
  stuck.clear('t', 'push 2');
  assert.strictEqual(ticks(1), 1);
});

test('nothing open clears the wait, and the same list is not held back a second time while unchanged', () => {
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'first' });
  gaps(8);
  stuck.clear('t', 'main 1');
  assert.strictEqual(ticks(3), 0);
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'first' });
  assert.deepStrictEqual(gaps(6), [1, 1, 2]);
});

test('a day of an idle list at 60 minutes gets fewer prompts than 24', () => {
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'Main is red' });
  const total = 1 + ticks(24);
  assert.ok(total < 12, 'prompts in 24 hours: ' + total);
});

test('a failure channel opening or closing prompts at once and resets the wait', () => {
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'first' });
  gaps(8);
  open = [{ name: 'failure-browser', failure: { key: 'browser' } }];
  assert.strictEqual(ticks(1), 1, 'opening');
  assert.deepStrictEqual(gaps(4), [1, 1, 2]);
  open = [];
  assert.strictEqual(ticks(1), 1, 'closing');
});

test('the heartbeat reads the failure lines once for each prompt, so New posts text is kept for the prompt', () => {
  open = [{ name: 'failure-browser', failure: { key: 'browser' } }];
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'first' });
  leadLinesCalls = 0;
  ticks(1);
  assert.strictEqual(leadLinesCalls, 1);
  ticks(0);
  leadLinesCalls = 0;
  pending.length = 0;
  lead.heartbeat();
  lead.heartbeat();
  assert.ok(leadLinesCalls <= 1, 'a skipped tick reads none');
});

test('the shadow question is asked at every tick, never held back, and nothing is sent without it', () => {
  stuck.raise('t', { kind: 'main-red', id: 'main 1', text: 'Main is red' });
  assert.strictEqual(ticks(8), 4, 'without a question the same list backs off');
  stuck.clear('t', 'main 1');
  assert.strictEqual(ticks(3), 0, 'nothing stuck and no question: nothing sent');
  ask = 'Shadow mode is on for rung 3.';
  assert.strictEqual(ticks(8), 8, 'with a question every heartbeat sends it');
  ask = '';
  assert.strictEqual(ticks(3), 0);
});
