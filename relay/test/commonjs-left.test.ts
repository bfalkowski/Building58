// The move off CommonJS (docs/constitution.md article 14, ticket 1402). The relay's own files that are
// still CommonJS (relay/*.js, not its tests) may only go down. A pull request that converts some to .ts
// lowers LEFT to the new count, so the move never goes backwards. LEFT is 0: every relay file is .ts, and
// this test keeps a new relay .js file out. It goes when package.json gets "type": "module".
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const LEFT = 0;
const left = () => fs.readdirSync(path.join(__dirname, '..')).filter((f) => f.endsWith('.js')).length;

test('the relay has no more CommonJS files than LEFT, and LEFT comes down when it has fewer', () => {
  const now = left();
  assert.ok(now <= LEFT, now + ' relay files are CommonJS, more than LEFT (' + LEFT + '): write a new relay file as .ts, with import and export');
  assert.strictEqual(now, LEFT, 'Only ' + now + ' relay files are CommonJS now. Lower LEFT in relay/test/commonjs-left.test.js to ' + now + '.');
});
