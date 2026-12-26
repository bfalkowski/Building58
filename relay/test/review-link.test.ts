// T-230: on 2026-11-08 two reviews of PR 162 were on GitHub with a merge verdict on the PR's head, but their
// verdicts stayed posted: null, so Autopilot never merged. The hook had reported both posts. What lost them
// was a prompt in the 30 second grace after the reviewer's turn: a <task-notification> from its own
// background test run (Ada), and the person typing into it (Greta). The relay took either for the person
// taking over, and forgot the post. These tests drive that through a real relay, with a fake gh.
// The fake gh shows a new head only once its review has a verdict. Autopilot looks every 300 ms, and a look
// between the new head and its verdict, with Review PRs automatically off, hands the task over for good, so
// the merge never comes (T-550).
import { pageScript } from '../page-script.ts';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } = require('./helpers.ts');
const { summarize } = require('../office-hook.ts');
const { prBrief } = pageScript('reviews.js');
const { reviewPostFor } = require('../autopilot-plan.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const GRACE = 1500;

test('a posted review stays linked to its verdict, whatever comes after it', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_LATE_MS: '1500', RELAY_REVIEW_GRACE_MS: String(GRACE) });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const merged = () => { try { return fs.readFileSync(path.join(ghDir, 'merged.log'), 'utf8'); } catch (e) { return ''; } };
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const running = async (s) => (await terminals()).some((x) => x.id === s.id);
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  // What the real hook would send for what Claude Code gives it, sent straight to the relay: the hook process gives up on the relay after one second, which a loaded computer can take just to start it.
  const hook = (s, event, extra) => {
    const sent = Object.assign(summarize(Object.assign({ hook_event_name: event, session_id: s.sessionId, cwd: s.cwd }, extra)), { at: Date.now() });
    delete sent.terminal;
    return R.hook(sent);
  };
  const said = (text) => until(() => R.output().includes(text), 'the relay to say: ' + text);
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  let n = 0, head;
  const answers = (api?) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: Object.assign({ 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] }, api) }));
  // The Dev pushes a new head, so a merge verdict on the old one no longer merges.
  const push = async () => {
    fs.writeFileSync(path.join(wt, 'a.txt'), 'hello ' + (++n) + '\n');
    sh(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'hello ' + n);
    pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
    head = sh(wt, 'rev-parse', 'HEAD');
  };
  await push();
  answers();
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  const reviewer = async () => {
    const r = await R.call('POST', '/checkouts', { from: wt, pr: PR, prompt: prBrief(PR) });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const verdict = async (r) => {
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
    const v = await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token);
    assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  };
  const mergedHead = () => until(() => merged().includes(PR + ' --merge --match-head-commit ' + head), 'the merge of ' + head.slice(0, 7));
  const stop = async (s) => { await R.call('POST', '/terminals/' + s.id + '/stop', {}); await until(async () => !(await running(s)), 'it to stop'); };
  // Greta's command, as she ran it: the review written with a heredoc, then posted with --body-file, in one Bash call.
  const greta = (s, id) => hook(s, 'PostToolUse', {
    tool_name: 'Bash',
    tool_input: { command: 'S=' + s.cwd + '/scratch\ncat > $S/review.md <<\'EOF\'\n## Review of 99296df..' + head.slice(0, 7) + '\n\n**Verdict: merge. Nothing blocks.** Run `gh pr review 7 --approve`? No.\nEOF\ngh pr comment ' + PR + ' --body-file $S/review.md' },
    tool_response: { stdout: PR + '#issuecomment-' + id, stderr: '', interrupted: false, isImage: false, noOutputExpected: false, gitOperation: { pr: { number: 7, url: PR, action: 'commented' } } }
  });

  await t.test('a task notice in the grace period is not the person: the verdict counts and the reviewer leaves', async () => {
    const r = await reviewer();
    await verdict(r);
    await greta(r, 501);
    await say(r, 'Stop');
    // Ada's background test run finished 28 seconds after her turn ended, inside the 30 second grace.
    await hook(r, 'UserPromptSubmit', { prompt: '<task-notification>\n<task-id>bjiocvwkz</task-id>\n<status>completed</status>\n<summary>Background command "Wait for full test suite to finish" completed (exit code 0)</summary>\n</task-notification>' });
    await say(r, 'Stop');
    await until(async () => !(await running(r)), 'the reviewer to leave');
    await mergedHead();
  });

  await t.test('the person typing into it keeps the reviewer, and its posted verdict still counts', async () => {
    await push();
    fs.rmSync(path.join(ghDir, 'merged.log'), { force: true });
    const before = R.output().length;
    const r = await reviewer();
    await verdict(r);
    answers();
    await greta(r, 502);
    await say(r, 'Stop');
    await hook(r, 'UserPromptSubmit', { prompt: 'office-b reported this error - do we have a ticket for it already' });
    await say(r, 'Stop');
    await mergedHead();
    await said('The review of ' + PR + ' got a prompt that was not the relay\'s, so it stays.');
    assert.ok(await running(r), 'the person is talking to it, so it stays');
    assert.ok(!R.output().slice(before).includes('was posted, so its session is ending'), 'its grace period did not end it');
    await stop(r);
  });

  await t.test('a verdict whose post the hook never reported is linked from the PR, when its turn ends', async () => {
    await push();
    fs.rmSync(path.join(ghDir, 'merged.log'), { force: true });
    const r = await reviewer();
    await verdict(r);
    const at = new Date(Date.now() + 1000).toISOString();
    const comments = [
      { id: 1, html_url: PR + '#issuecomment-601', user: { login: 'someone-else' }, created_at: at, body: '## Review of 1234567..' + head.slice(0, 7) + '\n\nmerge' },
      { id: 2, html_url: PR + '#issuecomment-602', user: { login: 'office-bot' }, created_at: '2020-01-01T00:00:00Z', body: '## Review of ' + head.slice(0, 7) + '\n\nmerge' },
      { id: 3, html_url: PR + '#issuecomment-603', user: { login: 'office-bot' }, created_at: at, body: '## Review of 1234567..abcdef0\n\nmerge' },
      { id: 4, html_url: PR + '#issuecomment-604', user: { login: 'office-bot' }, created_at: at, body: '## Review of 99296df..' + head.slice(0, 7) + '\n\nI read the diff and ran the tests.\n**Verdict: merge.**' }
    ];
    answers({ 'repos/acme/widgets/issues/7/comments': comments, user: { login: 'office-bot' } });
    await say(r, 'Stop');
    await mergedHead();
    await said('was posted, so its session is ending: ' + PR + '#issuecomment-604');
    assert.doesNotMatch(R.output(), /session is ending: \S+#issuecomment-60[123]/, 'another account, a comment from before the review, or another commit is not its review');
    await until(async () => !(await running(r)), 'the reviewer to leave');
  });

  await t.test('1193: a verdict still unposted after its review is on the PR is linked by the timed look, with no turn end', async () => {
    await push();
    fs.rmSync(path.join(ghDir, 'merged.log'), { force: true });
    const r = await reviewer();
    await verdict(r);
    const at = new Date(Date.now() + 1000).toISOString();
    answers({ 'repos/acme/widgets/issues/7/comments': [{ id: 9, html_url: PR + '#issuecomment-701', user: { login: 'office-bot' }, created_at: at, body: '## Review of 99296df..' + head.slice(0, 7) + '\n\nI read the diff and ran the tests.\n**Verdict: merge.**' }], user: { login: 'office-bot' } });
    await mergedHead();
    await said('is on the PR, though its post was not seen, so its verdict counts: ' + PR + '#issuecomment-701');
    await stop(r);
  });

  await t.test('1525: the App is refused gh api user, and the review still counts, found by the login gh is signed in as', async () => {
    await push();
    fs.rmSync(path.join(ghDir, 'merged.log'), { force: true });
    const r = await reviewer();
    await verdict(r);
    const at = '2099-01-01T00:00:00Z';
    const mine = '## Review of 99296df..' + head.slice(0, 7) + '\n\nI read the diff and ran the tests.\n**Verdict: merge.**';
    writeAnswers(ghDir, JSON.stringify({
      prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } },
      failApi: { user: 'Resource not accessible by integration (HTTP 403)' },
      api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [
        { id: 10, html_url: PR + '#issuecomment-801', user: { login: 'someone-else' }, created_at: at, body: mine },
        { id: 11, html_url: PR + '#issuecomment-802', user: { login: 'office-bot' }, created_at: at, body: mine }
      ] }
    }));
    await mergedHead();
    await said('is on the PR, though its post was not seen, so its verdict counts: ' + PR + '#issuecomment-802');
    assert.doesNotMatch(R.output(), /Could not look on/, 'the look did not fail');
    assert.doesNotMatch(R.output(), /counts: \S+#issuecomment-801/, 'a comment by another login is not the review');
    await stop(r);
  });
});

const WORDS = '\n\nI read the diff and ran the tests.\n**Verdict: merge.**';
test('a review heading names the commit it reviewed, or a range ending in it', () => {
  const head = '04fe778091e19b67dc60a782f083d704434a7c31';
  const since = Date.parse('2026-11-08T22:09:05Z');
  const c = (body, extra?) => Object.assign({ html_url: 'https://github.com/bfalkowski/building58/pull/162#issuecomment-1', user: { login: 'bfalkowski' }, created_at: '2026-11-08T22:51:50Z', body }, extra);
  const found = (comments) => reviewPostFor(comments, { login: 'bfalkowski', since, commit: head });
  assert.strictEqual(found([c('## Review of 99296df..04fe778' + WORDS)]), 'https://github.com/bfalkowski/building58/pull/162#issuecomment-1');
  assert.ok(found([c('## Review of 04fe778' + WORDS)]), 'the head alone');
  assert.ok(found([c('# Review of `99296df...04fe778091e1`' + WORDS)]), 'three dots, a longer hash, in code');
  assert.ok(found([c('\n\n### review of 99296DF..04FE778' + WORDS)]), 'case and blank lines first');
  for (const [why, x] of [
    ['a range that starts at the head', c('## Review of 04fe778..99296df\n')],
    ['another commit', c('## Review of 99296df\n')],
    ['too short a hash to tell', c('## Review of 04fe\n')],
    ['not the heading', c('Some words first.\n## Review of 04fe778\n')],
    ['another account', c('## Review of 04fe778\n', { user: { login: 'someone' } })],
    ['before the review started', c('## Review of 04fe778\n', { created_at: '2026-11-08T21:00:00Z' })],
    ['a link that is not a PR comment', c('## Review of 04fe778\n', { html_url: 'https://example.com/x' })]
  ]) assert.strictEqual(found([x]), null, why);
  // The newest that matches, as a reviewer that posts twice means the second.
  assert.strictEqual(found([c('## Review of 04fe778' + WORDS), c('## Review of 04fe778' + WORDS, { html_url: 'https://github.com/bfalkowski/building58/pull/162#issuecomment-2', created_at: '2026-11-08T22:55:00Z' })]), 'https://github.com/bfalkowski/building58/pull/162#issuecomment-2');
});

test('the hook says a prompt is a task notice, and sends none of its words', () => {
  const { summarize } = require('../office-hook.ts');
  const ev = (prompt) => summarize({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt });
  assert.strictEqual(ev('<task-notification>\n<task-id>x</task-id>\n<summary>secret words</summary>\n</task-notification>').notice, true);
  assert.strictEqual(ev('please look at <task-notification>').notice, undefined);
  assert.strictEqual(ev('office-b reported this error').notice, undefined);
  assert.doesNotMatch(JSON.stringify(ev('<task-notification>secret words</task-notification>')), /secret/);
});
