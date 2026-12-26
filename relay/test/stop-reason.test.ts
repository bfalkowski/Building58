// Why a session stopped (relay/stop-reason.ts): each kind from a sample of real output, which kinds may
// get one "continue", which need a fresh session, and how the blocked outcome and Metrics carry the kind.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as stop from '../stop-reason.ts';
import * as runs from '../autopilot-runs.ts';
import * as plan from '../metrics-plan.ts';

const SAMPLES = {
  auth: ['API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}', 'Invalid API key · Please run /login'],
  quota: ['Claude AI usage limit reached|1765900000', '5-hour limit reached ∙ resets 3pm', 'Credit balance is too low'],
  overloaded: ['API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your per-minute rate limit"}}'],
  'server-error': ['API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', 'API Error: 503 Service Unavailable'],
  network: ['API Error: Connection error. (ECONNRESET)', 'Error: getaddrinfo ENOTFOUND api.anthropic.com', 'Unable to connect to API (ETIMEDOUT)'],
  'context-overflow': ['API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 212345 tokens > 200000 maximum"}}', 'Conversation is too long. Run /compact'],
  'invalid-request': ['API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.12: `tool_use` ids were found without `tool_result` blocks immediately after"}}'],
  crash: ['Segmentation fault (core dumped)', 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', 'Killed']
};
const RETRY = ['overloaded', 'server-error', 'network'];
const FRESH = ['context-overflow', 'invalid-request'];

test('each kind is named from a sample of real output', () => {
  for (const [kind, texts] of Object.entries(SAMPLES)) for (const output of texts) assert.strictEqual(stop.classify({ output }), kind, output);
});

test('the same words in the ANSI-colored screen are named too', () => {
  assert.strictEqual(stop.classify({ output: '\u001b[31mAPI Error:\u001b[0m 529 overloaded_error' }), 'overloaded');
});

test('the transcript names the kind when the screen shows nothing', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stop-')), 's.jsonl');
  const lines = [{ type: 'user', message: { content: 'go on' } }, { type: 'assistant', isApiErrorMessage: true, message: { content: [{ type: 'text', text: 'Prompt is too long' }] } }];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  assert.strictEqual(stop.classify({ output: '', transcript: stop.transcriptText(file) }), 'context-overflow');
  assert.strictEqual(stop.transcriptText(path.join(os.tmpdir(), 'no-such-stop.jsonl')), '');
});

test('a full context is not called an invalid request, and an exact cause beats a crash word', () => {
  assert.strictEqual(stop.classify({ output: 'invalid_request_error: prompt is too long' }), 'context-overflow');
});

test('empty output, a nonzero exit and unknown text', () => {
  assert.strictEqual(stop.classify({ output: '  \n ' }), 'empty');
  assert.strictEqual(stop.classify({ output: 'working', exited: true, exitCode: 1 }), 'crash');
  assert.strictEqual(stop.classify({ output: 'all done', exited: true, exitCode: 0 }), null);
  assert.strictEqual(stop.classify({ output: 'I killed the process on port 80, fine' }), null);
});

test('only an overloaded API, a server error and a network drop are retryable, and only a poisoned transcript needs a fresh start', () => {
  for (const kind of Object.keys(stop.KINDS)) {
    assert.strictEqual(stop.retryable(kind), RETRY.includes(kind), kind);
    assert.strictEqual(stop.needsFresh(kind), FRESH.includes(kind), kind);
    assert.ok(!(stop.retryable(kind) && stop.needsFresh(kind)), kind + ' is never both: a retry types into a transcript that can go on');
  }
  assert.strictEqual(stop.retryable('nonsense'), false);
});

test('the blocked outcome holds the kind, once, and only a known kind', () => {
  const r = runs.start({ task: 'a', ticket: '1', kind: 'feature', at: '2026-11-08T10:00:00.000Z' });
  assert.strictEqual(runs.hand(r, 'stalled', '2026-11-08T11:00:00.000Z', 'network'), true);
  assert.deepStrictEqual(r.blocked, { reason: 'stalled', at: '2026-11-08T11:00:00.000Z', stop: 'network' });
  const bad = runs.start({ task: 'b', ticket: '2', kind: 'feature', at: '2026-11-08T10:00:00.000Z' });
  runs.hand(bad, 'stalled', '2026-11-08T11:00:00.000Z', 'rm -rf /');
  assert.deepStrictEqual(bad.blocked, { reason: 'stalled', at: '2026-11-08T11:00:00.000Z' });
  const manual = runs.start({ task: 'c', ticket: '3', kind: 'feature', at: '2026-11-08T10:00:00.000Z' });
  runs.hand(manual, 'ci-red', '2026-11-08T11:00:00.000Z', 'network');
  assert.strictEqual(manual.blocked, null, 'a handed run is not a blocked run');
});

test('Metrics counts each kind of stop among blocked runs', () => {
  const mk = (n, stopKind?) => { const r = runs.start({ task: 't' + n, ticket: String(n), kind: 'feature', at: '2026-11-08T10:00:00.000Z' }); runs.hand(r, 'stalled', '2026-11-08T11:00:00.000Z', stopKind); return r; };
  const d = plan.build({ now: Date.parse('2026-11-09T00:00:00.000Z'), range: '7d', runs: [mk(1, 'network'), mk(2, 'network'), mk(3, 'quota'), mk(4)] });
  assert.deepStrictEqual(d.outcomes.stops, [
    { kind: 'network', label: stop.KINDS.network.label, retry: true, count: 2 },
    { kind: 'quota', label: stop.KINDS.quota.label, retry: false, count: 1 }
  ]);
});

test('a reply that says fatal error or killed is not a crash, but the same words in an API error entry still name the kind', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stop-')), 's.jsonl');
  const reply = { type: 'assistant', message: { content: [{ type: 'text', text: 'The build hit a fatal error and I got a 529 overloaded_error in the log' }] } };
  fs.writeFileSync(file, JSON.stringify(reply) + '\n');
  assert.strictEqual(stop.classify({ output: 'ok', transcript: stop.transcriptText(file) }), null);
  fs.appendFileSync(file, JSON.stringify({ type: 'assistant', isApiErrorMessage: true, message: { content: [{ type: 'text', text: 'API Error: 529 overloaded_error' }] } }) + '\n');
  assert.strictEqual(stop.classify({ transcript: stop.transcriptText(file) }), 'overloaded');
});

test('only the last lines of the screen are read', () => {
  const old = 'FATAL ERROR: heap\n' + Array.from({ length: 10 }, (_, i) => 'line ' + i).join('\n');
  assert.strictEqual(stop.classify({ output: old }), null);
  assert.strictEqual(stop.classify({ output: old + '\nAPI Error: Connection error. (ECONNRESET)' }), 'network');
});

test('act: a retryable kind continues until the ceiling, a poisoned transcript goes fresh, the rest do nothing', () => {
  for (const kind of RETRY) {
    for (let n = 0; n < stop.RETRY_CEILING; n++) assert.strictEqual(stop.act(kind, n), 'continue', kind + n);
    assert.strictEqual(stop.act(kind, stop.RETRY_CEILING), 'none', kind + ' at the ceiling');
  }
  for (const kind of FRESH) assert.strictEqual(stop.act(kind, stop.RETRY_CEILING), 'fresh', kind);
  for (const kind of ['auth', 'quota', 'crash', 'empty']) assert.strictEqual(stop.act(kind, 0), 'none', kind);
  assert.strictEqual(stop.act(undefined, 0), 'none');
});
