// Autopilot updates a PR that is behind main when GitHub reports it BEHIND (tickets 1814, 1819), through lookAt with a real room and a fake gh.
// The App cannot read the branch protection (the fake gh answers 403 for it), so BEHIND is the sign. A reviewed, green PR that is BEHIND is not merged. Autopilot calls the update-branch API on its head, the verdict still counts
// for the merge commit GitHub makes from it (first parent the old head), and it merges that head with --match-head-commit once CI is green.
// A refusal about workflows hands the PR to the person. The same PR reported CLEAN merges at once.
import { pageScript } from '../page-script.ts';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';
const { prBrief } = pageScript('reviews.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/1';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const PROTECTION = 'repos/{owner}/{repo}/branches/main/protection/required_status_checks';
const UPDATE = 'repos/acme/widgets/pulls/1/update-branch';

async function room(t, top: Record<string, any> = {}, status = 'BEHIND') {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200' });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const log = (name) => () => { try { return fs.readFileSync(path.join(ghDir, name), 'utf8'); } catch (e) { return ''; } };
  const say = (s, event, more?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, more));
  assert.strictEqual((await R.call('POST', '/settings', { values: { autopilotMerges: 10 } })).status, 200);
  await R.call('POST', '/tickets', { title: 'Change it', repo });
  await R.call('POST', '/autopilot', { on: true });
  const task = (await until(async () => { const l = (await R.call('GET', '/tasks')).body.tasks; return l.length === 1 && l; }, 'Autopilot to start the ticket'))[0];
  const s = { id: task.owner.terminal, sessionId: task.owner.sessionId, wt: task.worktree };
  await until(async () => (await R.screen(s.id)).includes('GOT['), 'the task brief');
  await say(s, 'UserPromptSubmit');
  await until(async () => (await R.call('GET', '/tasks')).body.tasks[0].history.some((h) => h.type === 'briefed'), 'the brief to land');
  await say(s, 'Stop');
  fs.writeFileSync(path.join(s.wt, 'change.txt'), 'change\n');
  sh(s.wt, 'add', '.');
  sh(s.wt, 'commit', '-qm', 'change');
  pushHead(s.wt, origin, 1);
  sh(s.wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(s.wt, 'rev-parse', 'HEAD');
  const answers: Record<string, any> = { prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: status, statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/1/files': [{ filename: 'relay/x.ts' }] }, ...top, failApi: { [PROTECTION]: 'HTTP 403: Resource not accessible by integration', ...top.failApi } };
  const set = (pr) => { answers.prs[PR] = { ...answers.prs[PR], ...pr }; writeAnswers(ghDir, JSON.stringify(answers)); };
  writeAnswers(ghDir, JSON.stringify(answers));
  await say(s, 'PostToolUse', { pr_url: PR, cwd: s.wt });
  const r = await R.call('POST', '/checkouts', { from: s.wt, pr: PR, prompt: prBrief(PR) });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.body.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await say(r.body, 'UserPromptSubmit');
  await say(r.body, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 1, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r.body, 'Stop');
  return { R, s, head, set, answers, merged: log('merged.log'), put: log('put.log'), calls: log('calls.log'), ap: async () => (await R.call('GET', '/autopilot')).body };
}

test('a behind PR is updated, not merged, and merges on the new head once CI is green', async (t) => {
  const x = await room(t);
  await until(() => x.put().includes(UPDATE + ' -X PUT -f expected_head_sha=' + x.head), 'the update-branch call on the reviewed head');
  assert.strictEqual(x.merged(), '', 'a PR that is behind is not merged');
  const merge = 'c'.repeat(40), main = 'd'.repeat(40);
  x.answers.api['repos/acme/widgets/commits/' + merge] = [x.head, main];
  x.set({ headRefOid: merge, mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] });
  await until(async () => /Waiting for CI on the update with main/.test(JSON.stringify(await x.ap())), 'the line that says it waits for CI on the update');
  assert.strictEqual(x.merged(), '');
  x.set({ mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN });
  await until(() => x.merged().includes(PR + ' --merge --match-head-commit ' + merge), 'the merge on the new head');
  assert.strictEqual(x.put().trim().split('\n').length, 1, 'one update only');
});

test('a clean PR merges at once and no update is asked', async (t) => {
  const x = await room(t, {}, 'CLEAN');
  await until(() => x.merged().includes(PR + ' --merge --match-head-commit ' + x.head), 'the merge');
  assert.strictEqual(x.put(), '');
});

test('an update GitHub refuses for a workflow file goes to the person, with the reason, and is not asked again', async (t) => {
  const refusal = 'refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission (HTTP 422)';
  const x = await room(t, { failApi: { [UPDATE]: refusal } });
  const task = await until(async () => { const l = (await x.R.call('GET', '/tasks')).body.tasks[0]; return l.state === 'waiting_on_you' && l; }, 'the hand-over');
  const said = JSON.stringify(task.history);
  assert.match(said, /GitHub refused to update PR #1 with main/);
  assert.match(said, /workflow/);
  assert.strictEqual(x.merged(), '');
  assert.strictEqual(x.put().trim().split('\n').length, 1, 'asked once');
});

test('an update GitHub refuses for a conflict is told to the Dev as a conflict, and the PR is not handed over', async (t) => {
  const x = await room(t, { failApi: { [UPDATE]: 'merge conflict between base and head (HTTP 422)' } });
  await until(async () => /conflicts with main/.test(await x.R.screen(x.s.id)), 'the Dev to be told it conflicts with main');
  assert.strictEqual(x.merged(), '');
  assert.notStrictEqual((await x.R.call('GET', '/tasks')).body.tasks[0].state, 'waiting_on_you');
});

test('an update that never changes the head is handed to the person after a count of looks, and the turn is freed', async (t) => {
  const x = await room(t);
  const task = await until(async () => { const l = (await x.R.call('GET', '/tasks')).body.tasks[0]; return l.state === 'waiting_on_you' && l; }, 'the hand-over', 60000);
  assert.match(JSON.stringify(task.history), /did not change in 20 looks/);
  assert.strictEqual(x.put().trim().split('\n').length, 1, 'asked once');
  assert.strictEqual(x.merged(), '');
});
