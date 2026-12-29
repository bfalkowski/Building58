// Failure modes counted from a Dev's transcript (relay/trace-modes.ts, read through relay/seat-steps.ts), kept per
// Dev session (relay/metrics-plan.ts noteTrace and tracesOf), and read back from the transcripts of past sessions
// through the ticket history (relay/metrics.ts backfillTraces), on a real relay.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as seatSteps from '../seat-steps.ts';
import * as plan from '../metrics-plan.ts';
import * as traceModes from '../trace-modes.ts';
import { relay, until } from './helpers.ts';
import { writeTranscript } from './transcript.fixture.ts';

const ID = '3d8cf4d9-6a61-47bc-b672-74f78023adfd';
const user = (content) => ({ type: 'user', message: { role: 'user', content } });
const say = (content) => ({ type: 'assistant', message: { id: 'm' + Math.random(), role: 'assistant', model: 'claude-sonnet-5-5', content } });
const bash = (id, command) => say([{ type: 'tool_use', id, name: 'Bash', input: { command } }]);
const tool = (id, name) => say([{ type: 'tool_use', id, name, input: {} }]);
const back = (id, content, isError?) => user([{ type: 'tool_result', tool_use_id: id, content, is_error: !!isError }]);
const failed = (id, message) => back(id, '<tool_use_error>' + message + '</tool_use_error>', true);
const REVIEW = (n) => 'A review of your PR https://github.com/o/r/pull/' + n + ' started. Janice is reviewing commit abc. You need not do anything now. Its findings come as a comment on the PR.';

const CLEAN = [
  user('BRIEF: build the thing'),
  bash('a', 'npm ci 2>&1 | tail -3'),
  back('a', 'added 12 packages'),
  say([{ type: 'text', text: 'done' }])
];
const MESSY = [
  user('BRIEF: build the thing, and the words npm install and You need not do anything now in a brief count for nothing'),
  bash('a', 'npm ci >/dev/null 2>&1; npm run lint'),
  back('a', "Error: Cannot find module '@eslint/js'"),
  bash('b', 'cd x && npm install'),
  back('b', 'ok'),
  bash('c', 'sleep 60; gh pr checks --watch'),
  failed('c', 'Blocked: sleep 60 followed by: gh pr checks --watch. To wait for a condition, use Monitor.'),
  tool('d', 'Monitor'),
  failed('d', 'InputValidationError: Monitor failed due to the following issue:\nThe required parameter `description` is missing\n\nThis tool\'s schema was not sent to the API'),
  tool('e', 'bash'),
  failed('e', 'Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.'),
  bash('f', 'node relay/ticket.ts create "Follow up" --body -'),
  back('f', 'A Dev gives a priority: --priority high, normal, low.', true),
  bash('g', 'node relay/ticket.ts create "A very long title" --priority low'),
  back('g', 'Keep the title to 80 characters.', true),
  user(REVIEW(1)),
  say([{ type: 'text', text: 'Thanks, I will wait.' }]),
  user(REVIEW(2)),
  bash('h', 'git status'),
  back('h', 'clean'),
  user(REVIEW(3) + '\n' + REVIEW(4)),
  say([{ type: 'text', text: 'ok' }]),
  user('There is news on your pull request: one thing. The pipeline failed on https://github.com/o/r/pull/9'),
  say([{ type: 'text', text: 'ok' }])
];

function counts(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, ID + '.jsonl');
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\nnot json\n');
  return seatSteps.read(file, { steps: false, trace: true }).trace;
}
const ZERO = Object.fromEntries(Object.keys(traceModes.KEYS).map((k) => [k, 0]));

test('a clean Dev transcript counts one npm ci and nothing else', (t) => {
  assert.deepStrictEqual(counts(t, CLEAN), { ...ZERO, npmInstalls: 1 });
});

test('a messy Dev transcript counts each failure mode once for each time it happened', (t) => {
  assert.deepStrictEqual(counts(t, MESSY), {
    npmInstalls: 2, packageNotFound: 1, noActionPrompts: 2, joinedPrompts: 2,
    blockedSleep: 1, monitorNoSchema: 1, wrongToolName: 1, ticketNoPriority: 1, ticketLongTitle: 1, spinning: 0
  });
});

test('the brief never counts, and a no-action prompt a reply acted on does not either', (t) => {
  const got = counts(t, [user(REVIEW(1)), user(REVIEW(2)), tool('a', 'Read'), back('a', 'x')]);
  assert.strictEqual(got.noActionPrompts, 0, 'the first prompt is the brief, and the second one was followed by a tool call');
  assert.strictEqual(got.joinedPrompts, 0);
});

const call = (name, input, i) => say([{ type: 'tool_use', id: 'c' + i, name, input }]);
const run = (calls) => calls.flatMap(([name, input], i) => [call(name, input, i), back('c' + i, 'ok')]);
const A = ['Read', { file_path: '/a' }], B = ['Bash', { command: 'ls' }], C = ['Grep', { pattern: 'x' }], D = ['Read', { file_path: '/d' }];
const repeat = (pattern, n) => Array.from({ length: n }, (_, i) => pattern[i % pattern.length]);

test('a pattern of 1, 2 or 3 calls repeated over the last 10 counts as spinning, and varied calls do not', (t) => {
  assert.strictEqual(counts(t, run(repeat([A], 10))).spinning, 1);
  assert.strictEqual(counts(t, run(repeat([A, B], 10))).spinning, 1);
  assert.strictEqual(counts(t, run(repeat([A, B, C], 10))).spinning, 1);
  assert.strictEqual(counts(t, run(repeat([A, B, C, D], 10))).spinning, 0, 'a pattern of 4 is not one');
  assert.strictEqual(counts(t, run(repeat([A, B], 9))).spinning, 0, 'nine calls are too few');
  assert.strictEqual(counts(t, run([...repeat([A, B], 9), C])).spinning, 0, 'the last call breaks the pattern');
  assert.strictEqual(counts(t, run([A, A, A, A, A, A, A, A, A, ['Read', { file_path: '/other' }]])).spinning, 0);
});

test('the same tool with another input is another call, and a long spin counts once', (t) => {
  assert.strictEqual(counts(t, run(Array.from({ length: 12 }, (_, i) => ['Read', { file_path: '/f' + i }]))).spinning, 0);
  assert.strictEqual(counts(t, run(repeat([A], 25))).spinning, 1);
  assert.strictEqual(counts(t, run([...repeat([A], 12), C, ...repeat([B], 12)])).spinning, 2, 'two stretches with a break between');
  assert.deepStrictEqual([traceModes.spins([]), traceModes.signature('Read', { a: 1 }) === traceModes.signature('Read', { a: 1 })], [false, true]);
});

test('a spin read from a transcript reaches the Metrics totals, and a session that did not spin stays out of them', (t) => {
  const store = plan.blank(), NOW = Date.parse('2026-12-04T12:00:00.000Z');
  plan.noteTrace(store, 's1', 'T-1', 'a1b2c3', NOW, counts(t, run(repeat([A, B], 10))));
  plan.noteTrace(store, 's2', 'T-2', 'a1b2c4', NOW, counts(t, run(repeat([A, B, C, D], 10))));
  const x = plan.build({ now: NOW, range: '1d', traces: store.traces }).traces;
  assert.deepStrictEqual(x.totals.spinning, { label: traceModes.KEYS.spinning, sessions: 1, count: 1, share: 50 });
});

test('a transcript is read once: without trace there is no count', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, ID + '.jsonl');
  fs.writeFileSync(file, CLEAN.map((l) => JSON.stringify(l)).join('\n') + '\n');
  assert.strictEqual(seatSteps.read(file, { steps: false }).trace, undefined);
});

test('each session keeps its counts, a later read replaces them, and the page gets the share of sessions per day', () => {
  const store = plan.blank(), NOW = Date.parse('2026-12-04T12:00:00.000Z'), DAY = 86400000;
  const note = (id, daysAgo, c) => plan.noteTrace(store, id, 'T-1', 'a1b2c3', NOW - daysAgo * DAY, { ...ZERO, ...c });
  assert.strictEqual(note('s1', 2, { blockedSleep: 3, npmInstalls: 1 }), true);
  assert.strictEqual(note('s1', 2, { blockedSleep: 3, npmInstalls: 1 }), false);
  note('s2', 2, {});
  note('s3', 1, { blockedSleep: 1 });
  assert.strictEqual(note('s3', 1, { blockedSleep: 2 }), true);
  assert.strictEqual(store.traces.length, 3);
  const x = plan.build({ now: NOW, range: '7d', traces: store.traces }).traces;
  assert.strictEqual(x.sessions, 3);
  const days = Object.fromEntries(x.days.map((d) => [d.day, d]));
  assert.deepStrictEqual([days['2026-12-02'].sessions, days['2026-12-02'].blockedSleep, days['2026-12-02'].blockedSleepShare], [2, 1, 50]);
  assert.deepStrictEqual([days['2026-12-03'].blockedSleepShare, days['2026-12-04'].blockedSleepShare], [100, null]);
  assert.deepStrictEqual(x.totals.blockedSleep, { label: 'Blocked sleep', sessions: 2, count: 5, share: 66.7 });
  assert.strictEqual(plan.build({ now: NOW, range: '1d', traces: store.traces }).traces.sessions, 1, 'a day holds only sessions that started in it');
  assert.strictEqual(plan.noteTrace(store, 'bad id', null, null, NOW, ZERO), false);
  const csv = plan.csv(plan.build({ now: NOW, range: '7d', traces: store.traces }));
  assert.ok(csv.includes('trace_failure_modes,2026-12-02,blockedSleep,share_percent,50\n'));
  assert.ok(plan.prune({ ...plan.blank(), traces: store.traces, desks: {} }, NOW + 91 * DAY));
});

test('the relay reads the transcript of a past Dev session once, from the ticket history, and the answer has its counts', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-traces-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const cwd = path.join(home, 'work', 'dev-seat');
  const file = writeTranscript(home, cwd, ID, { brief: 'BRIEF' });
  fs.appendFileSync(file, [bash('z', 'npm ci'), tool('y', 'Monitor'), failed('y', 'InputValidationError: Monitor failed due to the following issue: schema was not sent')].map((l) => JSON.stringify(l)).join('\n') + '\n');
  const started = new Date(Date.now() - 3600000).toISOString();
  fs.writeFileSync(path.join(dir, 'ticket-history.json'), JSON.stringify({ t: { tickets: { ['T-9 ' + started]: [{ at: started, stage: 'dev', role: 'dev', task: 'a1b2c3', cwd, sessionId: ID }] }, names: {} } }));
  fs.writeFileSync(path.join(dir, 'metrics.json'), JSON.stringify({ desks: { t: [[Date.now() - 600000, 1, 0, 0, 0, 5, 0]] }, room: [], reviews: [], pm: [], at: 0 }));
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const got = await until(async () => { const b = (await R.call('GET', '/metrics')).body; return b.traces.sessions === 1 ? b.traces : null; }, 'the past session in the answer');
  assert.deepStrictEqual([got.totals.npmInstalls.count, got.totals.monitorNoSchema.sessions, got.totals.monitorNoSchema.share], [1, 1, 100]);
  const store = await until(async () => { const s = JSON.parse(fs.readFileSync(path.join(dir, 'metrics.json'), 'utf8')); return s.traces && s.traces[0] ? s : null; }, 'the trace saved in metrics.json');
  assert.deepStrictEqual([store.traces[0].id, store.traces[0].ticket, store.traces[0].task], [ID, 'T-9', 'a1b2c3']);
  assert.ok(!JSON.stringify(got).includes('BRIEF'), 'counts only, no words of the session');
  const again = await R.call('GET', '/metrics');
  assert.strictEqual(again.body.traces.sessions, 1, 'a second look does not count it twice');
});
