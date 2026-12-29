// 1335: the one door for a merge. POST /channels/{channel}/merge runs the checks Autopilot's merge runs (lastChecks in
// relay/autopilot.ts) and merges with the relay's gh. The person and the Lead with Let the Lead merge on may call it; every
// other session's token gets 403; a protected file is refused for the Lead. Each failing condition is refused by name.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';
import { tokenReaches } from '../token-routes.ts';
import { leadBrief } from '../lead-brief.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];

async function office(t, extra = {}, auto = false) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600', RELAY_WIP_LIMIT: '1', ...extra }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, more?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, more));
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const first = (await R.call('POST', '/tickets', { title: 'Person started', repo })).body.ticket;
  if (auto) await R.call('POST', '/autopilot', { on: true, only: [first.id] });
  else { await R.call('POST', '/tickets/' + first.id + '/start', {}); await R.call('POST', '/autopilot', { on: true, only: 'none' }); }
  const x = await until(async () => (await tasks())[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === (x.worker || x.owner).terminal);
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await tasks())[0].history.some((h) => h.type === 'briefed'), 'the brief to land');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  const o: any = { files: auto ? ['a.txt', 'CLAUDE.md'] : ['a.txt'], R, repo, ghDir, head, dev, say, tasks, terminals, wt, origin, comments: [] };
  const answer = (pr, files = o.files) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: pr }, api: { 'repos/acme/widgets/pulls/7/files': files.map((f) => ({ filename: f })), 'repos/acme/widgets/issues/7/comments': o.comments } }));
  o.answer = answer;
  answer({ state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN });
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  if (!auto) await R.call('POST', '/autopilot', { on: false });
  o.r = r;
  return o;
}
const token = (s) => until(() => { try { return { 'X-Office-Token': sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'its token');
async function verdict(o, kind, url = PR + '#issuecomment-101') {
  const t = await token(o.r);
  assert.strictEqual((await o.R.call('POST', '/autopilot/verdict', { kind }, t)).status, 200);
  await o.say(o.r, 'UserPromptSubmit');
  await o.say(o.r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url } });
  await o.say(o.r, 'Stop');
  await until(async () => !(await o.terminals()).some((y) => y.id === o.r.id), 'the reviewer to end');
  o.comments = [{ id: 101, html_url: url, body: 'Verdict: ' + kind, created_at: new Date().toISOString() }];
  o.answer({ state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN });
}
async function told(o) {
  o.answer({ state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: RED });
  const probe = await ask(o);
  assert.strictEqual(probe.body.condition, 'ci-red', JSON.stringify(probe.body));
  await until(async () => /office:dev|review/i.test(await o.R.screen(o.dev.id).catch(() => '')) && !(await o.tasks())[0].reviews.pending, 'the Dev to be told of the review');
  await o.say(o.dev, 'UserPromptSubmit');
  await o.say(o.dev, 'Stop');
  o.answer({ state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN });
}
async function lead(o, merge) {
  const s = (await o.R.call('POST', '/terminals', { cwd: o.repo })).body;
  await o.R.hook({ hook_event_name: 'UserPromptSubmit', session_id: s.sessionId.slice(0, 12), title: '' });
  await until(async () => (await o.terminals()).find((y) => y.id === s.id && y.talked), 'the session to talk');
  assert.strictEqual((await o.R.call('POST', '/terminals/lead', { terminal: s.id, merge })).status, 200);
  return { s, headers: await token(s) };
}
const merged = (o) => { try { return fs.readFileSync(path.join(o.ghDir, 'merged.log'), 'utf8').trim().split('\n').filter(Boolean); } catch (e) { return []; } };
const ask = (o, who?, body = { pr: '7', why: 'Reviewed, green' }) => o.R.call('POST', '/merge', body, who);
const refusal = async (o, who, condition, status = 409) => {
  const r = await ask(o, who);
  assert.strictEqual(r.status, status, JSON.stringify(r.body));
  assert.strictEqual(r.body.condition, condition, JSON.stringify(r.body));
  assert.match(r.body.message, new RegExp('^Not merged, ' + condition + ': '));
  assert.strictEqual(merged(o).length, 0, 'nothing merged');
};

test('the Lead is refused with its switch off, with no review, and with a review that says fix', async (t) => {
  const o = await office(t);
  const off = await lead(o, false);
  const r = await ask(o, off.headers);
  assert.strictEqual(r.status, 403, JSON.stringify(r.body));
  assert.strictEqual(merged(o).length, 0);
  await o.R.call('POST', '/terminals/' + off.s.id + '/stop', {});
  const on = await lead(o, true);
  await refusal(o, on.headers, 'no-review');
  await verdict(o, 'fix');
  await refusal(o, on.headers, 'review-says-fix');
});

const recorded = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).t.merges; } catch (e) { return []; } };
const signalsFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'office-merges-')), 'rollback-signals.json');

test('with a merge verdict the route refuses each failing condition by name, then the Lead merges the checked head once', async (t) => {
  const file = signalsFile();
  t.after(() => removeDir(path.dirname(file)));
  const o = await office(t, { RELAY_ROLLBACK_SIGNALS_FILE: file });
  await verdict(o, 'merge');
  await told(o);
  const on = await lead(o, true);
  const base = { state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN };
  const conditions: [string, any][] = [
    ['ci-red', { statusCheckRollup: RED }],
    ['ci-pending', { statusCheckRollup: [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '' }] }],
    ['conflict', { mergeStateStatus: 'DIRTY' }],
    ['github-cannot-merge', { mergeStateStatus: 'BLOCKED' }],
    ['review-not-on-head', { headRefOid: '0'.repeat(40) }]
  ];
  for (const [condition, change] of conditions) {
    o.answer({ ...base, ...change });
    await refusal(o, on.headers, condition);
  }
  o.answer(base);
  assert.strictEqual((await ask(o, on.headers, { pr: '7', why: '' })).status, 400);
  assert.strictEqual((await ask(o, on.headers, { pr: '', why: 'x' })).status, 400);
  assert.strictEqual((await ask(o, on.headers, { pr: '99', why: 'x' })).status, 404);
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { autopilotMerges: 1 } })).status, 200);
  const r = await ask(o, on.headers, { pr: PR, why: 'Reviewed on the head, green' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.merged, true);
  assert.deepStrictEqual(merged(o), [PR + ' --merge --match-head-commit ' + o.head]);
  assert.deepStrictEqual(recorded(file).map((m) => [m.pr, m.number, m.repo, m.by]), [[PR, 7, 'acme/widgets', 'Lead']], 'the rollback signals know the room merged it');
  const task = (await o.tasks())[0];
  assert.ok(task.history.some((h) => h.type === 'note' && /at the request of the Lead: Reviewed on the head, green/.test(h.note)), JSON.stringify(task.history.slice(-3)));
  const ap = (await o.R.call('GET', '/autopilot')).body;
  assert.strictEqual(ap.mergedToday, 1);
  assert.ok(ap.notes.some((n) => /merged at the request of the Lead: Reviewed on the head, green/.test(n.text)));
  const second = await ask(o, on.headers);
  assert.strictEqual(second.status, 409, JSON.stringify(second.body));
  assert.strictEqual(second.body.condition, 'merges-a-day');
  assert.strictEqual(merged(o).length, 1, 'the second merge did not run');
});

test('a Dev\'s, a reviewer\'s and a PM\'s token get 403 from the route', async (t) => {
  const o = await office(t);
  const reviewer = await token(o.r);
  const worker = (await o.R.call('POST', '/terminals', { cwd: o.repo })).body;
  const pm = (await o.R.call('POST', '/terminals', { cwd: o.repo, role: 'pm' })).body;
  for (const who of [reviewer, await token(worker), await token(pm)]) {
    const r = await ask(o, who);
    assert.strictEqual(r.status, 403, JSON.stringify(r.body));
    assert.strictEqual(r.body.error, 'forbidden');
  }
  assert.strictEqual(merged(o).length, 0);
});

test('a protected file is refused for the Lead, and the person may merge it through the other checks', async (t) => {
  const file = signalsFile();
  t.after(() => removeDir(path.dirname(file)));
  const o = await office(t, { RELAY_ROLLBACK_SIGNALS_FILE: file });
  await verdict(o, 'merge');
  await told(o);
  o.answer({ state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN }, ['a.txt', 'CLAUDE.md']);
  const on = await lead(o, true);
  const r = await ask(o, on.headers);
  assert.strictEqual(r.status, 403, JSON.stringify(r.body));
  assert.strictEqual(r.body.condition, 'protected-file');
  assert.strictEqual(merged(o).length, 0);
  const person = await ask(o);
  assert.strictEqual(person.status, 200, JSON.stringify(person.body));
  assert.strictEqual(merged(o).length, 1);
  assert.deepStrictEqual(recorded(file), [], 'a merge by the person is never a rollback signal');
  assert.ok((await o.tasks())[0].history.some((h) => h.type === 'note' && /at the request of the person/.test(h.note)));
});

test('a PR Autopilot handed to the person is merged by the person, and refused to the Lead by name', async (t) => {
  const o = await office(t, {}, true);
  await verdict(o, 'merge');
  await until(async () => (await o.tasks())[0].state === 'waiting_on_you', 'Autopilot to hand the PR over');
  await o.R.call('POST', '/autopilot', { on: false });
  o.files = ['a.txt'];
  o.answer({ state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: RED });
  await ask(o);
  await until(async () => /office:dev|review/i.test(await o.R.screen(o.dev.id).catch(() => '')) && !(await o.tasks())[0].reviews.pending, 'the Dev to be told of the review');
  await o.say(o.dev, 'UserPromptSubmit');
  await o.say(o.dev, 'Stop');
  o.answer({ state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN });
  const on = await lead(o, true);
  await refusal(o, on.headers, 'handed-over');
  const person = await ask(o);
  assert.strictEqual(person.status, 200, JSON.stringify(person.body));
  assert.strictEqual(merged(o).length, 1);
  assert.ok((await o.tasks())[0].history.some((h) => h.type === 'note' && /at the request of the person/.test(h.note)));
});

test('the person is refused by name too', async (t) => {
  const o = await office(t);
  await verdict(o, 'merge');
  o.answer({ state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: RED });
  await refusal(o, undefined, 'ci-red');
});

test('the token rule: the Lead reaches the route only with its merge switch on, and the brief names ticket.ts merge-pr only then', () => {
  assert.strictEqual(tokenReaches({ lead: true, merge: true }, 'POST', '/merge'), true);
  assert.strictEqual(tokenReaches({ lead: true }, 'POST', '/merge'), false);
  assert.strictEqual(tokenReaches({ role: 'pm' }, 'POST', '/merge'), false);
  assert.strictEqual(tokenReaches({ role: 'reviewer', reviewOf: PR }, 'POST', '/merge'), false);
  assert.strictEqual(tokenReaches({ merge: true }, 'POST', '/merge'), false);
  assert.strictEqual(tokenReaches({ lead: true, merge: true }, 'GET', '/merge'), false);
  const line = 'Merge with ticket.ts merge-pr --why, not gh';
  assert.ok(leadBrief('/r/relay', { merge: true }).includes(line));
  assert.ok(!leadBrief('/r/relay', {}).includes('merge-pr'));
  assert.ok(!leadBrief('/r/relay', { autopilot: true, merge: true }).includes('merge-pr'));
});

test('two merge calls at once for one PR count the merge once and write one note', async (t) => {
  const o = await office(t);
  await verdict(o, 'merge');
  await told(o);
  const on = await lead(o, true);
  assert.strictEqual((await o.R.call('POST', '/settings', { values: { autopilotMerges: 5 } })).status, 200);
  const gate = path.join(o.ghDir, 'merge-gate');
  const base = { state: 'OPEN', headRefOid: o.head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN };
  writeAnswers(o.ghDir, JSON.stringify({ gateMerge: gate, prs: { [PR]: base }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': o.comments } }));
  const calls = [ask(o, on.headers, { pr: PR, why: 'Twice at once' }), ask(o, on.headers, { pr: PR, why: 'Twice at once' })];
  await until(() => merged(o).length === 2, 'both merges to be running before either is counted');
  fs.writeFileSync(gate, '');
  const both = await Promise.all(calls);
  assert.ok(both.some((r) => r.status === 200), JSON.stringify(both.map((r) => r.body)));
  const ap = (await o.R.call('GET', '/autopilot')).body;
  assert.strictEqual(ap.mergedToday, 1, 'counted once');
  assert.strictEqual(ap.notes.filter((n) => /merged at the request of the Lead: Twice at once/.test(n.text)).length, 1, 'one note');
});
