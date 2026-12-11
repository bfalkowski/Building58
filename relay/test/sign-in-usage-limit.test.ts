// A sign-in failure while the room is paused for Claude's usage limit ends that pause's reset time, so the
// clock does not wake sessions that cannot sign in.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-sign-in-limit-')));
Object.assign(process.env, { RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const pause = require('../pause.ts');

test('a usage-limit pause becomes a sign-in pause with no reset time', () => {
  assert.strictEqual(pause.pause({ until: Date.now() + 3600000, why: 'usage-limit' }, 'c').status, 200);
  assert.strictEqual(pause.fromSignIn('c', 'Di'), true);
  assert.strictEqual(pause.view().why, 'sign-in');
  assert.strictEqual(pause.view().until, null);
  assert.strictEqual(pause.fromSignIn('c', 'Ed'), false, 'one failure is told once');
});
