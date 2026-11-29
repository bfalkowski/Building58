// The start log is piped here, as it is under Docker or a log file, so it must not hold the relay key.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { relay, until } = require('./helpers.js');

test('the start log keeps the relay key out when it is not a terminal', async (t) => {
  const R = await relay({ RELAY_KEY: '' });
  t.after(async () => { await R.stop(); await R.remove(); });
  const file = path.join(R.home, '.office-world', 'relay-key');
  const key = await until(() => { try { return (fs.readFileSync(file, 'utf8').match(/^[0-9a-f]{24}$/m) || [])[0]; } catch (e) { return null; } }, 'the key file');
  assert.match(key, /^[0-9a-f]{24}$/);
  assert.ok(!R.output().includes(key), 'the log has no key');
  assert.match(R.output(), /Open .*key=<your relay key>/);
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
});
