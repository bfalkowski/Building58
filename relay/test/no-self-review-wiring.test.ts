// 1329: a Dev that runs no code-review on its own diff for 30 minutes after the relay held its PR's head is handed to the
// person with no-self-review, and comes back by itself once the Dev's transcript shows the call. The pass is called directly
// (autopilot.look) with a fake gh, a git repo for the commit time and a transcript written on disk, so no timer decides when.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'no-self-review-')));
const ghDir = path.join(dir, 'gh'), repo = path.join(dir, 'repo');
fs.mkdirSync(ghDir);
fs.mkdirSync(repo);
const CH = 'room', PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
Object.assign(process.env, { RELAY_STATE_DIR: dir, GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_GH_FRESH_MS: '0', CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), RELAY_DELIVERIES_FILE: path.join(dir, 'deliveries.json') });
const long = '2026-12-07T10:00:00Z';
const sh = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t'].concat(a), { encoding: 'utf8', env: Object.assign({}, process.env, { GIT_COMMITTER_DATE: long, GIT_AUTHOR_DATE: long }) }).trim();
sh('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a'), 'a'); sh('add', 'a'); sh('commit', '-qm', 'base');
sh('update-ref', 'refs/remotes/origin/main', 'main'); sh('checkout', '-q', '-b', 'task');
fs.writeFileSync(path.join(repo, 'b'), 'b'); sh('add', 'b'); sh('commit', '-qm', 'work');
const HEAD = sh('rev-parse', 'HEAD');
const MIN = 60000;
const minutesAgo = (m) => new Date(Date.now() - m * MIN).toISOString();
const dev = { id: 'd1', task: 't1', sessionId: 'aaaaaaaa-0001', cwd: repo, role: 'dev', state: 'idle', exited: false };
const heldFor = (m) => ({ [PR]: { count: 0, head: null, first: { from: repo, dev: 'd1', at: 1 }, selfReview: { head: HEAD, at: Date.now() - m * MIN } } });
const task = () => tasks.list(CH)[0];
fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ [CH]: { on: true, only: null, day: new Date().toISOString().slice(0, 10), merged: 0, prs: { [PR]: { verdicts: [] } }, notes: [] } }));
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ [CH]: [{ id: 't1', ticket: 'T-1', title: 'Task 1', state: 'in_review', by: 'Autopilot', pr: PR, repo, worktree: repo, base: 'main', owner: { terminal: 'd1' }, history: [] }] }));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const terminal = require('./fake-module.ts').swappable('terminal.ts');
terminal.find = () => dev;
terminal.all = () => [dev];
const autopilot = await import('../autopilot.ts');
const reviews = await import('../reviews.ts');
const tasks = await import('../tasks.ts');
const seatSteps = await import('../seat-steps.ts');
const { writeAnswers } = await import('./helpers.ts');
const transcript = seatSteps.fileOf(repo, dev.sessionId, process.env.CLAUDE_CONFIG_DIR);
fs.mkdirSync(path.dirname(transcript), { recursive: true });
const line = (type, at, content) => JSON.stringify({ type, timestamp: at, message: { role: type, content } });
const write = (...l) => fs.writeFileSync(transcript, l.join('\n'));
const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'autopilot.json'), 'utf8'))[CH].prs[PR];
const answer = () => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: HEAD, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
const skill = (at) => line('assistant', at, [{ type: 'tool_use', name: 'Skill', input: { skill: 'mattpocock-skills:code-review' } }]);
const said = (at) => line('assistant', at, [{ type: 'text', text: 'ok' }]);
const holdFor = (m) => { reviews.chOf(CH).prs = heldFor(m); };

test('29 minutes with no call hands nothing over', async () => {
  write(said(minutesAgo(40)));
  holdFor(29);
  answer();
  reviews.ownCommitAt(repo, HEAD);
  await reviews.lookedUp(repo, HEAD);
  await autopilot.look(CH);
  assert.strictEqual(task().state, 'in_review');
  assert.strictEqual(saved().handedOver || null, null);
});

test('a call after the head\'s commit, before the hand-over, cancels it', async () => {
  write(said(minutesAgo(40)), skill(minutesAgo(10)));
  holdFor(31);
  await autopilot.look(CH);
  assert.strictEqual(task().state, 'in_review');
  assert.strictEqual(saved().handedOver || null, null);
});

test('30 minutes with no call hands the task over with no-self-review, and Needs you says what was missing', async () => {
  write(said(minutesAgo(40)));
  holdFor(31);
  await autopilot.look(CH);
  assert.strictEqual(task().state, 'waiting_on_you');
  const rec = saved();
  assert.strictEqual(rec.handedReason, 'no-self-review');
  assert.match(rec.handedOver, /has not run the code-review on its own diff in 30 minutes/);
  assert.match(autopilot.deskOf(CH, task()).handedOver, /code-review/);
  const row = JSON.parse(fs.readFileSync(path.join(dir, 'waits.json'), 'utf8'))[CH + ' task t1'];
  assert.deepStrictEqual([row.code, row.owner, row.step, row.pr, row.state], ['no-self-review', 'you', 4, PR, 'waiting_on_you']);
  assert.match(row.reason, /has not run the code-review/);
});

test('a call after the hand-over brings the task back to its review by itself', async () => {
  write(said(minutesAgo(40)));
  holdFor(31);
  await autopilot.look(CH);
  assert.strictEqual(task().state, 'waiting_on_you', 'no call yet');
  write(said(minutesAgo(40)), skill(new Date(Date.now() + MIN).toISOString()));
  await autopilot.look(CH);
  assert.strictEqual(task().state, 'in_review');
  const rec = saved();
  assert.deepStrictEqual([rec.handedOver, rec.handedReason], [null, null]);
  assert.match(task().history.pop().note, /^Autopilot: its Dev ran the code-review after the hand-over, so the task is back\.$/);
  const row = JSON.parse(fs.readFileSync(path.join(dir, 'waits.json'), 'utf8'))[CH + ' task t1'];
  assert.deepStrictEqual([row.state, row.code], ['in_review', 'review'], 'the hand-over row goes when the task is back, and the review row takes its place');
});

test('a Dev still inside its 30 minutes keeps the task out of stalled, and the same task with no hold is stalled', async () => {
  const was = process.env.RELAY_AUTOPILOT_STALL_MS;
  process.env.RELAY_AUTOPILOT_STALL_MS = '1';
  try {
    write(said(minutesAgo(40)));
    holdFor(29);
    const rec = reviews.chOf(CH).prs[PR];
    Object.assign(rec, { count: 1, head: HEAD, first: null });
    assert.strictEqual(reviews.owes(CH, PR), false, 'nothing else keeps the task out of stalled');
    assert.strictEqual(reviews.selfReviewWaits(CH, PR), true);
    for (let i = 0; i < 3; i++) { await autopilot.look(CH); await new Promise((r) => setImmediate(r)); }
    assert.strictEqual(task().state, 'in_review', 'a task waiting for the Dev\'s call is not stalled');
    delete rec.selfReview;
    assert.strictEqual(reviews.selfReviewWaits(CH, PR), false);
    for (let i = 0; i < 3 && task().state === 'in_review'; i++) { await autopilot.look(CH); await new Promise((r) => setImmediate(r)); }
    assert.strictEqual(task().state, 'waiting_on_you', 'with no hold the same task is stalled');
    assert.strictEqual(saved().handedReason, 'stalled');
  } finally {
    if (was === undefined) delete process.env.RELAY_AUTOPILOT_STALL_MS; else process.env.RELAY_AUTOPILOT_STALL_MS = was;
  }
});
