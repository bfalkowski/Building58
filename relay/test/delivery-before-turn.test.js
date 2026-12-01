// delivery.save keeps the old record for the same key, text and target, and takes the new one when beforeTurn changes.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-before-turn-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json') });
test.after(() => { fs.rmSync(home, { recursive: true, force: true }); setImmediate(() => process.exit(0)); });

const fake = {
  all: () => [], leadOf: () => null, find: () => null, onWork: () => {}, onEnd: () => {},
  notSafeToType: () => 'busy', questionOnScreen: () => null, noteShown: () => false, typeIfSafe: () => {}, nudge: () => {}, redraw: () => {},
};
require.cache[require.resolve('../terminal.js')] = { id: 'terminal', filename: require.resolve('../terminal.js'), loaded: true, exports: fake };
const delivery = require('../delivery.js');
const saved = () => JSON.parse(fs.readFileSync(process.env.RELAY_DELIVERIES_FILE, 'utf8')).test;
const base = { key: 'k', terminal: 't1', sessionId: 's1', text: 'Continue.' };

test('adding beforeTurn to an existing key replaces the record', () => {
  delivery.save('test', base);
  assert.strictEqual(saved()[0].beforeTurn, undefined);
  delivery.save('test', Object.assign({ beforeTurn: true }, base));
  assert.strictEqual(saved().length, 1);
  assert.strictEqual(saved()[0].beforeTurn, true);
});

test('removing beforeTurn from an existing key replaces the record', () => {
  delivery.save('test', base);
  assert.strictEqual(saved().length, 1);
  assert.strictEqual(saved()[0].beforeTurn, undefined);
});
