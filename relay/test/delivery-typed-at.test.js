// delivery.save's `on` hears ('delivered', typedAt): the time typing began, so a turn that ends before the relay hears the typing is done still counts as after the message.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-typed-at-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json') });
test.after(() => { fs.rmSync(home, { recursive: true, force: true }); setImmediate(() => process.exit(0)); });

const session = { id: 't1', sessionId: 's1', state: 'idle' };
const finish = [];
const fake = {
  all: () => [session], leadOf: () => null, find: () => session, onWork: () => {}, onEnd: () => {},
  notSafeToType: () => null, questionOnScreen: () => null, noteShown: () => false, typeIfSafe: (t, text, still, done) => { finish.push(done); }, nudge: () => {}, redraw: () => {},
};
require.cache[require.resolve('../terminal.js')] = { id: 'terminal', filename: require.resolve('../terminal.js'), loaded: true, exports: fake };
const delivery = require('../delivery.ts');

test('on hears when typing began, not when it was reported done', async () => {
  const heard = [];
  delivery.save('test', { key: 'ask', terminal: 't1', sessionId: 's1', text: 'Merge main.', expiresAt: Date.now() + 60000, on: (...args) => heard.push(args) });
  const before = Date.now();
  assert.strictEqual(delivery.sendNow('test', 'ask', () => {}), null);
  const turnEndedAt = Date.now();
  finish.pop()(null);
  assert.strictEqual(heard.length, 1);
  assert.strictEqual(heard[0][0], 'delivered');
  assert.ok(heard[0][1] >= before && heard[0][1] <= turnEndedAt, 'typedAt ' + heard[0][1] + ' is when typing began');
});
