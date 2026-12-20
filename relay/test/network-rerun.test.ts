// A PR red only on a GitHub network failure gets one rerun by the relay, a chat line and a network-rerun jam. The same
// head red again, a real failure, and a network line next to a real failure are not rerun. Through a real relay with a
// fake `claude` and a fake `gh` (relay/network-rerun.ts, relay/network-rerun-plan.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');

const url = (n) => 'https://github.com/acme/widgets/pull/' + n;
const run = (n) => 'https://github.com/acme/widgets/actions/runs/' + n + '/job/1';
const failed = (name, id) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: run(id) });
const row = (text) => 'secrets\tRun actions/checkout@v4\t2026-12-18T10:00:00.0000000Z ' + text + '\n';
const NET = row('fatal: unable to access \'https://github.com/acme/widgets/\': Failed to connect to github.com port 443') + row('Recv failure: Connection reset by peer');
const REAL = '✖ a rule the code must keep (12.5ms)\n';

test('a PR red only on a GitHub network failure is rerun once per head', async (t) => {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ RELAY_WIP_LIMIT: '8', RELAY_REVIEW_GRACE_MS: '600000', RELAY_CHAT_POLL_SECONDS: '1', RELAY_PIPELINE_POLL_SECONDS: '1', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home);
  await R.call('POST', '/reviews', { auto: false });
  const logs = {};
  const answers = (prs) => writeAnswers(gh, JSON.stringify({ prs, logs }));
  const pr = (n, checks, head) => ({ [url(n)]: { state: 'OPEN', headRefOid: head.repeat(40), statusCheckRollup: checks } });
  const started = async (title, link) => {
    const ticket = (await R.call('POST', '/tickets', { title, body: 'Do it.', repo })).body.ticket;
    const task = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
    await R.hook({ session_id: task.owner.sessionId.slice(0, 12), hook_event_name: 'PostToolUse', tool_name: 'Bash', pr_url: link });
    await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.pr === link, 'the PR link');
  };
  const reruns = () => (fs.existsSync(path.join(gh, 'rerun.log')) ? fs.readFileSync(path.join(gh, 'rerun.log'), 'utf8').trim().split('\n') : []);
  const jamsOf = async () => (await R.call('GET', '/jams')).body.jams.filter((j) => j.kind === 'network-rerun');

  await started('Network PR', url(1));
  await started('Real failure PR', url(2));
  await started('Mixed PR', url(3));
  await started('Network PR, looked at last', url(4));
  logs['1'] = NET; logs['2'] = REAL; logs['3'] = NET + REAL; logs['4'] = NET;
  const all = (head1, head4) => Object.assign({}, pr(1, [failed('secrets', 1)], head1), pr(2, [failed('unit', 2)], 'b'), pr(3, [failed('secrets', 3)], 'c'), pr(4, [failed('secrets', 4)], head4));
  answers(all('a', 'e'));

  await until(() => reruns().length === 2, 'the reruns of the two network failures');
  assert.deepStrictEqual(reruns(), ['1 --failed -R acme/widgets', '4 --failed -R acme/widgets'], 'looked at in order, so the real failure and the mixed log were read before the last rerun and not rerun');
  const jam = (await until(async () => (await jamsOf())[0], 'the jam'));
  assert.deepStrictEqual([jam.pr, jam.by], [url(1), 'the relay']);

  answers(all('a', 'f'));
  await until(() => reruns().length === 3, 'the rerun of the new head of PR 4');
  assert.strictEqual(reruns()[2], '4 --failed -R acme/widgets', 'PR 1 stayed red on the same head and was not rerun again');
});
