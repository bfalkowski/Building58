// A red main that no fix reaches in time is reverted (relay/main-revert.ts), through a real relay, a real git repo with an origin,
// and a fake `gh`: one revert branch and PR and one Re-land ticket, none while the setting is off, and none a second time for
// the same break, also when a later run of it fails too.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
process.env.RELAY_MAIN_CI_POLL_SECONDS = '0';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert');
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');

const RUN = (n) => 'https://github.com/acme/widgets/actions/runs/' + n;
const TEST = 'the Lobby is the start, and Plain shows the cards';
const LOG = '✖ ' + TEST + ' (30001.2ms)\n    at relay/test/browser/lobby.test.js:40:3\n';
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
const run = (o?) => Object.assign({ databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'success', url: RUN(1), headSha: 'a'.repeat(40), event: 'push', createdAt: '2026-11-20T10:00:00Z' }, o);

async function room(t, settings?, env?, work = 'Do it.') {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-main-revert-'));
  const answers: Record<string, any> = { runs: [], logs: {} };
  const answer = (o) => { Object.assign(answers, o); writeAnswers(ghDir, JSON.stringify(answers)); };
  answer({});
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1', ...env });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  sh(repo, 'remote', 'add', 'origin', origin);
  sh(repo, 'push', '-q', 'origin', 'main');
  sh(repo, 'checkout', '-q', '-b', 'task/x');
  fs.writeFileSync(path.join(repo, 'bad.txt'), 'broken\n');
  sh(repo, 'add', 'bad.txt');
  sh(repo, 'commit', '-qm', 'break the lobby');
  sh(repo, 'checkout', '-q', 'main');
  sh(repo, 'merge', '--no-ff', '-m', 'Merge pull request #7 from acme/task/x\n\n1256: Add the lobby cards', 'task/x');
  sh(repo, 'push', '-q', 'origin', 'main');
  const sha = sh(repo, 'rev-parse', 'HEAD');
  const failed = (id, at) => run({ databaseId: id, conclusion: 'failure', url: RUN(id), headSha: sha, createdAt: at });
  answer({ logs: { 42: LOG }, jobs: { 42: JSON.stringify({ jobs: [{ name: 'pipeline', conclusion: 'failure' }, { name: 'lint', conclusion: 'success' }] }) },
    api: { ['repos/acme/widgets/commits/' + sha]: { commit: { message: 'Merge pull request #7 from acme/task/x\n\n1256: Add the lobby cards' }, parents: [{}, {}], files: [{ filename: 'bad.txt' }] } },
    runs: [failed(42, '2026-11-20T11:00:00Z'), run()] });
  if (settings) assert.strictEqual((await R.call('POST', '/settings', { values: settings })).status, 200);
  await R.call('POST', '/tickets', { title: 'Next work', body: work, repo });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  const created = () => { const f = path.join(ghDir, 'created.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n---\n').filter(Boolean) : []; };
  const asked = () => !fs.existsSync(path.join(ghDir, 'calls.log')) ? 0 : fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8').split('\n').filter((l) => l.startsWith('api repos/acme/widgets/commits/')).length;
  const tickets = async () => (await R.call('GET', '/tickets')).body.tickets;
  return { R, answer, repo, origin, sha, failed, created, asked, tickets, ghDir };
}

test('main red past the wait with no fix: one revert PR and one Re-land ticket, and a second check opens no second', async (t) => {
  const { R, answer, origin, sha, failed, created, asked, tickets } = await room(t, { revertRedMain: true });
  const relanding = await until(async () => (await tickets()).find((x) => x.title === 'Re-land 1256: Add the lobby cards'), 'the Re-land ticket');
  assert.deepStrictEqual([relanding.priority, relanding.kind], ['high', 'bug']);
  for (const s of [TEST, RUN(42), 'pull/101', '#7']) assert.ok(relanding.body.includes(s), s);
  assert.strictEqual(created().length, 1);
  const [args, ...body] = created()[0].split('\n');
  assert.ok(args.includes('--head revert-7-42') && args.includes('--base main') && args.includes('--repo acme/widgets'), args);
  assert.ok(args.includes('Revert PR #7: 1256: Add the lobby cards'), args);
  const text = body.join('\n');
  for (const s of [RUN(42), RUN(1), 'pipeline', '#7', sha]) assert.ok(text.includes(s), s + '\n' + text);
  assert.ok(!text.includes('lint'), 'only the failing checks');
  assert.strictEqual(sh(origin, 'ls-tree', '--name-only', 'revert-7-42').includes('bad.txt'), false, 'the branch undoes the merge');
  assert.strictEqual(sh(origin, 'rev-parse', 'main'), sha, 'main is not touched');
  assert.strictEqual((await tickets()).filter((x) => x.title.startsWith('Re-land')).length, 1);

  const items = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'main-fix');
  assert.strictEqual(items.length, 1, 'Needs you says so once');
  assert.ok(/the relay opened .*a revert of PR #7/.test(items[0].line), items[0].line);

  const before = asked();
  answer({ runs: [failed(43, '2026-11-20T12:00:00Z'), failed(42, '2026-11-20T11:00:00Z'), run()] });
  await until(() => asked() > before, 'a look at the later red run');
  assert.strictEqual(created().length, 1, 'the same break is not reverted twice');
  assert.strictEqual((await tickets()).filter((x) => x.title.startsWith('Re-land')).length, 1);
});

test('the setting is off by default: a red main is looked at and nothing is reverted', async (t) => {
  const { created, asked, ghDir } = await room(t);
  await until(() => fs.existsSync(path.join(ghDir, 'rerun.log')), 'the one rerun of the red run');
  assert.strictEqual(created().length, 0);
  assert.strictEqual(asked(), 0);
});

test('a merge that changes a workflow file is left to the person: no revert, one line on the chat board', async (t) => {
  const { R, answer, sha, created, asked } = await room(t);
  answer({ api: { ['repos/acme/widgets/commits/' + sha]: { commit: { message: 'Merge pull request #7 from acme/task/x\n\n1256: Add the lobby cards' }, parents: [{}, {}], files: [{ filename: '.github/workflows/ci.yml' }] } } });
  assert.strictEqual((await R.call('POST', '/settings', { values: { revertRedMain: true } })).status, 200);
  const line = await until(async () => ((await R.call('GET', '/chat/office')).body.posts || []).map((m) => m.text).find((x) => /workflows\/ci\.yml/.test(x || '')), 'the chat line');
  assert.ok(/The relay opened no revert/.test(line), line);
  const before = asked();
  answer({ runs: [run({ databaseId: 43, conclusion: 'failure', url: RUN(43), headSha: sha, createdAt: '2026-11-20T12:00:00Z' }), run({ databaseId: 42, conclusion: 'failure', url: RUN(42), headSha: sha, createdAt: '2026-11-20T11:00:00Z' }), run()] });
  await until(() => asked() > before, 'a look at the later red run');
  assert.strictEqual(created().length, 0);
  assert.strictEqual(((await R.call('GET', '/chat/office')).body.posts || []).filter((m) => /workflows\/ci\.yml/.test(m.text || '')).length, 1, 'told once');
});

test('1627: a record a restart finds still started, with no PR, is told to the person once and is not reverted again', async (t) => {
  const seed = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'office-main-revert-seed-')), 'main-revert.json');
  t.after(() => removeDir(path.dirname(seed)));
  const channel = 't';
  fs.writeFileSync(seed, JSON.stringify({ [channel + '\n' + 'f'.repeat(40)]: { channel, culprit: { sha: 'f'.repeat(40), pr: '7', title: 'x', parents: 2, at: '2026-11-20T11:00:00Z' }, started: true, at: '2026-11-20T11:30:00Z' } }));
  const { R } = await room(t, { revertRedMain: true }, { RELAY_MAIN_REVERT_FILE: seed });
  const line = await until(async () => ((await R.call('GET', '/chat/office')).body.posts || []).map((m) => m.text).find((x) => /stopped while it opened a revert of PR #7/.test(x || '')), 'the chat line');
  assert.ok(/left to the person/.test(line), line);
  const kept = JSON.parse(fs.readFileSync(seed, 'utf8'));
  const rec = kept[channel + '\n' + 'f'.repeat(40)];
  assert.ok(rec.skipped && !rec.started, JSON.stringify(rec));
  assert.strictEqual(((await R.call('GET', '/chat/office')).body.posts || []).filter((m) => /stopped while it opened a revert/.test(m.text || '')).length, 1, 'told once');
});

test('an open PR of the ticket that fixes the red, with a green pipeline, stops the revert, and one with a red pipeline does not', async (t) => {
  const { R, answer, failed, created, asked, tickets } = await room(t, undefined, { RELAY_GH_FRESH_MS: '0' }, 'Fix the red runs ' + [42, 43, 44].map(RUN).join(' ') + '.');
  const FIX = 'https://github.com/acme/widgets/pull/9';
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task of the fixing ticket');
  const dev = (await R.call('GET', '/terminals')).body.terminals.find((y) => y.id === x.worker.terminal);
  const rollup = (conclusion) => [{ name: 'pipeline', status: 'COMPLETED', conclusion }];
  const pr = (conclusion) => answer({ prs: { [FIX]: { state: 'OPEN', headRefOid: 'c'.repeat(40), mergeStateStatus: 'CLEAN', statusCheckRollup: rollup(conclusion) } } });
  pr('SUCCESS');
  await R.hook({ hook_event_name: 'PostToolUse', session_id: dev.sessionId.slice(0, 12), pr_url: FIX, cwd: x.worktree });
  await until(async () => (await R.call('GET', '/tasks')).body.tasks[0].pr === FIX, 'the task to hold the PR');
  await until(async () => ((await R.call('GET', '/autopilot')).body.prs || []).some((x) => x.pr === FIX), 'Autopilot to have read the fix PR');
  assert.strictEqual((await R.call('POST', '/settings', { values: { revertRedMain: true } })).status, 200);
  await until(() => asked() > 0, 'the first look at the red run');
  const before = asked();
  answer({ runs: [failed(43, '2026-11-20T12:00:00Z'), failed(42, '2026-11-20T11:00:00Z'), run()] });
  await until(() => asked() > before, 'a look at the later red run, which comes after the first look ended');
  assert.strictEqual(created().length, 0, 'a green fix PR is open, so nothing is reverted');
  assert.ok(!(await tickets()).some((y) => y.title.startsWith('Re-land')));

  pr('FAILURE');
  answer({ runs: [failed(44, '2026-11-20T13:00:00Z'), failed(43, '2026-11-20T12:00:00Z'), failed(42, '2026-11-20T11:00:00Z'), run()] });
  await until(() => created().length === 1, 'the revert, once the fix PR is red');
  assert.match(created()[0].split('\n')[0], /--head revert-7-4[34] /);
});

test('an open PR with a green pipeline whose ticket does not name the red does not stop the revert', async (t) => {
  const { R, answer, created } = await room(t, undefined, { RELAY_GH_FRESH_MS: '0' });
  const FIX = 'https://github.com/acme/widgets/pull/9';
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task of the other ticket');
  const dev = (await R.call('GET', '/terminals')).body.terminals.find((y) => y.id === x.worker.terminal);
  answer({ prs: { [FIX]: { state: 'OPEN', headRefOid: 'c'.repeat(40), mergeStateStatus: 'CLEAN', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] } } });
  await R.hook({ hook_event_name: 'PostToolUse', session_id: dev.sessionId.slice(0, 12), pr_url: FIX, cwd: x.worktree });
  await until(async () => ((await R.call('GET', '/autopilot')).body.prs || []).some((y) => y.pr === FIX), 'Autopilot to have read the PR');
  assert.strictEqual((await R.call('POST', '/settings', { values: { revertRedMain: true } })).status, 200);
  await until(() => created().length === 1, 'the revert, as the open PR does not fix the red');
});
