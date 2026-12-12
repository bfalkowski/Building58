// A Claude sign-in failure (relay/pause-plan.ts signInFailure and signInEntry, relay/pause.ts fromSignIn,
// relay/terminal.ts checkSignIn): nine sessions failing at once give one pause with no reset time and one
// Needs you line, and a session that only prints the words in a file gives none. The wording is taken from
// real transcripts and screens of this room.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-sign-in-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const plan = require('../pause-plan.ts');
const pause = require('../pause.ts');
const terminal = require('../terminal.ts');
const { listOf } = require('../needs-you-plan.ts');

const SCREEN = '\x1b[2K  ⎿  Not logged in · Please run /login\r\n\r\n❯ Once fixed, resend your message';
const LINE = (extra?) => JSON.stringify(Object.assign({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Please run /login · API Error: 401 Invalid bearer token' }] }, error: 'authentication_failed', isApiErrorMessage: true, apiErrorStatus: 401, apiErrorType: 'authentication_error' }, extra));
const plain = (text) => text.replace('\x1b[2K', '\n');

test('the sign-in message on a line of its own is a failure, and a quote of it is not', () => {
  assert.ok(plan.signInFailure(plain(SCREEN)));
  assert.ok(plan.signInFailure('\n⎿ Please run /login · API Error: 401 Invalid bearer token'));
  assert.ok(plan.signInFailure('\nInvalid API key · Please run /login'));
  assert.strictEqual(plan.signInFailure('The file says: Not logged in · Please run /login'), false);
  assert.strictEqual(plan.signInFailure('\n  12\tNot logged in · Please run /login'), false, 'a file listing with line numbers');
  assert.strictEqual(plan.signInFailure('npm test passed'), false);
});

test('a transcript entry is a failure only when Claude Code marks it an authentication error', () => {
  assert.ok(plan.signInEntry(LINE()));
  assert.strictEqual(plan.signInEntry(LINE({ isApiErrorMessage: false })), false);
  assert.strictEqual(plan.signInEntry(LINE({ error: 'rate_limit', apiErrorStatus: 429, apiErrorType: 'rate_limit_error' })), false);
  const quoted = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'Please run /login · API Error: 401 Invalid bearer token' }] } });
  assert.strictEqual(plan.signInEntry(quoted), false, 'a tool result that holds the words');
  assert.strictEqual(plan.signInEntry('not json'), false);
});

test('the last entry of a transcript tail decides, and an old one does not', () => {
  const ok = JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'done' }] } });
  assert.ok(plan.signInInTail(LINE() + '\n' + '{"type":"system"}\n', Date.now()));
  assert.strictEqual(plan.signInInTail(LINE() + '\n' + ok + '\n', Date.now()), false, 'a later good answer');
  assert.strictEqual(plan.signInInTail(LINE({ timestamp: new Date(Date.now() - 3600000).toISOString() }) + '\n', Date.now()), false, 'an hour old');
});

test('a session that only prints the words in a file pauses nothing', () => {
  const t = { state: 'idle', who: 'Ada' };
  terminal.noteUsageLimit('c', t, Buffer.from('   14\t  Not logged in · Please run /login\r\nit appears in the file\r\n'));
  terminal.noteUsageLimit('c', t, Buffer.from('I read: Not logged in · Please run /login, in a sentence.\r\n'));
  terminal.checkSignInTail('c', t, JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'Please run /login · API Error: 401 Invalid bearer token' }] } }) + '\n');
  assert.strictEqual(pause.isPaused(), false);
  assert.strictEqual(pause.signInOf(), null);
});

test('nine failing sessions give one pause with no reset time and one Needs you line', () => {
  const pauses = [];
  pause.onPause((p) => pauses.push(p));
  const working = { state: 'working', who: 'Bo' };
  terminal.noteUsageLimit('c', working, Buffer.from(SCREEN));
  assert.strictEqual(pause.isPaused(), false, 'a session in its turn waits for the turn to end');
  const file = path.join(home, 'session.jsonl');
  fs.writeFileSync(file, '{"type":"system"}\n' + LINE() + '\n');
  const failing = Array.from({ length: 9 }, (_, i) => ({ state: 'idle', who: 'Dev ' + i }));
  terminal.checkSignInTranscript('c', failing[8], { transcript_path: file });
  terminal.checkSignInTranscript('c', failing[7], { transcript_path: path.join(home, 'missing.jsonl') });
  failing.forEach((t, i) => (i % 2 ? terminal.noteUsageLimit('c', t, Buffer.from(SCREEN)) : terminal.checkSignInTail('c', t, LINE() + '\n')));
  working.state = 'idle';
  terminal.checkUsageLimit('c', working);
  assert.strictEqual(pauses.length, 1);
  const v = pause.view();
  assert.strictEqual(v.paused, true);
  assert.strictEqual(v.why, 'sign-in');
  assert.strictEqual(v.until, null);
  assert.match(v.reason, /claude setup-token/);
  const items = listOf({ signIn: pause.signInOf() }).filter((i) => i.kind === 'sign-in');
  assert.strictEqual(items.length, 1);
  assert.match(items[0].line, /claude setup-token.*\.env.*restart/);
  assert.deepStrictEqual(listOf({ signIn: null }).filter((i) => i.kind === 'sign-in'), []);
});

test('resuming clears the failure, and the same screen redrawn at once does not pause again', () => {
  pause.resume('the person', 'c');
  assert.strictEqual(pause.signInOf(), null);
  terminal.noteUsageLimit('c', { state: 'idle', who: 'Cy' }, Buffer.from(SCREEN));
  assert.strictEqual(pause.isPaused(), false);
});
