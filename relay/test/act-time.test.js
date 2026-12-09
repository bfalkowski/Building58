'use strict';
// What a session's last hook time becomes across a relay restart (T-236, T-286).
const test = require('node:test');
const assert = require('node:assert');
const { savedActAt, takenBackActAt } = require('../act-time.ts');

test('a session with a hook saves the time of its last hook', () => {
  assert.strictEqual(savedActAt({ hooked: true, lastActAt: 1000 }), 1000);
});

test('a session that never sent a hook saves nothing, so it counts from the restart', () => {
  assert.strictEqual(savedActAt({ hooked: false, lastActAt: 1000 }), undefined);
});

test('taken back, a session uses actAt first', () => {
  assert.strictEqual(takenBackActAt({ actAt: 3000, hookAt: 2000 }, 9000), 3000);
});

test('taken back with only hookAt, as an older relay saved it, it uses hookAt', () => {
  assert.strictEqual(takenBackActAt({ hookAt: 2000 }, 9000), 2000);
});

test('taken back with neither, it uses the time now', () => {
  assert.strictEqual(takenBackActAt({}, 9000), 9000);
});
