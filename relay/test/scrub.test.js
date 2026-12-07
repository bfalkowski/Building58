'use strict';
// Keys and tokens come out of text the relay keeps or files (relay/scrub.js).
const test = require('node:test');
const assert = require('node:assert');
const { scrub, MASK } = require('../scrub.js');

const fake = (prefix, n) => prefix + 'a1B2'.repeat(n);

test('known key shapes are taken out and the words around them stay', () => {
  const text = ['key ' + fake('sk-', 8), 'gh ' + fake('ghp_', 10), 'aws ' + 'AKIA' + 'ABCDEFGHIJKLMNOP', 'slack ' + fake('xoxb-', 5), 'Authorization: Bearer abcdef0123456789'].join('\n');
  const out = scrub(text);
  assert.doesNotMatch(out, /sk-a1B2|ghp_a1B2|AKIAABCD|xoxb-a1B2|abcdef0123456789/);
  assert.match(out, /key \[removed\]/);
  assert.match(out, /Authorization: \[removed\]/);
});

test('a key or token given as a pair or in a link loses its value and keeps its name', () => {
  const value = ['0123456789', 'abcdef01234567'].join('');
  const out = scrub('http://127.0.0.1:8787/office/?' + 'key=' + value + ' and ' + 'RELAY_KEY=' + value + ' and "token": "' + value + '"');
  assert.strictEqual(out, 'http://127.0.0.1:8787/office/?' + 'key=' + MASK + ' and ' + 'RELAY_KEY=' + MASK + ' and "token": "' + MASK + '"');
});

test('a password inside a URL goes, and the host stays', () => {
  const pass = ['s3cret', 'pass'].join('');
  assert.strictEqual(scrub('git clone https://bob:' + pass + '@example.com/r.git'), 'git clone https://bob:' + MASK + '@example.com/r.git');
});

test('a value of this process whose name says key, token or secret goes wherever it appears', () => {
  const was = process.env.OFFICE_TEST_SECRET;
  process.env.OFFICE_TEST_SECRET = ['zz-plain', 'value-9'].join('-');
  try { assert.strictEqual(scrub('it said zz-plain-value-9 twice: zz-plain-value-9'), 'it said ' + MASK + ' twice: ' + MASK); } finally { if (was === undefined) delete process.env.OFFICE_TEST_SECRET; else process.env.OFFICE_TEST_SECRET = was; }
});

test('text with nothing to take out comes back as it was, and scrubbing twice changes nothing more', () => {
  const plain = 'Error: Cannot find module ./x\n    at Module._load (node:internal:1:1)';
  assert.strictEqual(scrub(plain), plain);
  const once = scrub('RELAY_' + 'KEY=' + ['hunter2', 'hunter2'].join(''));
  assert.strictEqual(scrub(once), once);
  assert.strictEqual(scrub(null), '');
});
