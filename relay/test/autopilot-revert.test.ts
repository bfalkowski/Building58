// Autopilot reviews and merges the revert PR of a red main (relay/autopilot.ts lookAtRevert, relay/main-revert.ts), through a real
// relay, a real git repo with an origin and a fake `gh` and `claude`. The revert PR has no task and no Dev: its review starts by
// itself, and it merges while main is red when its pipeline is green and the review says merge. A red pipeline, a review that
// says fix are not merged and are told to the person. A revert PR that changes a protected file is covered in main-revert-plan.test.ts.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const RUN = (n) => 'https://github.com/acme/widgets/actions/runs/' + n;
const REVERT = 'https://github.com/acme/widgets/pull/101';
const PASS = [{ __typename: 'CheckRun', name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const FAIL = [{ __typename: 'CheckRun', name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
const run = (o?) => Object.assign({ databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'success', url: RUN(1), headSha: 'a'.repeat(40), event: 'push', createdAt: '2026-11-20T10:00:00Z' }, o);

async function room(t) {
  const changed = 'bad.txt';
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-revert-merge-'));
  const answers: Record<string, any> = {};
  const answer = (o) => { Object.assign(answers, o); writeAnswers(ghDir, JSON.stringify(answers)); };
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1' });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  sh(repo, 'config', 'url.' + origin + '.insteadOf', 'https://github.com/acme/widgets.git');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', 'origin', 'main');
  sh(repo, 'checkout', '-q', '-b', 'task/x');
  fs.mkdirSync(path.dirname(path.join(repo, changed)), { recursive: true });
  fs.writeFileSync(path.join(repo, changed), 'broken\n');
  sh(repo, 'add', changed);
  sh(repo, 'commit', '-qm', 'break the lobby');
  sh(repo, 'checkout', '-q', 'main');
  const message = 'Merge pull request #7 from acme/task/x\n\n1256: Add the lobby cards';
  sh(repo, 'merge', '--no-ff', '-m', message, 'task/x');
  sh(repo, 'push', '-q', 'origin', 'main');
  const sha = sh(repo, 'rev-parse', 'HEAD');
  answer({ logs: { 42: '✖ the Lobby is the start (30001.2ms)\n    at relay/test/browser/lobby.test.js:40:3\n' }, jobs: { 42: JSON.stringify({ jobs: [{ name: 'pipeline', conclusion: 'failure' }] }) },
    api: { ['repos/acme/widgets/commits/' + sha]: { commit: { message }, parents: [{}, {}], files: [{ filename: changed }] }, 'repos/acme/widgets/pulls/101/files': [{ filename: 'bad.txt' }] },
    runs: [run({ databaseId: 42, conclusion: 'failure', url: RUN(42), headSha: sha, createdAt: '2026-11-20T11:00:00Z' }), run()] });
  assert.strictEqual((await R.call('POST', '/settings', { values: { revertRedMain: true } })).status, 200);
  await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  const merged = () => { try { return fs.readFileSync(path.join(ghDir, 'merged.log'), 'utf8'); } catch (e) { return ''; } };
  const opened = async () => {
    await until(() => fs.existsSync(path.join(ghDir, 'created.log')), 'the revert PR')
      .catch((e) => { throw new Error(e.message + '. The relay said:\n' + R.output()); });
    const head = sh(origin, 'rev-parse', 'revert-7-42');
    sh(origin, 'update-ref', 'refs/pull/101/head', head);
    return head;
  };
  const view = (head, rollup) => answer({ prs: { [REVERT]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: rollup, body: 'Revert of PR 7, the merge that turned main red. '.repeat(4) } } });
  const reviewer = async () => until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.role === 'reviewer' && x.pr === REVERT), 'the reviewer of the revert PR');
  const say = async (kind) => {
    const r = await reviewer();
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind }, token)).status, 200);
    const hook = (extra) => R.hook(Object.assign({ session_id: r.sessionId.slice(0, 12) }, extra));
    await hook({ hook_event_name: 'UserPromptSubmit' });
    await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', posted: { pr: 101, repo: 'acme/widgets', kind: 'comment', url: REVERT + '#issuecomment-1' } });
    await hook({ hook_event_name: 'Stop' });
  };
  const told = async () => ((await R.call('GET', '/autopilot')).body.notes || []).map((n) => n.text).find((x) => x.includes('The revert PR #101')) || '';
  return { R, merged, opened, view, say, told };
}

test('a revert PR with a green pipeline and a review that says merge is merged while main is red', async (t) => {
  const { merged, opened, view, say } = await room(t);
  const head = await opened();
  view(head, PASS);
  await say('merge');
  await until(() => merged().includes(REVERT + ' --merge --match-head-commit ' + head), 'the merge of the revert PR');
});

test('a revert PR with a red pipeline is not merged, and the person is told', async (t) => {
  const { merged, opened, view, say, told } = await room(t);
  const head = await opened();
  view(head, FAIL);
  await say('merge');
  await until(async () => /CI failed on the reviewed commit/.test(await told()), 'the line that CI failed');
  assert.strictEqual(merged(), '');
});

test('a revert PR whose review says fix is not merged, and the person is told', async (t) => {
  const { merged, opened, view, say, told } = await room(t);
  const head = await opened();
  view(head, PASS);
  await say('fix');
  await until(async () => /asks for fixes/.test(await told()), 'the line that the review asks for fixes');
  assert.strictEqual(merged(), '');
});
