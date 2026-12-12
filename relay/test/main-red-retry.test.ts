// A look at a red main whose log cannot be read is not repeated at once (relay/main-red.ts): the sweep runs each second, and each
// try may wait 60 seconds on gh.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import os from 'os';
import path from 'path';
import fs from 'fs';
process.env.RELAY_MAIN_RED_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'office-main-red-retry-')), 'main-red.json');
const test = require('node:test');
const assert = require('node:assert');
const gh = require('./fake-module.js').swappable('gh.ts');
const mainRed = require('../main-red.ts');

test('a failed read of the log is tried again after a minute, not at each look', async (t) => {
  let asked = 0;
  const was = gh.run;
  gh.run = async () => { asked += 1; throw new Error('no log yet'); };
  const log = console.error;
  console.error = () => {};
  t.after(() => { gh.run = was; console.error = log; });
  const main = { state: 'red', repo: '/r', branch: 'main', run: { url: 'https://github.com/acme/widgets/actions/runs/7', workflow: 'CI', at: '2026-11-20T11:00:00Z' } };
  assert.strictEqual(await mainRed.look('c', main), null);
  assert.strictEqual(await mainRed.look('c', main), null);
  assert.strictEqual(await mainRed.look('c', main), null);
  assert.strictEqual(asked, 1);
});
