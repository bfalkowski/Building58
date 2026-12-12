// A StopFailure hook whose transcript ends in Claude Code's authentication error pauses the room with no
// reset time and puts one sign-in line on Needs you (relay/terminal.ts checkSignInTranscript).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
const { relay, until } = require('./helpers.ts');

const CHANNEL = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'office', 'world.json'), 'utf8')).channel;
const call = async (R, method, p, body?) => {
  const r = await fetch('http://127.0.0.1:' + R.port + '/channels/' + CHANNEL + p, { method, headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};

test('a stop failure with a sign-in error in the transcript pauses the room once', async (t) => {
  const R = await relay({ RELAY_PM_SEAT: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const [seat] = await until(async () => { const l = (await call(R, 'GET', '/terminals')).body.terminals.filter((x) => x.running && x.role === 'pm'); return l.length && l; }, 'the PM');
  const file = path.join(R.home, 'session.jsonl');
  const entry = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Please run /login · API Error: 401 Invalid bearer token' }] }, error: 'authentication_failed', isApiErrorMessage: true, apiErrorStatus: 401 };
  fs.writeFileSync(file, JSON.stringify(entry) + '\n');
  const event = { hook_event_name: 'StopFailure', session_id: seat.sessionId, transcript_path: file };
  await call(R, 'POST', '/commands', { action: 'hook', wait: false, event });
  await call(R, 'POST', '/commands', { action: 'hook', wait: false, event });
  const paused = await until(async () => { const r = await call(R, 'GET', '/pause'); return r.body.paused && r.body; }, 'the pause');
  assert.strictEqual(paused.why, 'sign-in');
  assert.strictEqual(paused.until, null);
  const lines = (await call(R, 'GET', '/needs-you')).body.items.filter((i) => i.kind === 'sign-in');
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0].line, /claude setup-token/);
});
