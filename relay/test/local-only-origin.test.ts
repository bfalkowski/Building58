// localOnly and the Origin header: the relay serves plain http, so only an http Origin on its own port passes.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { localOnly } = require('../terminal.ts');

const PORT = 41999;
const ask = (origin) => localOnly({ headers: Object.assign({ host: 'localhost:' + PORT }, origin === undefined ? {} : { origin }), socket: { remoteAddress: '127.0.0.1' } }, PORT);
const WRONG = 'The terminal only answers the room page served by this relay.';

test('the relay own http Origin passes', () => {
  assert.strictEqual(ask('http://localhost:' + PORT), null);
  assert.strictEqual(ask('http://127.0.0.1:' + PORT), null);
});

test('no Origin and Origin null pass by design', () => {
  assert.strictEqual(ask(undefined), null);
  assert.strictEqual(ask('null'), null);
});

test('an Origin that is not a URL is refused as Bad Origin', () => {
  assert.strictEqual(ask('not a url'), 'Bad Origin.');
});

test('an https Origin on the relay port is refused', () => {
  assert.strictEqual(ask('https://localhost:' + PORT), WRONG);
  assert.strictEqual(ask('ftp://localhost:' + PORT), WRONG);
});

test('another port or host is refused', () => {
  assert.strictEqual(ask('http://localhost:1'), WRONG);
  assert.strictEqual(ask('http://example.com:' + PORT), WRONG);
});
