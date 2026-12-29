// The rule for starting on a busy server: each limit refuses below or above it and allows on the other side, naming memory or load; 0 is off.
import test from 'node:test';
import assert from 'node:assert';
import { refusalOf, itemOf, LOAD_ITEM_MS } from '../host-load-plan.ts';

const ok = { freeMb: 4000, load5: 1, cores: 8, minFreeMb: 1024, maxLoadPerCore: 2 };

test('memory: under the limit refuses and names memory, enough allows', () => {
  const no = refusalOf({ ...ok, freeMb: 500 });
  assert.strictEqual(no.check, 'memory');
  assert.match(no.idle, /free memory/);
  assert.strictEqual(refusalOf({ ...ok, freeMb: 1024 }), null);
  assert.strictEqual(refusalOf({ ...ok, freeMb: 500, minFreeMb: 0 }), null);
});

test('load: 20 on 8 cores refuses and names load, 16 and under allows', () => {
  const no = refusalOf({ ...ok, load5: 20 });
  assert.strictEqual(no.check, 'load');
  assert.match(no.idle, /load/);
  assert.strictEqual(refusalOf({ ...ok, load5: 16 }), null);
  assert.strictEqual(refusalOf({ ...ok, load5: 20, maxLoadPerCore: 0 }), null);
});

test('a missing reading never refuses', () => {
  assert.strictEqual(refusalOf({ ...ok, freeMb: NaN, load5: NaN }), null);
});

test('the Needs you item shows only after 15 minutes', () => {
  const r = refusalOf({ ...ok, load5: 65 });
  assert.strictEqual(itemOf(r, 1000, 1000 + LOAD_ITEM_MS - 1), null);
  assert.match(itemOf(r, 1000, 1000 + LOAD_ITEM_MS).line, /15 minutes/);
  assert.strictEqual(itemOf(null, 1000, 1000 + LOAD_ITEM_MS), null);
});
