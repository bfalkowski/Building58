// A session's --settings (relay/session-settings.ts): short settings go on the command line as JSON, and
// settings too long for one argument (Linux refuses one over 128 KB with E2BIG) go in a file that Claude
// Code reads. With a session user the file is in the shared folder, readable by the session and owned by
// the relay. forget() removes it.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as sessionSettings from '../session-settings.ts';

const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'session-settings-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const denyFor = (n) => ({ permissions: { allow: ['Bash'], deny: Array.from({ length: n }, (_, i) => 'Edit(//home/node/.office-world/worktrees/Building58/a-long-task-name-for-checkout-number-' + i + '/**)') } });

test('short settings stay on the command line as JSON, and leave no file', (t) => {
  const dir = temp(t);
  const settings = { statusLine: { type: 'command', command: 'x' }, permissions: { allow: ['Bash'] } };
  const got = sessionSettings.arg(settings, 'aaaa', dir, {});
  assert.deepStrictEqual(JSON.parse(got), settings);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('the deny rules of a repo with 1,000 checkouts go in a file, which holds the same settings, and forget removes it', (t) => {
  const dir = temp(t);
  const settings = denyFor(2000);
  assert.ok(Buffer.byteLength(JSON.stringify(settings)) > 128 * 1024, 'longer than Linux allows for one argument');
  const got = sessionSettings.arg(settings, 'bbbb', dir, {});
  assert.strictEqual(got, path.join(dir, 'settings-bbbb.json'));
  assert.ok(Buffer.byteLength(got) < 1024, 'the argument is a short path');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(got, 'utf8')), settings);
  assert.strictEqual(fs.statSync(got).mode & 0o777, 0o600, 'without a session user only the relay reads it');
  sessionSettings.forget('bbbb', dir, {});
  assert.ok(!fs.existsSync(got));
  sessionSettings.forget('bbbb', dir, {});
});

test('with a session user the file is in the shared folder, and the session can read it but not change it', (t) => {
  const state = temp(t), shared = temp(t);
  const env = { ROOM_SESSION_USER: 'session', ROOM_SHARED_DIR: shared };
  const got = sessionSettings.arg(denyFor(2000), 'cccc', state, env);
  assert.strictEqual(path.dirname(got), shared);
  assert.strictEqual(fs.statSync(got).mode & 0o777, 0o644);
  assert.deepStrictEqual(fs.readdirSync(state), [], 'nothing in the state folder, which a session cannot read');
});

test('an id cannot name a file outside the folder', (t) => {
  const dir = temp(t);
  assert.strictEqual(path.dirname(sessionSettings.fileOf('../../etc/x', dir, {})), dir);
});
