// A sign-in failure while the person has paused the room keeps the person's pause as it is, and the failure
// still shows on Needs you until the person resumes (relay/pause.ts fromSignIn).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-sign-in-person-')));
Object.assign(process.env, { RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const pause = require('../pause.ts');

test('the person\'s pause stays theirs and the failure is kept', () => {
  assert.strictEqual(pause.pause({}, 'c').status, 200);
  assert.strictEqual(pause.fromSignIn('c', 'Di'), true);
  assert.strictEqual(pause.view().why, 'person');
  assert.ok(pause.signInOf());
  assert.strictEqual(pause.fromSignIn('c', 'Ed'), false);
});

test('the failure is saved for a restart, and resuming clears it', () => {
  assert.strictEqual(JSON.parse(fs.readFileSync(process.env.RELAY_PAUSE_FILE, 'utf8')).signIn.who, 'Di');
  pause.resume('the person', 'c');
  assert.strictEqual(pause.signInOf(), null);
  assert.strictEqual(JSON.parse(fs.readFileSync(process.env.RELAY_PAUSE_FILE, 'utf8')).signIn, null);
});
