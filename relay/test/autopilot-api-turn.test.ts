// 574: Autopilot's API turn through lookAt with a real room (finding 4 of the review of PR 558, ticket 528).
// Three PRs change the API files. The first merges. The second's head lacks that merge, so its Dev is asked to
// merge main and it does not merge. The third's head holds it, so it merges with no ask.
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
const { prBrief } = pageScript('reviews.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = (n) => 'https://github.com/acme/widgets/pull/' + n;
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

test('a PR whose head holds the API merge before it merges is not asked to merge main, and one that lacks it is', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_WIP_LIMIT: '4' });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const merged = () => { try { return fs.readFileSync(path.join(ghDir, 'merged.log'), 'utf8'); } catch (e) { return ''; } };
  const calls = () => { try { return fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8'); } catch (e) { return ''; } };
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const prs = {}, api = {};
  const publish = (n, wt) => {
    pushHead(wt, origin, n);
    sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
    const head = sh(wt, 'rev-parse', 'HEAD');
    prs[PR(n)] = { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN };
    api['repos/acme/widgets/pulls/' + n + '/files'] = [{ filename: 'docs/openapi.json' }];
    writeAnswers(ghDir, JSON.stringify({ prs, api }));
    return head;
  };
  const dev = async (n, task) => {
    const s = { id: task.owner.terminal, sessionId: task.owner.sessionId, wt: task.worktree };
    await until(async () => (await R.screen(s.id)).includes('GOT['), 'the task brief');
    await say(s, 'UserPromptSubmit');
    await until(async () => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.id === task.id).history.some((h) => h.type === 'briefed'), 'the brief to land');
    await say(s, 'Stop');
    fs.writeFileSync(path.join(s.wt, 'api-' + n + '.txt'), 'change ' + n + '\n');
    sh(s.wt, 'add', '.');
    sh(s.wt, 'commit', '-qm', 'change ' + n);
    return s;
  };
  const open = async (s, n) => {
    await say(s, 'PostToolUse', { pr_url: PR(n), cwd: s.wt });
    await until(() => calls().includes('pulls/' + n + '/files'), 'Autopilot to read the files of PR ' + n);
  };
  let posts = 0;
  const mergeVerdict = async (n, wt) => {
    const r = await R.call('POST', '/checkouts', { from: wt, pr: PR(n), prompt: prBrief(PR(n)) });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.body.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
    await say(r.body, 'UserPromptSubmit');
    await say(r.body, 'PostToolUse', { tool_name: 'Bash', posted: { pr: n, repo: 'acme/widgets', kind: 'comment', url: PR(n) + '#issuecomment-' + (100 + ++posts) } });
    await say(r.body, 'Stop');
    await until(async () => !(await terminals()).some((x) => x.id === r.body.id), 'the reviewer to leave');
  };

  assert.strictEqual((await R.call('POST', '/settings', { values: { autopilotMerges: 10, autopilotAtOnce: 3 } })).status, 200);
  for (const n of [1, 2, 3]) await R.call('POST', '/tickets', { title: 'Change the API ' + n, repo });
  await R.call('POST', '/autopilot', { on: true });
  const started = await until(async () => { const l = (await R.call('GET', '/tasks')).body.tasks; return l.length === 3 && l; }, 'Autopilot to start the three tickets');
  const [a, b, c] = [await dev(1, started[0]), await dev(2, started[1]), await dev(3, started[2])];
  const headA = publish(1, a.wt);
  publish(2, b.wt);
  publish(3, c.wt);
  await open(a, 1); await open(b, 2); await open(c, 3);

  await mergeVerdict(1, a.wt);
  await until(() => merged().includes(PR(1) + ' --merge --match-head-commit ' + headA), 'the first API PR to merge')

  sh(c.wt, 'merge', '--no-edit', headA);
  const headC = publish(3, c.wt);
  await mergeVerdict(3, c.wt);
  await until(() => merged().includes(PR(3) + ' --merge --match-head-commit ' + headC), 'the PR that holds the API merge to merge');

  await mergeVerdict(2, b.wt);
  await until(async () => (await ap()).notes.some((n) => /PR #2 changes the API version, and another PR that does merged first, so its Dev was asked to merge main/.test(n.text)), 'the ask on the PR that lacks it');
  await until(async () => /GOT\[Your PR https:\/\/github.com\/acme\/widgets\/pull\/2 is ready to merge, but another PR that changes the API version merged first/.test(await R.screen(b.id)), 'the ask to reach its Dev')

  const notes = (await ap()).notes.map((n) => n.text);
  assert.strictEqual(notes.filter((n) => /changes the API version/.test(n)).length, 1, JSON.stringify(notes));
  assert.ok(!merged().includes(PR(2)), 'the PR that lacks the merge did not merge');
  assert.ok(!/PR #3 changes the API version/.test(notes.join('\n')), 'the PR that holds it was not asked');
  assert.ok(!/is ready to merge, but another PR/.test(await R.screen(c.id)), 'its Dev heard no ask');
});
