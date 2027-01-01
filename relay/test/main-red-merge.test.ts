// While main is red, Autopilot merges into it only the PR whose ticket fixes the red, or a PR whose checks all started after the
// red run started and passed (relay/main-red-plan.ts mergeGate). Other PRs with a merge verdict wait with a line that says so, and
// merge once main is green. Pure parts on made-up data, then through a real relay with a fake `claude` and a fake `gh`.
import { pageScript } from '../page-script.ts';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
process.env.RELAY_MAIN_CI_POLL_SECONDS = '0';
const { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } = await import('./helpers.ts');
const { prBrief } = pageScript('reviews.js');
const plan = await import('../main-red-plan.ts');
const autopilot = await import('../autopilot-plan.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const RUN = 'https://github.com/acme/widgets/actions/runs/42';
const TEST = 'the Lobby is the start';
const LOG = '✖ ' + TEST + ' (30001.2ms)\n    at relay/test/browser/lobby.test.js:40:3\n';
const RED_AT = '2026-12-06T10:33:00Z';
const red = { tests: { names: [TEST], files: [] }, url: RUN, workflow: 'CI', at: RED_AT, branch: 'main' };
const check = (startedAt, conclusion?) => ({ name: 'pipeline', status: 'COMPLETED', conclusion: conclusion || 'SUCCESS', startedAt, completedAt: startedAt });
const OLD = [check('2026-12-06T09:00:00Z')], NEW = [check('2026-12-06T11:00:00Z')];

test('a PR waits while main is red unless its ticket fixes it or its checks passed after the red run started', () => {
  const line = 'Waiting: main is red (' + TEST + '), only its fix merges';
  assert.strictEqual(plan.mergeGate(red, false, OLD), line, 'checks that passed before the red run say nothing about it');
  assert.strictEqual(plan.mergeGate(red, true, OLD), null, 'the fix merges');
  assert.strictEqual(plan.mergeGate(red, false, NEW), null, 'checks that started after the red run and passed');
  assert.strictEqual(plan.mergeGate(red, false, [check('2026-12-06T11:00:00Z', 'FAILURE')]), line, 'a failed check is not a pass');
  assert.strictEqual(plan.mergeGate(red, false, [...NEW, check('2026-12-06T09:00:00Z', 'SUCCESS')].map((c, i) => (i ? { ...c, name: 'lint' } : c))), line, 'one check older than the red run is enough to wait');
  assert.strictEqual(plan.mergeGate(red, false, []), line);
  assert.strictEqual(plan.mergeGate(Object.assign({}, red, { at: '' }), false, NEW), line, 'a red with no start time cannot be passed after');
  assert.strictEqual(plan.mergeGate(null, false, OLD), null, 'a green main holds nothing');
  assert.strictEqual(plan.mergeGate(Object.assign({}, red, { tests: { names: [], files: [] } }), false, OLD), 'Waiting: main is red (CI), only its fix merges');
});

test('a PR waits only on the person\'s merge when it is handed over for a protected file with a posted merge verdict, and not when any one of those is off', () => {
  const on = { state: 'waiting_on_you', merged: false, reason: 'protected-file', verdict: { kind: 'merge', posted: 'https://x#1' } };
  assert.strictEqual(autopilot.waitsOnMerge(on), true);
  assert.strictEqual(autopilot.waitsOnMerge({ ...on, state: 'building' }), false);
  assert.strictEqual(autopilot.waitsOnMerge({ ...on, merged: true }), false);
  assert.strictEqual(autopilot.waitsOnMerge({ ...on, reason: 'rounds' }), false);
  assert.strictEqual(autopilot.waitsOnMerge({ ...on, reason: null }), false);
  assert.strictEqual(autopilot.waitsOnMerge({ ...on, verdict: { kind: 'merge', posted: null } }), false);
  assert.strictEqual(autopilot.waitsOnMerge({ ...on, verdict: { kind: 'changes', posted: 'https://x#1' } }), false);
  assert.strictEqual(autopilot.waitsOnMerge({ ...on, verdict: null }), false);
});

test('Autopilot looks at PRs in the Board order of their tickets, the ones owed a Dev first', () => {
  const t = (id, extra) => Object.assign({ id, status: 'started', priority: 'normal', rank: 0 }, extra);
  const tickets = [t('1', { rank: 3 }), t('2', { rank: 1 }), t('3', { priority: 'high', rank: 9 })];
  const list = [{ ticket: '1' }, { ticket: '2' }, { ticket: '3' }, { ticket: null }, { ticket: '9' }];
  const none = () => Infinity;
  assert.deepStrictEqual(autopilot.lookOrder(list, tickets, none).map((x) => x.ticket), ['3', '2', '1', null, '9']);
  assert.deepStrictEqual(autopilot.lookOrder(list, tickets, (x) => (x.ticket === '1' ? 5 : Infinity)).map((x) => x.ticket), ['1', '3', '2', null, '9']);
  assert.deepStrictEqual(autopilot.lookOrder(list, [], none).map((x) => x.ticket), ['1', '2', '3', null, '9'], 'with no tickets the order is as it was');
});

async function room(t, body, env?) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-main-red-merge-'));
  const gh = path.join(ghDir, 'gh'), gate = path.join(ghDir, 'run-list.gate'), holdRunList = path.join(ghDir, 'hold-run-list');
  fs.writeFileSync(gh, '#!/usr/bin/env bun\nimport fs from \'fs\';\nimport { execFileSync } from \'child_process\';\nconst a = process.argv.slice(2);\n' +
    'if (a[0] === \'run\' && a[1] === \'list\' && fs.existsSync(' + JSON.stringify(holdRunList) + ')) fs.appendFileSync(' + JSON.stringify(path.join(ghDir, 'calls.log')) + ', a.join(\' \') + \'\\n\');\n' +
    'while (a[0] === \'run\' && a[1] === \'list\' && fs.existsSync(' + JSON.stringify(holdRunList) + ') && !fs.existsSync(' + JSON.stringify(gate) + ') && fs.existsSync(' + JSON.stringify(ghDir) + ')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);\n' +
    'try { execFileSync(' + JSON.stringify(path.join(import.meta.dirname, 'fake-gh.ts')) + ', a, { stdio: \'inherit\' }); } catch (e) { process.exit(e.status || 1); }\n', { mode: 0o755 });
  const R = await relay({ GH_CMD: gh, FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_GH_FRESH_MS: '0', ...env });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const log = (n) => { try { return fs.readFileSync(path.join(ghDir, n), 'utf8'); } catch (e) { return ''; } };
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const run = (conclusion, id, at) => ({ databaseId: id, workflowName: 'CI', status: 'completed', conclusion, url: 'https://github.com/acme/widgets/actions/runs/' + id, headSha: 'b'.repeat(40), event: 'push', createdAt: at });
  const RED_RUN = run('failure', 42, RED_AT), GREEN_RUN = run('success', 43, '2026-12-06T12:00:00Z');
  const ticket = (await R.call('POST', '/tickets', Object.assign({ title: 'Make a.txt say hello', repo }, body))).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task'), wt = x.worktree;
  const dev = (await R.call('GET', '/terminals')).body.terminals.find((y) => y.id === x.worker.terminal);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'hello\n');
  sh(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'hello');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  const answer = (runs, rollup, body?) => writeAnswers(ghDir, JSON.stringify({ runs, logs: { 42: LOG }, prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', ...(body === undefined ? {} : { body }), statusCheckRollup: rollup } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
  answer([RED_RUN], OLD);
  await until(async () => (await R.call('GET', '/needs-you')).body.items.some((i) => /^main/.test(i.kind)), 'the relay to see main red');
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'UserPromptSubmit');
  const r = (await R.call('POST', '/checkouts', { from: wt, pr: PR, prompt: prBrief(PR) })).body;
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r, 'Stop');
  await say(dev, 'Stop');
  return { R, answer, ap, log, RED_RUN, GREEN_RUN, holdRunList, gate };
}

test('main red: a merge verdict on an unrelated PR waits, then merges when main is green', async (t) => {
  const { answer, ap, log, RED_RUN, GREEN_RUN } = await room(t, {});
  const waiting = await until(async () => (await ap()).prs.map((p) => p.why).find((w) => /^Waiting: main is red/.test(w || '')), 'the waiting line').catch(async (e) => { throw new Error(e.message + JSON.stringify(await ap())); });
  assert.strictEqual(waiting, 'Waiting: main is red (' + TEST + '), only its fix merges');
  assert.strictEqual(log('merged.log'), '', 'nothing merged while main is red');
  answer([GREEN_RUN, RED_RUN], OLD);
  await until(() => log('merged.log'), 'the merge once main is green');
});

test('main red: the PR of the ticket that fixes it merges', async (t) => {
  const { ap, log } = await room(t, { kind: 'bug', body: 'The test "' + TEST + '" fails on main.' });
  await until(() => log('merged.log'), 'the fix PR to merge while main is red');
  assert.ok(!(await ap()).prs.some((p) => /^Waiting: main is red/.test(p.why || '')));
});

test('main red: a PR whose checks passed after the red run started merges', async (t) => {
  const { answer, log, RED_RUN } = await room(t, {});
  answer([RED_RUN], NEW);
  await until(() => log('merged.log'), 'the merge on checks newer than the red run');
});

const STALL = 3000;
const stateOf = async (R) => (await R.call('GET', '/tasks')).body.tasks[0].state;
const MANY_LOOKS = 40;

test('main red: a PR that waits only on the red main is not handed over as stalled, past the stall time', async (t) => {
  const { R, ap, log } = await room(t, {}, { RELAY_AUTOPILOT_STALL_MS: String(STALL) });
  await until(async () => (await ap()).prs.some((p) => /^Waiting: main is red/.test(p.why || '')), 'the waiting line');
  const looks = () => log('calls.log').split('\n').filter((l) => /^pr view/.test(l)).length;
  const before = looks();
  await until(() => looks() >= before + MANY_LOOKS, 'many looks at the PR, each one a chance to hand it over');
  assert.notStrictEqual(await stateOf(R), 'waiting_on_you');
  assert.ok((await ap()).prs.some((p) => /^Waiting: main is red/.test(p.why || '')), 'it still waits for main');
});

test('main red: a PR waiting on the red main keeps its waiting line while a look asks GitHub about main', async (t) => {
  const { ap, log, holdRunList, gate } = await room(t, {});
  await until(async () => (await ap()).prs.some((p) => /^Waiting: main is red/.test(p.why || '')), 'the waiting line');
  t.after(() => { if (fs.existsSync(path.dirname(gate))) fs.writeFileSync(gate, ''); });
  fs.writeFileSync(holdRunList, '');
  const calls = () => log('calls.log').split('\n');
  const heldAt = () => calls().findIndex((l, i) => /^run list/.test(l) && i >= before);
  const before = calls().length;
  await until(() => heldAt() >= 0, 'a look at main held at GitHub');
  const isFiles = (l) => /pulls\/7\/files/.test(l);
  const lookIsHeld = () => {
    const at = heldAt(), all = calls();
    if (all.slice(at).some(isFiles)) return true;
    const view = all.slice(0, at).map((l, i) => (/^pr view/.test(l) ? i : -1)).filter((i) => i >= 0).pop();
    return view !== undefined && all.slice(view, at).some(isFiles);
  };
  await until(lookIsHeld, 'a look at the PR that waits for main');
  for (let i = 0; i < 3; i++) assert.match((await ap()).prs[0].why, /^Waiting: main is red/, 'the line holds while the look waits for GitHub');
});

test('main red: a PR that waits on something else for the stall time is still handed over', async (t) => {
  const { R, answer, ap, GREEN_RUN } = await room(t, {}, { RELAY_AUTOPILOT_STALL_MS: String(STALL) });
  await until(async () => (await ap()).prs.some((p) => /^Waiting: main is red/.test(p.why || '')), 'the waiting line');
  answer([GREEN_RUN], OLD, 'short');
  await until(async () => (await stateOf(R)) === 'waiting_on_you', 'the hand-over').catch(async (e) => { throw new Error(e.message + JSON.stringify((await ap()).prs.map((p) => [p.act, p.why])) + (await stateOf(R))); });
});
