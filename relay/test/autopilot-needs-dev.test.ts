// 1735: Autopilot marks a task whose open PR needs a Dev that is not running (task.needsDev), and clears the mark
// when the PR no longer needs one or the task goes to the person. In process with a fake gh, the pass called directly.
// The Dev cannot come back because the WIP limit holds it, so the mark stays until the PR changes.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'needs-dev-')));
const ghDir = path.join(dir, 'gh');
fs.mkdirSync(ghDir);
const CH = 'room', PR = 'https://github.com/acme/widgets/pull/7', PR8 = 'https://github.com/acme/widgets/pull/8';
const HEAD = 'a'.repeat(40);
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
Object.assign(process.env, { RELAY_STATE_DIR: dir, GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_GH_FRESH_MS: '0', RELAY_WIP_LIMIT: '1' });
const mine = (id, extra?, pr = PR) => Object.assign({ id, ticket: 'T-' + id, title: 'Task ' + id, state: 'changes_requested', by: 'Autopilot', pr, repo: dir, worktree: dir, base: 'main', owner: { terminal: 'gone-' + id, sessionId: 'session-' + id }, history: [] }, extra);
const blocker = { id: 'b', ticket: 'T-b', title: 'Blocker', state: 'building', by: 'Autopilot', pr: null, repo: dir, worktree: dir, base: 'main', owner: { terminal: 'gone-b' }, bringBack: { at: 1 }, history: [] };
fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ [CH]: { on: true, only: null, day: '2026-12-17', merged: 0, prs: {}, notes: [] } }));
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ [CH]: [mine('t1'), mine('t2', { owner: { terminal: 'gone-t2' } }, PR8), blocker] }));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const autopilot = await import('../autopilot.ts');
const tasks = await import('../tasks.ts');
const { writeAnswers } = await import('./helpers.ts');

const answer = (rollup) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: HEAD, mergeStateStatus: 'CLEAN', statusCheckRollup: rollup }, [PR8]: { state: 'OPEN', headRefOid: HEAD, mergeStateStatus: 'CLEAN', statusCheckRollup: rollup } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/pulls/8/files': [{ filename: 'a.txt' }] } }));
const task = () => tasks.list(CH).find((t) => t.id === 't1');

test('a failed check with no Dev running marks the task, and a green check clears the mark', async () => {
  answer(GREEN);
  await autopilot.look(CH);
  assert.strictEqual(task().needsDev, undefined, 'a PR that needs no Dev is not marked');
  answer(RED);
  await autopilot.look(CH);
  assert.strictEqual(task().needsDev.for, 'red');
  assert.strictEqual(tasks.counted(CH, task()), false, 'the build count alone does not hold it');
  answer(GREEN);
  await autopilot.look(CH);
  assert.strictEqual(task().needsDev, undefined);
});

test('a task whose Dev cannot come back at all goes to the person and loses the mark', async () => {
  answer(RED);
  await autopilot.look(CH);
  const t2 = tasks.list(CH).find((t) => t.id === 't2');
  assert.strictEqual(t2.state, 'waiting_on_you');
  assert.strictEqual(t2.needsDev, undefined);
});
