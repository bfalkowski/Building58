// T-361: a PR with review news its Dev was never told, and an ended Dev, did not go to Autopilot's Dev
// again: it went to the person ("There is review news its Dev was never told, and its session has
// ended."). Now Autopilot brings the Dev back, and the saved news is told on resume. With no free desk it
// waits for one, as it does for a start, and hands the PR over only if the resume fails.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const NEWS = PR + '#issuecomment-102';

async function office(t) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600' }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const task = async () => (await R.call('GET', '/tasks')).body.tasks[0];
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const ticket = (await R.call('POST', '/tickets', { title: 'Untold news', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(task, 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await task()).history.some((h) => h.type === 'briefed'), 'the brief to land');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  const comments = [{ id: 102, html_url: NEWS, body: 'Please also rename the helper.', created_at: new Date().toISOString(), user: { login: 'someone' }, author_association: 'COLLABORATOR' }];
  const answer = (list, rollup = GREEN) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: rollup } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': list } }));
  answer(comments);
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  await R.call('POST', '/terminals/' + dev.id + '/stop', {});
  await until(async () => !(await terminals()).some((y) => y.id === dev.id), 'the Dev to stop');
  const review = { id: 101, html_url: PR + '#issuecomment-101', body: '## Review of ' + head + '\nVerdict: merge.', created_at: new Date().toISOString(), user: { login: 'reviewer' } };
  return { ticket: ticket.id, R, repo, dev, r, say, task, ap, terminals, ghDir, answer: (rollup?) => answer([review].concat(comments), rollup) };
}
async function told(o, back) {
  const dev = (await o.terminals()).find((y) => y.id === back.worker.terminal);
  await o.say(dev, 'Stop');
  await until(async () => (await o.task()).history.some((h) => h.type === 'review' && /^Told the Dev about \d+ new comments?/.test(h.note || '')), 'the news told on resume');
}
async function mergeVerdict(o, rollup?) {
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(o.r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await o.R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await o.say(o.r, 'UserPromptSubmit');
  await o.say(o.r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  o.answer(rollup);
  await o.say(o.r, 'Stop');
}

test('review news its Dev was never told, and an ended Dev: Autopilot brings the Dev back, and it is told', async (t) => {
  const o = await office(t);
  await mergeVerdict(o);
  const back = await until(async () => { const y = await o.task(); return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev brought back');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'), JSON.stringify(back.history));
  await until(async () => (await o.R.screen(back.worker.terminal)).includes('--resume'), 'the same conversation');
  await told(o, back);
  const a = await o.ap();
  assert.ok(a.notes.some((n) => /its Dev was not running, so Autopilot brought it back for review news it was never told/.test(n.text)), JSON.stringify(a.notes));
  assert.notStrictEqual((await o.task()).state, 'waiting_on_you', 'nothing went to the person');
});

test('review news its Dev was never told, and no free desk: the PR waits for a desk and is not handed over', async (t) => {
  const o = await office(t);
  await o.R.call('POST', '/autopilot', { on: false });
  await mergeVerdict(o);
  await until(async () => !(await o.terminals()).some((y) => y.id === o.r.id), 'the reviewer to end');
  for (let i = 0; i < 12 && (await o.R.call('POST', '/terminals', { cwd: o.repo })).status < 400; i++);
  assert.ok((await o.R.call('POST', '/terminals', { cwd: o.repo })).status >= 400, 'every desk is taken');
  await o.R.call('POST', '/autopilot', { on: true, only: o.ticket });
  await until(async () => (await o.ap()).prs.some((p) => /All \d+ worker desks are taken/.test(p.why || '')), 'the wait for a desk');
  const waiting = await o.task();
  assert.notStrictEqual(waiting.state, 'waiting_on_you', 'not handed over');
  assert.ok(!waiting.history.some((h) => h.type === 'resumed'), 'no Dev yet');
  const free = (await o.terminals()).find((y) => !y.task && !y.role && !y.lead);
  await o.R.call('POST', '/terminals/' + free.id + '/stop', {});
  const back = await until(async () => { const y = await o.task(); return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev back on the freed desk');
  await told(o, back);
  assert.notStrictEqual((await o.task()).state, 'waiting_on_you');
});

test('a new untold comment at the same head brings the Dev back again', async (t) => {
  const o = await office(t);
  await mergeVerdict(o);
  const first = await until(async () => { const y = await o.task(); return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev brought back');
  const file = path.join(o.ghDir, 'answers.json'), edit = (f) => { const a = JSON.parse(fs.readFileSync(file, 'utf8')); f(a); writeAnswers(path.dirname(file), JSON.stringify(a)); };
  edit((a) => { a.prs[PR].mergeStateStatus = 'BLOCKED'; });
  await told(o, first);
  await o.R.call('POST', '/terminals/' + first.worker.terminal + '/stop', {});
  await until(async () => !(await o.terminals()).some((y) => y.id === first.worker.terminal), 'the Dev to stop again');
  const again = { id: 103, html_url: PR + '#issuecomment-103', body: 'One more thing.', created_at: new Date().toISOString(), user: { login: 'someone' }, author_association: 'COLLABORATOR' };
  edit((a) => { a.prs[PR].mergeStateStatus = 'CLEAN'; a.api['repos/acme/widgets/issues/7/comments'].push(again); });
  const second = await until(async () => { const y = await o.task(); return y.history.filter((h) => h.type === 'resumed' && h.by === 'Autopilot').length >= 2 && y; }, 'a second bring-back for the new comment');
  assert.notStrictEqual(second.state, 'waiting_on_you', 'nothing went to the person');
});

test('review news and a Dev stopped to free a desk, while CI still runs: the task stays with Autopilot, waits for a desk, and the Dev comes back (ticket 1736)', async (t) => {
  const o = await office(t);
  await o.R.call('POST', '/autopilot', { on: false });
  await mergeVerdict(o, [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: null }]);
  await until(async () => !(await o.terminals()).some((y) => y.id === o.r.id), 'the reviewer to end');
  for (let i = 0; i < 12 && (await o.R.call('POST', '/terminals', { cwd: o.repo })).status < 400; i++);
  assert.ok((await o.R.call('POST', '/terminals', { cwd: o.repo })).status >= 400, 'every desk is taken');
  await o.R.call('POST', '/autopilot', { on: true, only: o.ticket });
  await until(async () => (await o.ap()).prs.some((p) => /All \d+ worker desks are taken/.test(p.why || '')), 'the wait for a desk');
  const waiting = await o.task();
  assert.notStrictEqual(waiting.state, 'waiting_on_you', 'not handed over');
  assert.ok(!waiting.history.some((h) => h.type === 'resumed'), 'no Dev yet');
  const free = (await o.terminals()).find((y) => !y.task && !y.role && !y.lead);
  await o.R.call('POST', '/terminals/' + free.id + '/stop', {});
  const back = await until(async () => { const y = await o.task(); return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev back on the freed desk, with CI still running');
  await told(o, back);
  assert.notStrictEqual((await o.task()).state, 'waiting_on_you');
});
