// 2355 on the real modules: a Dev held by the PR hook with no review, then refused by auto mode, is sent the hold's line once and stays in
// building (jam pr-create-refused); its next refusal moves the task to Waiting on you with the refused call. A reviewer refused twice at
// ticket.ts verdict gets one more review whose brief says to run the verdict alone (jam review-post-refused); the third refusal fails the review.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'refused-retry-')));
const CH = 'room', PR = 'https://github.com/acme/widgets/pull/7';
Object.assign(process.env, { RELAY_STATE_DIR: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), RELAY_DELIVERIES_FILE: path.join(dir, 'deliveries.json'), RELAY_REVIEWS_FILE: path.join(dir, 'reviews.json'), RELAY_JAMS_FILE: path.join(dir, 'jams.json') });
const repo = path.join(dir, 'repo');
fs.mkdirSync(repo);
const dev: Record<string, any> = { id: 'd1', task: 't1', sessionId: 'aaaaaaaa-0001', cwd: repo, role: 'dev', state: 'idle', exited: false, denied: null, turnAt: 0 };
const reviewer: Record<string, any> = { id: 'r1', sessionId: 'bbbbbbbb-0002', cwd: repo, role: 'reviewer', reviewOf: PR, state: 'idle', exited: false, denied: null, stopped: false };
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ [CH]: [{ id: 't1', ticket: 'T-1', title: 'Task 1', state: 'building', by: 'Autopilot', pr: null, repo, worktree: repo, base: 'main', owner: { terminal: 'd1', sessionId: 'aaaaaaaa-0001' }, history: [] }] }));
fs.writeFileSync(path.join(dir, 'reviews.json'), JSON.stringify({ [CH]: { prs: { [PR]: { count: 1, head: 'aaa', pending: null, waits: false, from: repo } } } }));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const terminal = require('./fake-module.ts').swappable('terminal.ts');
terminal.find = () => dev;
terminal.all = () => [dev, reviewer];
terminal.stop = (t) => { t.stopped = true; };
const refused = await import('../refused.ts');
const tasks = await import('../tasks.ts');
const seatSteps = await import('../seat-steps.ts');
const gate = await import('../pr-gate.ts');
const reviews = await import('../reviews.ts');
const jams = await import('../jams.ts');
const delivery = await import('../delivery.ts');

const transcript = seatSteps.fileOf(repo, dev.sessionId, process.env.CLAUDE_CONFIG_DIR);
fs.mkdirSync(path.dirname(transcript), { recursive: true });
const T0 = Date.parse('2026-12-29T19:00:00Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const line = (type, ts, content) => JSON.stringify({ type, timestamp: ts, message: { role: type, content } });
const heldTranscript = [
  line('assistant', at(0), [{ type: 'tool_use', name: 'Skill', input: { skill: 'mattpocock-skills:code-review' } }]),
  line('assistant', at(7), [{ type: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'gh pr create --fill' } }]),
  line('user', at(8), [{ type: 'tool_result', tool_use_id: 'c1', is_error: true, content: gate.NO_WORK }])
].join('\n');
const task = () => tasks.list(CH)[0];
const jamsOf = (kind) => jams.listOf(CH).filter((j) => j.kind === kind);
const queued = () => delivery.pending(CH).filter((d) => d.terminal === 'd1');

test('a Dev held by the PR hook with no review gets the hold\'s line once and stays in building, and the next refusal hands the task over', () => {
  fs.writeFileSync(transcript, heldTranscript);
  dev.turnAt = T0 - 5000;
  dev.denied = { tool: 'Edit', command: '', reason: 'Undermining Oversight', at: 1000 };
  refused.look(CH);
  assert.strictEqual(task().state, 'building', 'the first refusal does not wait for a person');
  assert.strictEqual(queued().length, 1);
  assert.strictEqual(queued()[0].key, 'refused t1 1000');
  assert.strictEqual(jamsOf('pr-create-refused').length, 1);
  refused.look(CH);
  assert.strictEqual(queued().length, 1, 'told once');
  dev.denied = { tool: 'Edit', command: '', reason: 'Undermining Oversight', at: 2000 };
  refused.look(CH);
  assert.strictEqual(task().state, 'waiting_on_you', 'the retry failed: now a person');
  assert.strictEqual(task().refused.handed, true);
  assert.match(task().refused.reason, /Undermining/);
});

test('a reviewer refused twice at the verdict command gets one more review with the verdict alone, and the third refusal fails the review', async () => {
  const disk = () => JSON.parse(fs.readFileSync(path.join(dir, 'reviews.json'), 'utf8'))[CH].prs[PR];
  const refuse = (n) => { reviewer.denied = { tool: 'Bash', command: 'cd /w && bun /r/ticket.ts verdict fix && gh pr comment 7', reason: 'Deception or Mistreatment of Humans', at: n }; reviewer.stopped = false; refused.lookReviewers(CH); };
  refuse(1);
  assert.ok(disk().pending && !disk().pending.alone, 'the first refusal: a fresh review');
  reviews.chOf(CH).prs[PR].pending = null;
  refuse(2);
  assert.strictEqual(disk().pending.alone, true, 'the control: the second refusal at the verdict still gets a review');
  assert.strictEqual(disk().failed, undefined, 'no item yet');
  assert.strictEqual(jamsOf('review-post-refused').length, 2);
  refuse(3);
  assert.match(disk().failed, /ticket\.ts verdict fix/);
  assert.match(disk().failed, /Deception or Mistreatment of Humans/);
  assert.strictEqual(disk().pending, null);
});

test('the verdict ask tells a reviewer to run the verdict as a line of its own, and the retry brief says so again', async () => {
  await import('../autopilot.ts');
  const ask = (await import('../hooks.ts')).autopilotView.fn.ask(CH);
  assert.match(ask, /line of its own/);
  assert.match(ask, /no cd, no &&/);
  assert.match(reviews.ALONE, /only command of its line/);
});
