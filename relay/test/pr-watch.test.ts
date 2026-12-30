// The PR watch through a real relay, with a fake claude and a fake gh (T-106): the wiring only. Who owes the
// next move, the keys that make each action happen once, the start of a wait and the PR a branch finds are
// decided in relay/pr-watch-plan.ts and tested in relay/test/pr-watch-plan.test.ts. Here a test waits on the
// settled line tick:pr-watch (R.settled, relay/settled.ts), not on a clock: a look that ran is a look done.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, ROOT, writeAnswers } from './helpers.ts';

const CLI = path.join(ROOT, 'relay', 'ticket.ts');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const RUNNING = [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '' }];
const ENV = { RELAY_PR_WATCH_SECONDS: '1', RELAY_REVIEW_GRACE_MS: '200', RELAY_TOLD_CHECK_MS: '1500', RELAY_RESUME: '1' };

// A relay with a fake gh, a repo whose origin is a bare repo on disk, and a started ticket whose Dev has had its brief.
async function office(t, env?, home?, byAutopilot = false) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const o: Record<string, any> = { ghDir, files: ['a.txt'] };
  o.R = await relay(Object.assign({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir }, ENV, env), home, { autoReview: true });
  t.after(async () => { try { await o.R.kill().catch(() => {}); await o.R.remove(); } finally { removeDir(ghDir); } });
  const R = o.R;
  o.repo = makeRepo(R.home); o.origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', o.origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + o.origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(o.repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(o.repo, 'push', '-q', o.origin, 'HEAD:refs/heads/main');
  // After a restart o.R is the new relay, so these ask whichever relay runs now.
  o.say = (s, event, extra) => o.R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  o.finish = async (s) => { await o.say(s, 'UserPromptSubmit'); await o.say(s, 'Stop'); };
  o.terminals = async () => (await o.R.call('GET', '/terminals')).body.terminals;
  // What gh pr view prints for the PR, and the files GitHub lists for it.
  o.answer = (pr, extra?) => writeAnswers(ghDir, JSON.stringify({ ...extra, prs: { [PR]: Object.assign({ state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN }, pr) },
    api: { 'repos/acme/widgets/pulls/7/files': o.files.map((f) => ({ filename: f })) }, logs: { 71: 'unit-log-line api_key=abcdefghijkl', 72: 'lint-log-line' } }));
  o.watch = async () => (await o.R.call('GET', '/pr-watch')).body;
  o.line = async () => (await o.watch()).prs.find((p) => p.pr === PR) || {};
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo: o.repo })).body.ticket;
  o.ticket = ticket;
  if (byAutopilot) assert.strictEqual((await R.call('POST', '/autopilot', { on: true, only: ticket.id })).status, 200);
  const task = byAutopilot ? await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'Autopilot to start the task') : (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  o.task = task; o.wt = task.worktree;
  o.dev = (await o.terminals()).find((x) => x.id === task.worker.terminal);
  await until(async () => (await R.screen(o.dev.id)).includes('GOT['), 'the brief');
  await o.finish(o.dev);
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.briefed, 'the brief to be in');
  let n = 0;
  // A commit in the Dev's checkout. pushed: also on GitHub as the PR's head, with a remote branch that holds it.
  o.commit = (pushed) => {
    fs.writeFileSync(path.join(o.wt, 'a.txt'), 'change ' + (++n) + '\n');
    sh(o.wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change ' + n);
    if (pushed) o.push();
    return sh(o.wt, 'rev-parse', 'HEAD');
  };
  o.push = () => { pushHead(o.wt, o.origin); sh(o.wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD'); };
  return o;
}
const told = async (o, words) => ((await o.R.screen(o.dev.id)).match(new RegExp('GOT\\[[^\\]]*' + words, 'g')) || []).length;

const ticks = async (o, n) => { for (let i = 0; i < n; i++) await o.R.settled('tick:pr-watch', { fresh: true }); };
const pushedNote = 'Push them with a plain git push';
const toldLines = (o) => (o.R.output().match(/PR watch: Told the Dev of PR #7: Its Dev is idle with 1 commit/g) || []).length;
// A PR the task has, with one pushed commit, the Dev idle and the PR watch on.
async function watched(o) {
  const R = o.R;
  assert.strictEqual((await R.call('POST', '/reviews', { auto: false })).body.auto, false);
  o.answer({ headRefOid: o.commit(true) });
  await o.say(o.dev, 'PostToolUse', { pr_url: PR, cwd: o.wt });
  await until(async () => (await R.call('GET', '/tasks/' + o.task.id)).body.task.pr === PR, 'the task to have its PR');
  assert.strictEqual((await R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
  await o.finish(o.dev);
}

for (const byAutopilot of [false, true]) test('the PR watch tells an idle Dev of commits the PR lacks, and a Dev at work not, once, with the Floor, the Board and ticket.ts floor saying so' + (byAutopilot ? ', for an Autopilot task' : ''), async (t) => {
  const o = await office(t, undefined, undefined, byAutopilot);
  const R = o.R;
  assert.strictEqual((await R.call('GET', '/pr-watch')).body.on, false, 'it is off by default');
  assert.strictEqual((await R.call('POST', '/settings', { values: { prWatch: true } }, { 'X-Office-Token': sessionToken(o.dev.sessionId) })).status, 403, 'a session cannot turn it on');
  await watched(o);
  await o.say(o.dev, 'UserPromptSubmit');
  o.commit(false);
  await ticks(o, 3);
  assert.strictEqual(toldLines(o), 0, 'negative: a Dev at work may still push, so the watch does not act');
  assert.strictEqual(await told(o, pushedNote), 0);
  await o.say(o.dev, 'Stop');
  await R.settledUntil('tick:pr-watch', async () => (await told(o, pushedNote)) === 1, 'the idle Dev to be told to push');
  assert.strictEqual(toldLines(o), 1);
  const text = (await R.screen(o.dev.id)).match(/GOT\[[^\]]*Push them with a plain git push[^\]]*/)[0];
  assert.match(text, /Your checkout has 1 commit that your PR https:\/\/github\.com\/acme\/widgets\/pull\/7 does not have/);
  await o.finish(o.dev);
  await ticks(o, 2);
  assert.strictEqual(await told(o, pushedNote), 1, 'told once for this head and cause');
  assert.strictEqual(toldLines(o), 1);
  const lead = (await R.call('POST', '/terminals', { cwd: o.repo })).body;
  await o.finish(lead);
  assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: lead.id })).status, 200);
  await R.settledUntil('tick:pr-watch', async () => (await R.call('GET', '/floor')).body.sessions.find((x) => x.terminal === o.dev.id).waitsOn, 'the Floor to show the wait');
  const row = (await R.call('GET', '/floor')).body.sessions.find((x) => x.terminal === o.dev.id);
  assert.strictEqual(row.waitsOn.owner, 'Dev');
  const card = (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === o.ticket.id);
  assert.strictEqual(card.task.waitsOn.owner, 'Dev');
  const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: await until(() => { try { return sessionToken(lead.sessionId); } catch (e) { return null; } }, 'the Lead\'s token') };
  const out = execFileSync(process.execPath, [CLI, 'floor'], { env, encoding: 'utf8' });
  assert.ok(out.split('\n').some((l) => l.includes(' · PR waits on the Dev for ') && l.includes('Its Dev is idle with 1 commit')), out);
});

test('a restart keeps what was done: the Dev is not told again', async (t) => {
  const o = await office(t);
  await watched(o);
  o.commit(false);
  await o.R.settledUntil('tick:pr-watch', async () => (await told(o, pushedNote)) === 1, 'the idle Dev to be told to push');
  const before = fs.readFileSync(path.join(o.R.home, '.office-world', 'pr-watch.json'), 'utf8');
  assert.match(before, /push [0-9a-f]{7,}/);
  await o.R.kill();
  o.R = await relay(Object.assign({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: o.ghDir }, ENV), o.R.home, { autoReview: true });
  o.dev = await until(async () => (await o.terminals()).find((x) => x.task === o.task.id && x.running), 'the Dev to come back');
  await o.finish(o.dev);
  await o.R.settledUntil('tick:pr-watch', async () => /Its Dev is idle with 1 commit/.test((await o.line()).why || ''), 'the watch to look again and see the same wait');
  await ticks(o, 2);
  assert.doesNotMatch(o.R.output(), /PR watch: Told the Dev/, 'the same head and cause is not told twice, across a restart');
});

const named = (name, id, conclusion = 'FAILURE') => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion, detailsUrl: 'https://github.com/acme/widgets/actions/runs/' + id + '/job/1' });
test('a red head with named failing checks tells the idle Dev each check with its link and log tail once, and once more when the set changes', async (t) => {
  const o = await office(t);
  const R = o.R;
  assert.strictEqual((await R.call('POST', '/reviews', { auto: false })).body.auto, false);
  const h = o.commit(true);
  o.answer({ headRefOid: h, statusCheckRollup: [named('unit', 71), named('stopped', 73, 'CANCELLED')] });
  await o.say(o.dev, 'PostToolUse', { pr_url: PR, cwd: o.wt });
  await until(async () => (await R.call('GET', '/tasks/' + o.task.id)).body.task.pr === PR, 'the task to have its PR');
  assert.strictEqual((await R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
  await o.finish(o.dev);
  await until(async () => (await R.screen(o.dev.id)).includes('unit-log-line'), 'the Dev to be told the log tail').catch(async (e) => { throw new Error(e.message + ' ' + (await R.screen(o.dev.id)).slice(-900)); });
  const first = await R.screen(o.dev.id);
  assert.match(first, /unit \(https:\/\/github\.com\/acme\/widgets\/actions\/runs\/71\/job\/1\)/);
  assert.doesNotMatch(first, /abcdefghijkl|stopped/, 'keys taken out, and a cancelled check is not told');
  await o.finish(o.dev);
  await ticks(o, 2);
  assert.strictEqual(await told(o, 'The failing checks'), 1, 'the same failure read again is one message');
  o.answer({ headRefOid: h, statusCheckRollup: [named('unit', 71), named('lint', 72)] });
  await until(async () => (await R.screen(o.dev.id)).includes('lint-log-line'), 'the Dev to be told the changed set');
  assert.strictEqual(await told(o, 'The failing checks'), 2, 'a changed set is one more');
});
test('a head whose only run GitHub cancelled is rerun once and the idle Dev is told nothing, and a real failure is told', async (t) => {
  const o = await office(t, { RELAY_PIPELINE_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1' });
  const R = o.R;
  assert.strictEqual((await R.call('POST', '/reviews', { auto: false })).body.auto, false);
  const h = o.commit(true);
  o.answer({ headRefOid: h, statusCheckRollup: [named('pipeline', 81, 'CANCELLED')] });
  await o.say(o.dev, 'PostToolUse', { pr_url: PR, cwd: o.wt });
  await until(async () => (await R.call('GET', '/tasks/' + o.task.id)).body.task.pr === PR, 'the task to have its PR');
  assert.strictEqual((await R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
  await o.finish(o.dev);
  const rerunLog = path.join(o.ghDir, 'rerun.log');
  await until(async () => fs.existsSync(rerunLog), 'the relay to rerun the cancelled run');
  await ticks(o, 3);
  assert.strictEqual(fs.readFileSync(rerunLog, 'utf8').trim().split('\n').length, 1, 'one rerun, not one for each pass');
  assert.match(fs.readFileSync(rerunLog, 'utf8'), /^81 -R acme\/widgets/);
  assert.strictEqual(await told(o, 'A check failed'), 0, 'a cancelled run is not a failed check');
  assert.strictEqual(await told(o, 'The failing checks'), 0);
  o.answer({ headRefOid: h, statusCheckRollup: [named('unit', 71)] });
  await until(async () => (await told(o, 'The failing checks')) === 1, 'the Dev to be told of the real failure');
});

const CANCEL_ENV = { RELAY_PIPELINE_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1' };
async function cancelledOffice(t, checks, extra?) {
  const o = await office(t, CANCEL_ENV);
  assert.strictEqual((await o.R.call('POST', '/reviews', { auto: false })).body.auto, false);
  const h = o.commit(true);
  o.answer({ headRefOid: h, statusCheckRollup: checks }, extra);
  await o.say(o.dev, 'PostToolUse', { pr_url: PR, cwd: o.wt });
  await until(async () => (await o.R.call('GET', '/tasks/' + o.task.id)).body.task.pr === PR, 'the task to have its PR');
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
  await o.finish(o.dev);
  o.head = h;
  o.posts = async () => ((await o.R.call('GET', '/chat/' + o.ticket.id)).body.posts || []).map((p) => p.text);
  return o;
}
test('a rerun that gh refuses, or a cancelled run with no address, goes to the person as CI did not run, once, and the Dev is told nothing', async (t) => {
  const o = await cancelledOffice(t, [named('pipeline', 81, 'CANCELLED')], { failRerun: { 81: 'HTTP 403: Resource not accessible by integration' } });
  await until(async () => (await o.posts()).some((x) => /^CI did not run on PR #7/.test(x)), 'the hand-over');
  await ticks(o, 3);
  const said = (await o.posts()).filter((x) => /^CI did not run on PR #7/.test(x));
  assert.strictEqual(said.length, 1, 'said once');
  assert.match(said[0], /GitHub App needs Actions: write/);
  assert.ok(!fs.existsSync(path.join(o.ghDir, 'rerun.log')), 'nothing was rerun');
  assert.strictEqual(await told(o, 'A check failed'), 0);
  const q = await cancelledOffice(t, [{ __typename: 'CheckRun', name: 'pipeline', status: 'COMPLETED', conclusion: 'CANCELLED' }]);
  await until(async () => (await q.posts()).some((x) => /no run address/.test(x)), 'the hand-over for a run with no address');
  assert.ok(!fs.existsSync(path.join(q.ghDir, 'rerun.log')));
});
test('a run cancelled again after the rerun goes to the person once and is not rerun again, and an old cancel is not read as the answer', async (t) => {
  const old = { startedAt: '2026-12-29T23:50:00Z', completedAt: '2026-12-29T23:50:04Z' };
  const o = await cancelledOffice(t, [{ ...named('pipeline', 81, 'CANCELLED'), ...old }]);
  const rerunLog = path.join(o.ghDir, 'rerun.log');
  await until(async () => fs.existsSync(rerunLog), 'the rerun');
  await ticks(o, 3);
  assert.ok(!(await o.posts()).some((x) => /^CI did not run/.test(x)), 'the old cancel is not the answer');
  const later = '2099-01-01T00:00:00Z';
  o.answer({ headRefOid: o.head, statusCheckRollup: [{ ...named('pipeline', 81, 'CANCELLED'), startedAt: later, completedAt: later }] });
  await until(async () => (await o.posts()).some((x) => /^CI did not run on PR #7.*cancelled the run again/.test(x)), 'the hand-over');
  await ticks(o, 3);
  assert.strictEqual((await o.posts()).filter((x) => /^CI did not run/.test(x)).length, 1, 'said once');
  assert.strictEqual(fs.readFileSync(rerunLog, 'utf8').trim().split('\n').length, 1, 'rerun once');
  assert.strictEqual(await told(o, 'A check failed'), 0);
});

test('a failed then passed pipeline on a task PR is kept in its history, once for each head and result', async (t) => {
  const o = await office(t);
  const ci = async () => (await o.R.call('GET', '/tasks/' + o.task.id)).body.task.history.filter((x) => x.type === 'ci').map((x) => [x.head, x.result]);
  const h = o.commit(true);
  o.answer({ headRefOid: h, statusCheckRollup: RED });
  await o.say(o.dev, 'PostToolUse', { pr_url: PR, cwd: o.wt });
  await until(async () => (await o.R.call('GET', '/tasks/' + o.task.id)).body.task.pr === PR, 'the task to have its PR');
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
  await o.R.settledUntil('tick:pr-watch', async () => (await ci()).length === 1, 'the red result');
  o.answer({ headRefOid: h, statusCheckRollup: GREEN });
  await o.R.settledUntil('tick:pr-watch', async () => (await ci()).length === 2, 'the green result');
  await ticks(o, 2);
  assert.deepStrictEqual(await ci(), [[h, 'red'], [h, 'green']], 'each result once, in order');
});

test('a PR that waits past the set time goes to the person, the chat board says so once, and a closed PR clears the item after a restart', async (t) => {
  const o = await office(t, { RELAY_PR_WATCH_WAIT_MS: '3000' });
  let R = o.R;
  const file = path.join(R.home, '.office-world', 'stuck.json');
  const items = () => { try { return Object.values<any>(JSON.parse(fs.readFileSync(file, 'utf8'))).flat(); } catch (e) { return []; } };
  const h = o.commit(true);
  o.answer({ headRefOid: h, statusCheckRollup: RUNNING });
  await o.say(o.dev, 'PostToolUse', { pr_url: PR, cwd: o.wt });
  assert.strictEqual((await R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
  const line = await R.settledUntil('tick:pr-watch', async () => { const l = await o.line(); return l.owner === 'you' && l.late; }, 'the wait to go to the person').then(() => o.line());
  assert.match(line.words, /^waits on you for \d+ min: CI has owed the next move for \d+ min\. Its checks run on /);
  const posts = async () => ((await R.call('GET', '/chat/' + o.ticket.id)).body.posts || []).map((p) => p.text);
  assert.ok((await posts()).some((x) => /^PR #7 \(T-\d+\) waits on you: CI has owed/.test(x)), 'the chat board says so');
  await ticks(o, 2);
  assert.strictEqual((await posts()).filter((x) => /waits on you: CI has owed/.test(x)).length, 1, 'said once');
  assert.ok(items().some((i) => i.id === 'pr ' + PR), 'the late PR is kept as a stuck item');
  await R.kill();
  o.R = R = await relay(Object.assign({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: o.ghDir }, ENV, { RELAY_PR_WATCH_WAIT_MS: '3000' }), R.home, { autoReview: true });
  assert.ok(items().some((i) => i.id === 'pr ' + PR), 'the item is still in the file after the restart');
  o.answer({ headRefOid: h, state: 'CLOSED' });
  await R.settledUntil('tick:pr-watch', () => !items().some((i) => i.id === 'pr ' + PR), 'the closed PR to clear its item');
});

test('a task with no PR finds the open PR on its branch, and a PR found by its branch gets its first review with the PR watch off', async (t) => {
  const o = await office(t, { RELAY_REVIEW_POLL_SECONDS: '1' });
  const R = o.R, branch = o.task.branch;
  o.commit(true);
  writeAnswers(o.ghDir, JSON.stringify({ lists: { [branch]: [{ url: PR, headRefName: branch, isCrossRepository: false }] } }));
  await until(async () => (await R.call('GET', '/tasks/' + o.task.id)).body.task.pr === PR, 'the task to find its PR by its branch');
  assert.strictEqual((await o.watch()).on, false);
  await until(async () => (await o.terminals()).find((x) => x.role === 'reviewer' && x.pr === PR), 'a reviewer for the PR found by its branch');
  assert.match(R.output(), /found by its branch: its first review\./);
});

test('a PR found by its branch that already has a review record gets no second review', async (t) => {
  const o = await office(t, { RELAY_REVIEW_POLL_SECONDS: '1' });
  const R = o.R, branch = o.task.branch;
  o.commit(true);
  const lists = (...tasks) => writeAnswers(o.ghDir, JSON.stringify({ lists: Object.fromEntries(tasks.map((b) => [b, [{ url: PR, headRefName: b, isCrossRepository: false }]])) }));
  lists(branch);
  const r1 = await until(async () => (await o.terminals()).find((x) => x.role === 'reviewer' && x.pr === PR), 'the first review');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r1.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await o.say(r1, 'UserPromptSubmit');
  await o.say(r1, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-100' } });
  await o.say(r1, 'Stop');
  await until(async () => !(await o.terminals()).some((x) => x.id === r1.id), 'the reviewer to leave');
  assert.strictEqual((await R.call('GET', '/reviews')).body.prs.length, 1, 'the PR has a review record');
  const other = (await R.call('POST', '/tickets', { title: 'Another', body: 'x', repo: o.repo })).body.ticket;
  const second = (await R.call('POST', '/tickets/' + other.id + '/start', {})).body.task;
  lists(branch, second.branch);
  await until(async () => (await R.call('GET', '/tasks/' + second.id)).body.task.pr === PR, 'the second task to find the PR');
  await until(async () => /found by its branch already has a review record/.test(R.output()), 'the log to say the PR has a record');
  assert.ok(!(await o.terminals()).some((x) => x.role === 'reviewer' && x.pr === PR), 'no second review starts');
});

async function linkedUnreviewed(o) {
  const R = o.R;
  assert.strictEqual((await R.call('POST', '/reviews', { auto: false })).status, 200);
  const h = o.commit(true);
  o.answer({ headRefOid: h });
  await o.say(o.dev, 'PostToolUse', { pr_url: PR, cwd: o.wt });
  await until(async () => (await R.call('GET', '/tasks/' + o.task.id)).body.task.pr === PR, 'the PR to be linked');
  assert.strictEqual((await R.call('GET', '/reviews')).body.prs.length, 0, 'no review record');
  assert.strictEqual((await R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
}
const reviewerOf = (o) => until(async () => (await o.terminals()).find((x) => x.role === 'reviewer' && x.pr === PR), 'a reviewer for the PR');

test('a linked PR with no review record gets its first review within one PR watch pass', async (t) => {
  const o = await office(t);
  await linkedUnreviewed(o);
  assert.strictEqual((await o.R.call('POST', '/reviews', { auto: true })).status, 200);
  await reviewerOf(o);
  assert.match(o.R.output(), /PR watch: PR #7 had no review of [0-9a-f]{7}: its first review\./);
});

test('a linked PR in Waiting on you with a protected file gets its first review', async (t) => {
  const o = await office(t);
  o.files = ['CLAUDE.md'];
  await linkedUnreviewed(o);
  const moved = await o.R.call('POST', '/tasks/' + o.task.id + '/move', { to: 'waiting_on_you' });
  assert.strictEqual(moved.status, 200);
  assert.strictEqual((await o.R.call('POST', '/reviews', { auto: true })).status, 200);
  await reviewerOf(o);
});

test('a linked PR with no review record and all desks full waits in the desk queue', async (t) => {
  const o = await office(t);
  await linkedUnreviewed(o);
  while ((await o.terminals()).length < 6) assert.ok((await o.R.call('POST', '/terminals', { cwd: o.repo })).status < 300);
  assert.strictEqual((await o.R.call('POST', '/reviews', { auto: true })).status, 200);
  await until(async () => ((await o.R.call('GET', '/reviews')).body.prs.find((p) => p.pr === PR) || {}).desk === true, 'the review to wait for a desk');
  assert.ok(!(await o.terminals()).some((x) => x.role === 'reviewer'), 'no reviewer yet');
});

test('a linked PR with no review record gets its first review while a check runs', async (t) => {
  const o = await office(t);
  await linkedUnreviewed(o);
  o.answer({ headRefOid: sh(o.wt, 'rev-parse', 'HEAD'), statusCheckRollup: RUNNING });
  assert.strictEqual((await o.R.call('POST', '/reviews', { auto: true })).status, 200);
  await reviewerOf(o);
});

async function fixReviewed(o, end = 'Stop') {
  const R = o.R;
  await linkedUnreviewed(o);
  assert.strictEqual((await R.call('POST', '/reviews', { auto: true })).status, 200);
  const r1 = await reviewerOf(o);
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r1.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await o.say(r1, 'UserPromptSubmit');
  await o.say(r1, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-100' } });
  await o.say(r1, end);
  await until(async () => !(await o.terminals()).some((x) => x.id === r1.id), 'the reviewer to leave');
  return r1;
}

for (const end of ['Stop', 'StopFailure']) test('a fix review, then a Dev reply on the PR and no push, starts a follow-up review of the same commit with the reply in its brief, the turns ending with ' + end, async (t) => {
  const o = await office(t);
  const r1 = await fixReviewed(o, end);
  const head = sh(o.wt, 'rev-parse', 'HEAD');
  const reply = 'The description now says what the change does.';
  o.answer({ headRefOid: head });
  const answers = JSON.parse(fs.readFileSync(path.join(o.ghDir, 'answers.json'), 'utf8'));
  answers.api['repos/acme/widgets/issues/7/comments'] = [{ id: 7, html_url: PR + '#issuecomment-7', body: '<!-- office:dev -->\n' + reply, created_at: new Date().toISOString(), user: { login: 'office-bot' } }];
  writeAnswers(o.ghDir, JSON.stringify(answers));
  await o.R.settled('tick:pr-watch', { fresh: true });
  await o.R.settled('tick:pr-watch', { fresh: true });
  assert.ok(!(await o.terminals()).some((x) => x.role === 'reviewer' && x.pr === PR), 'no review starts before the Dev answers');
  await o.say(o.dev, 'UserPromptSubmit');
  await o.say(o.dev, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-7' } });
  await o.say(o.dev, end);
  const r2 = await until(async () => (await o.terminals()).find((x) => x.role === 'reviewer' && x.pr === PR && x.id !== r1.id), 'a follow-up reviewer');
  await until(async () => (await o.R.screen(r2.id)).includes(reply), 'the Dev\'s reply in its brief');
  const brief = await o.R.screen(r2.id);
  assert.match(brief, /pushed no new commit/);
  assert.strictEqual((await o.R.call('GET', '/reviews')).body.prs.find((p) => p.pr === PR).count, 2, 'it counts toward the limit');
  assert.strictEqual(sh(o.wt, 'rev-parse', 'HEAD'), head);
});

test('a relay that starts with a PR head newer than its last reviewed commit starts the follow-up review within one PR watch pass', async (t) => {
  const o = await office(t);
  const r1 = await fixReviewed(o);
  const R = o.R;
  await R.kill();
  const h2 = o.commit(true);
  o.answer({ headRefOid: h2 });
  o.R = await relay(Object.assign({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: o.ghDir }, ENV), R.home, { autoReview: true });
  const r2 = await until(async () => (await o.terminals()).find((x) => x.role === 'reviewer' && x.pr === PR && x.id !== r1.id), 'a follow-up reviewer');
  assert.ok(r2);
  assert.match(o.R.output(), /PR watch: PR #7 had no review of [0-9a-f]{7}: a follow-up review\./);
});
