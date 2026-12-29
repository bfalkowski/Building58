// The relay mechanic through a real relay, with a fake gh (relay/mechanic.ts): on by default, and while the person turns the switch off it does nothing; with the switch on, a task in
// review whose PR merged is marked Done and the jam log says the relay fixed it, a PR no review read gets its first review, and what it did is
// kept in mechanic.json so a restart does not do it, or log it, again. A session's token cannot turn the switch on.
// The mechanic's own SETTLED tick:mechanic line (relay/settled.ts) is what each test waits on, so none polls the fake gh's looks. The relay is a child process, so a fake clock cannot reach its timer; RELAY_PR_WATCH_SECONDS=1 only sets how soon the next tick comes. The mechanic is on by default, so a negative case moves the task out of review before it turns reviews on: a tick between the two would log the first review the case expects none of. It waits for two ticks that end after the change, the second so that no tick that began before it counts. The first-review-once case does the same: it moves the task out of review and waits for those two ticks before it turns reviews on, so no tick can queue the first review before the case reads the empty list (ticket 2095).
// Worker controls (1789): each of the first-review and merged cases has a twin with one fact changed. The merged-vs-open twin cannot go red when
// the mechanic misreads the PR state, because autopilot.mergedYet reads the PR again itself; the first-review twin, which reads the task state, can.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const GH = path.join(import.meta.dirname, 'fake-gh.ts');

async function office(t, extra: Record<string, string> = {}) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const env = () => ({ GH_CMD: GH, FAKE_GH_DIR: ghDir, RELAY_PR_WATCH_SECONDS: '1', RELAY_RESUME: '1', ...extra });
  const o: Record<string, any> = { ghDir };
  o.R = await relay(env(), undefined, { autoReview: false, mechanic: true });
  t.after(async () => { try { await o.R.kill().catch(() => {}); await o.R.remove(); } finally { removeDir(ghDir); } });
  const R = o.R;
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/main');
  o.answer = (pr) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: Object.assign({ state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN }, pr) }, api: {} }));
  o.looked = async (R = o.R) => { await R.settled('tick:mechanic', { fresh: true }); await R.settled('tick:mechanic', { fresh: true }); };
  o.waitFor = (check, label) => o.R.settledUntil('tick:mechanic', check, label);
  o.restart = async () => { await o.R.kill(); o.R = await relay(env(), o.R.home, { autoReview: false, mechanic: true }); return o.R; };
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo })).body.ticket;
  const task = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  const dev = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === task.worker.terminal);
  const say = (event, extra?) => o.R.hook(Object.assign({ hook_event_name: event, session_id: dev.sessionId.slice(0, 12) }, extra));
  await until(async () => (await R.screen(dev.id)).includes('GOT['), 'the brief');
  await say('UserPromptSubmit');
  await say('Stop');
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.briefed, 'the brief to be in');
  fs.writeFileSync(path.join(task.worktree, 'a.txt'), 'change\n');
  sh(task.worktree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change');
  pushHead(task.worktree, origin);
  o.head = sh(task.worktree, 'rev-parse', 'HEAD');
  o.task = task; o.dev = dev;
  o.state = async () => (await o.R.call('GET', '/tasks/' + task.id)).body.task.state;
  o.jams = async () => (await o.R.call('GET', '/jams')).body.jams.filter((j) => j.pr === PR);
  o.file = () => path.join(o.R.home, '.office-world', 'mechanic.json');
  o.answer({ headRefOid: o.head });
  await say('PostToolUse', { pr_url: PR, cwd: task.worktree });
  await until(async () => (await o.R.call('GET', '/tasks/' + task.id)).body.task.pr === PR, 'the task to have its PR');
  assert.strictEqual((await o.R.call('POST', '/tasks/' + task.id + '/move', { to: 'in_review' })).status, 200);
  return o;
}

test('the mechanic marks a merged PR\'s task done, by the relay, and only while its switch is on', async (t) => {
  const o = await office(t);
  const setting = (await o.R.call('GET', '/settings')).body.settings.find((s) => s.name === 'mechanic');
  assert.deepStrictEqual([setting.value, setting.def], [true, true]);
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { mechanic: false } })).status, 200);
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { mechanic: true } }, { 'X-Office-Token': sessionToken(o.dev.sessionId) })).status, 403, 'a session cannot turn it on');
  o.answer({ state: 'MERGED', headRefOid: o.head });
  assert.strictEqual(await o.state(), 'in_review', 'off: it does nothing');
  assert.deepStrictEqual(await o.jams(), []);
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { mechanic: true } })).status, 200);
  await o.waitFor(async () => (await o.state()) === 'done', 'the task to be marked done');
  const jam = (await o.jams())[0];
  assert.deepStrictEqual([jam.kind, jam.by], ['merged-not-done', 'the relay']);
  assert.match(o.R.output(), /Mechanic: PR #7 \(merged-not-done\)/);
  assert.match(fs.readFileSync(o.file(), 'utf8'), /merged-not-done/);
});

test('a PR no review read gets its first review once, and a restart neither asks nor logs it again', async (t) => {
  const o = await office(t);
  assert.strictEqual((await o.R.call('POST', '/tasks/' + o.task.id + '/move', { to: 'changes_requested' })).status, 200);
  await o.looked();
  assert.strictEqual((await o.R.call('POST', '/reviews', { auto: true })).body.auto, true);
  assert.deepStrictEqual((await o.R.call('GET', '/reviews')).body.prs, [], 'no review record yet');
  assert.strictEqual((await o.R.call('POST', '/tasks/' + o.task.id + '/move', { to: 'in_review' })).status, 200);
  await o.waitFor(async () => (await o.jams()).length === 1, 'the jam for the first review');
  assert.deepStrictEqual([(await o.jams())[0].kind, (await o.jams())[0].by], ['no-first-review', 'the relay']);
  await o.waitFor(() => /no-first-review/.test(fs.existsSync(o.file()) ? fs.readFileSync(o.file(), 'utf8') : ''), 'the mechanic to keep what it did');
  const R = await o.restart();
  await o.looked(R);
  assert.strictEqual((await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'mechanic').value, true);
  assert.strictEqual((await o.jams()).length, 1, 'no second jam after a restart');
  assert.strictEqual((R.output().match(/Mechanic: PR #7 \(no-first-review\)/g) || []).length, 0, 'the new relay did not do it again');
});

test('worker controls: with the switch on, a merged PR marks its task done, and the same facts with the PR still open change nothing', async (t) => {
  const o = await office(t);
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { mechanic: true } })).status, 200);
  await o.looked();
  assert.strictEqual(await o.state(), 'in_review', 'negative: the PR is open, so it did nothing');
  assert.deepStrictEqual((await o.jams()).filter((j) => j.by === 'the relay' && j.kind !== 'no-first-review'), []);
  o.answer({ state: 'MERGED', headRefOid: o.head });
  await o.waitFor(async () => (await o.state()) === 'done', 'positive: the task to be marked done');
  assert.deepStrictEqual((await o.jams()).filter((j) => j.kind === 'merged-not-done').map((j) => j.by), ['the relay']);
});

test('worker controls: a PR no review read gets its first review, and the same facts with the task at changes requested get none', async (t) => {
  const o = await office(t);
  assert.strictEqual((await o.R.call('POST', '/tasks/' + o.task.id + '/move', { to: 'changes_requested' })).status, 200);
  assert.strictEqual((await o.R.call('POST', '/reviews', { auto: true })).body.auto, true);
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { mechanic: true } })).status, 200);
  await o.looked();
  assert.deepStrictEqual(await o.jams(), [], 'negative: no first review for a task at changes requested');
  assert.strictEqual((await o.R.call('POST', '/tasks/' + o.task.id + '/move', { to: 'in_review' })).status, 200);
  await o.waitFor(async () => (await o.jams()).some((j) => j.kind === 'no-first-review' && j.by === 'the relay'), 'positive: the jam for the first review');
});

const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/widgets/actions/runs/1/job/1' }];
test('a red newest commit with an idle Dev gets one dev-idle jam by the relay and one Needs you item naming the PR once the limit passes, and a green one gets none', async (t) => {
  const o = await office(t, { RELAY_RED_IDLE_LIMIT_MS: '2000' });
  const items = async () => (await o.R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'handed-over' && i.line.includes('PR #7'));
  o.answer({ headRefOid: o.head, statusCheckRollup: GREEN });
  await o.looked();
  assert.strictEqual((await items()).length, 0);
  assert.deepStrictEqual(await o.jams(), [], 'green: none');
  o.answer({ headRefOid: o.head, statusCheckRollup: RED });
  await o.waitFor(async () => (await o.jams()).length === 1, 'the jam for the red idle PR');
  const jam = (await o.jams())[0];
  assert.deepStrictEqual([jam.kind, jam.by], ['dev-idle', 'the relay']);
  await o.looked();
  assert.strictEqual((await o.jams()).length, 1, 'one jam');
  assert.strictEqual((await items()).length, 1, 'one Needs you item names the PR');
});
