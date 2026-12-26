// T-1867: on 2026-12-21 PR #1751 had a merge verdict and its Dev had one more commit, the fix for a race in its own test.
// The hold refused it four times and the PR sat for days. A refused commit is shown with its diff stat, and a Dev reply on the
// PR that names a commit of the checkout as its fix lifts the hold for it and starts a follow-up review. New work with no reply
// stays refused, and so does a reply that names a commit the checkout does not have.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, removeDir, until, sessionToken, writeAnswers } = require('./helpers.ts');
const pushHold = require('../push-hold.ts');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const PENDING = [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: null }];
const markOf = (wt) => { try { return JSON.parse(fs.readFileSync(path.join(pushHold.gitDirOf(wt), pushHold.MARK), 'utf8')); } catch (e) { return null; } };


test('a Dev reply that names its unpushed commit as the fix lifts the push hold and starts a follow-up review, and without it the push stays refused', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '1' }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'main\n');
  sh(repo, 'add', 'b.txt');
  sh(repo, 'commit', '-qm', 'b');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  const trunk = sh(repo, 'symbolic-ref', '--short', 'HEAD');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + trunk);
  sh(repo, 'config', 'core.hooksPath', path.resolve(import.meta.dirname, '..', '..', '.githooks'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const task = async () => (await R.call('GET', '/tasks')).body.tasks[0];
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(task, 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  let head = null, n = 0;
  let comments: any[] = [];
  const answer = () => writeAnswers(ghDir, JSON.stringify({ self: 'office-bot', prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: PENDING } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': comments } }));
  const edit = (cwd, file) => { fs.writeFileSync(path.join(cwd, file), 'change ' + (++n) + '\n'); sh(cwd, 'commit', '-qam', 'change ' + n); return sh(cwd, 'rev-parse', 'HEAD'); };
  const push = () => {
    const r = spawnSync('git', ['push', origin, 'HEAD:refs/pull/7/head'], { cwd: wt, encoding: 'utf8' });
    if (r.status === 0) { sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD'); head = sh(wt, 'rev-parse', 'HEAD'); answer(); }
    return { ok: r.status === 0, out: r.stdout + r.stderr };
  };
  const seen = new Set();
  const reviewer = () => until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR && !seen.has(y.id) && seen.add(y.id)), 'a reviewer');
  const review = async (r, kind) => {
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind }, token)).status, 200);
    await say(r, 'UserPromptSubmit');
    await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-' + (100 + seen.size) } });
    await say(r, 'Stop');
    await until(async () => !(await terminals()).some((y) => y.id === r.id), 'the reviewer to leave');
  };

  edit(wt, 'a.txt');
  assert.ok(push().ok);
  await say(dev, 'UserPromptSubmit');
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  await review(await reviewer(), 'merge');
  await until(() => markOf(wt), 'the push hold');
  const fix = edit(wt, 'a.txt');
  const reply = (text) => { comments = [{ id: 200 + comments.length, html_url: PR + '#issuecomment-' + (200 + comments.length), body: '<!-- office:dev -->\n' + text, created_at: '2026-12-22T13:50:00Z' }]; answer(); };

  await t.test('new work is refused, and Needs you shows its commit and diff stat', async () => {
    const refused = push();
    assert.strictEqual(refused.ok, false, refused.out);
    const item = await until(async () => (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'push-refused'), 'the Needs you line');
    assert.ok(item.line.includes('Waiting to push: ' + fix.slice(0, 7)), item.line);
    assert.match(item.line, /1 file changed, 1 insertion\(\+\), 1 deletion\(-\)/);
  });

  await t.test('a reply with no commit of the checkout in it lifts nothing', async () => {
    const before = ((await task()).reviews || {}).checkedAt;
    reply('Fixing the race in my test, and also deadbeefcafe, which is not here.');
    await until(async () => ((await task()).reviews || {}).checkedAt !== before, 'a comment check after the reply');
    assert.ok(markOf(wt), 'the hold stays');
    assert.strictEqual(push().ok, false, 'the push is still refused');
  });

  await t.test('a reply that names the commit lifts the hold, the push goes through and a follow-up review starts', async () => {
    reply('Fix for the race in my own test: ' + fix.slice(0, 7));
    await until(() => !markOf(wt), 'the hold to lift');
    const pushed = push();
    assert.strictEqual(pushed.ok, true, pushed.out);
    assert.strictEqual(head, fix);
    await say(dev, 'PostToolUse', { pushed: true });
    await say(dev, 'Stop');
    const follow = await reviewer();
    await until(async () => (await R.screen(follow.id)).includes('review only what changed since'), 'the follow-up brief');
  });
});
