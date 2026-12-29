// 2361: a task handed to the person for red CI (ci-red) whose Dev ends before it pushes is given back, and Autopilot brings the Dev back for the failed check.
// In a real relay with a fake gh, three tasks wait in Waiting on you for red CI at the head of a merge review. One Dev ends by itself (A), one keeps running (B),
// one is stopped by the person (C). A leaves Waiting on you and its Dev is brought back; B and C stay. A Dev that keeps ending is brought back twice more, then the
// task goes to the person as dev-gone and stays there (no going back and forth).
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const prOf = (n) => 'https://github.com/acme/widgets/pull/' + n;

async function office(t) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '600000', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '1', RELAY_WIP_LIMIT: '3', RELAY_AUTOPILOT_AT_ONCE: '3' }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const ids = ['A', 'B', 'C'];
  const answers: any = { prs: {}, api: {} };
  const out = [];
  for (const [i, name] of ids.entries()) {
    const id = (await R.call('POST', '/tickets', { title: 'Red ' + name, repo })).body.ticket.id;
    await R.call('POST', '/autopilot', { on: true, only: [id] });
    const n = 7 + i, x = await until(async () => (await tasks()).find((y) => y.ticket === id && y.worker), 'task ' + id), wt = x.worktree;
    const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
    await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
    await say(dev, 'UserPromptSubmit');
    await until(async () => (await tasks()).find((y) => y.id === x.id).history.some((h) => h.type === 'briefed'), 'the brief to land');
    fs.writeFileSync(path.join(wt, 'a' + i + '.txt'), 'change\n');
    sh(wt, 'add', '.'); sh(wt, 'commit', '-qm', 'change');
    pushHead(wt, origin, n); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
    answers.prs[prOf(n)] = { state: 'OPEN', headRefOid: sh(wt, 'rev-parse', 'HEAD'), mergeStateStatus: 'CLEAN', statusCheckRollup: [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '' }] };
    answers.api['repos/acme/widgets/pulls/' + n + '/files'] = [{ filename: 'a' + i + '.txt' }];
    answers.api['repos/acme/widgets/issues/' + n + '/comments'] = [];
    writeAnswers(ghDir, JSON.stringify(answers));
    await say(dev, 'PostToolUse', { pr_url: prOf(n), cwd: wt });
    await say(dev, 'Stop');
    const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === prOf(n)), 'a reviewer for ' + n);
    await say(r, 'UserPromptSubmit');
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
    await say(r, 'UserPromptSubmit');
    await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: n, repo: 'acme/widgets', kind: 'comment', url: prOf(n) + '#issuecomment-' + (100 + i) } });
    await say(r, 'Stop');
    await until(async () => !(await terminals()).some((y) => y.id === r.id), 'the reviewer to end');
    answers.prs[prOf(n)].statusCheckRollup = RED;
    writeAnswers(ghDir, JSON.stringify(answers));
    out.push({ id: x.id, ticket: id, n, dev });
  }
  const state = async (k) => (await tasks()).find((y) => y.id === k.id);
  for (const k of out) await until(async () => (await state(k)).state === 'waiting_on_you', 'task ' + k.ticket + ' handed over');
  const workerOf = async (k) => { const w = ((await state(k)).worker || {}).terminal; return (await terminals()).find((y) => y.id === w); };
  const end = async (k) => { const cur = await workerOf(k); await R.call('POST', '/terminals/' + cur.id + '/input', { data: '/exit\r' }); await until(async () => !(await terminals()).some((y) => y.id === cur.id), 'the Dev to end'); return cur; };
  const resumes = async (k) => (await state(k)).history.filter((h) => h.type === 'resumed' && h.by === 'Autopilot').length;
  const notes = async () => (await R.call('GET', '/autopilot')).body.notes.map((x) => x.text);
  return { R, out, state, workerOf, end, resumes, notes, terminals };
}

test('2361: a red-CI hand-over whose Dev ended is given back and the Dev is brought back once; one whose Dev runs, or that the person stopped, stays', async (t) => {
  const o = await office(t);
  const [a, b, c] = o.out;
  const first = await o.end(a);
  const person = await o.workerOf(c);
  await o.R.call('POST', '/terminals/' + person.id + '/stop', {});
  await until(async () => !(await o.terminals()).some((y) => y.id === person.id), 'the person\'s stop');
  const back = await until(async () => { const y = await o.state(a); return y.state !== 'waiting_on_you' && (await o.workerOf(a)) && (await o.workerOf(a)).id !== first.id && y; }, 'the Dev of A back');
  assert.strictEqual(await o.resumes(a), 1);
  assert.ok(back.history.some((h) => h.type === 'moved' && h.from === 'waiting_on_you' && /CI is red on \w{7} and its Dev is not running/.test(h.note || '')), JSON.stringify(back.history));
  await o.R.settled('tick:autopilot', { fresh: true });
  await o.R.settled('tick:autopilot', { fresh: true });
  assert.strictEqual(await o.resumes(a), 1, 'brought back once for that commit');
  for (const k of [b, c]) { assert.strictEqual((await o.state(k)).state, 'waiting_on_you', k.ticket); assert.strictEqual(await o.resumes(k), 0, k.ticket); }
  assert.ok((await o.workerOf(b)), 'the Dev of B runs');
});

test('2361: a Dev that ends again after its last restart goes to the person as dev-gone, and the task stays there', async (t) => {
  const o = await office(t);
  const [a] = o.out;
  for (let i = 0; i < 3; i++) {
    const cur = await o.end(a);
    await until(async () => { const w = await o.workerOf(a); return w && w.id !== cur.id && (await o.state(a)).state !== 'waiting_on_you'; }, 'the Dev back, time ' + (i + 1));
  }
  assert.strictEqual(await o.resumes(a), 3);
  await o.end(a);
  const handed = await until(async () => { const y = await o.state(a); return y.state === 'waiting_on_you' && y.history.filter((h) => h.type === 'moved').pop().note.includes('brought back 2 times') && y; }, 'the task to go to the person');
  assert.match(handed.history.filter((h) => h.type === 'moved').pop().note, /Its Dev was brought back 2 times and is not running again/);
  const moves = (await o.state(a)).history.filter((h) => h.type === 'moved').length;
  await o.R.settled('tick:autopilot', { fresh: true });
  await o.R.settled('tick:autopilot', { fresh: true });
  assert.strictEqual((await o.state(a)).state, 'waiting_on_you', 'no going back and forth');
  assert.strictEqual((await o.state(a)).history.filter((h) => h.type === 'moved').length, moves);
  const saved = JSON.parse(fs.readFileSync(path.join(o.R.home, '.office-world', 'autopilot.json'), 'utf8'));
  const recs = Object.values<any>(Object.values<any>(saved)[0].prs);
  assert.ok(recs.some((r) => r.handedReason === 'dev-gone'), JSON.stringify(recs.map((r) => r.handedReason)));
});
