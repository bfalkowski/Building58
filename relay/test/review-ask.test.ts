// The person asks for a review of any open PR of a repo the room has a clone of (POST /reviews/start, ticket 1256),
// with no task or session owning the PR. It is the first review: held for a green pipeline and a free desk, counted
// once, with the same prompt a task's PR gets. Refused: a repo with no clone, a PR under review, a PR reviewed
// already, a closed PR, a link that is no PR, and any session's token. Through a real relay with a fake `claude`
// and a fake `gh`.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const url = (n, repo = 'widgets') => 'https://github.com/acme/' + repo + '/pull/' + n;
const PASSED = { __typename: 'CheckRun', name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' };
const LAST = 'judge it by its description alone.';
const RUNNING = { __typename: 'CheckRun', name: 'pipeline', status: 'IN_PROGRESS', conclusion: null };

test('the person starts a review of a PR no task owns, and the relay refuses what it should', async (t) => {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ RELAY_PIPELINE_POLL_SECONDS: '1', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
  git(R.home, 'init', '-q', '--bare', origin);
  git(repo, 'config', 'url.' + origin + '.insteadOf', 'https://github.com/acme/widgets.git');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  const head = git(repo, 'rev-parse', 'HEAD');
  assert.strictEqual((await R.call('POST', '/tickets', { title: 'Names the clone', repo })).status, 201);
  for (const n of [10, 11, 12, 13]) git(repo, 'push', '-q', origin, 'HEAD:refs/pull/' + n + '/head');
  const view = (n, checks, state = 'OPEN') => ({ [url(n)]: { state, headRefOid: head, statusCheckRollup: checks } });
  const answers = (prs) => writeAnswers(gh, JSON.stringify({ prs }));
  const start = (pr, who?) => R.call('POST', '/reviews/start', { pr }, who);
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const reviewersOf = async (pr) => (await terminals()).filter((x) => x.role === 'reviewer' && x.pr === pr);
  const record = async (pr) => (await R.call('GET', '/reviews')).body.prs.find((p) => p.pr === pr);
  const normal = (text, n) => text.split(url(n)).join('PR').split('#' + n).join('#N');

  await t.test('a repo the room has no clone of, a closed PR, an unknown PR and a bad link are refused', async () => {
    answers({ ...view(10, [PASSED], 'CLOSED'), ...view(11, [PASSED], 'MERGED'), [url(5, 'other')]: { state: 'OPEN', headRefOid: head, statusCheckRollup: [PASSED] } });
    let r = await start(url(5, 'other'));
    assert.deepStrictEqual([r.status, r.body.error], [404, 'no_clone']);
    r = await start(url(10));
    assert.deepStrictEqual([r.status, r.body.error], [409, 'closed']);
    r = await start(url(11));
    assert.deepStrictEqual([r.status, r.body.error], [409, 'closed']);
    r = await start(url(99));
    assert.deepStrictEqual([r.status, r.body.error], [502, 'gh_failed']);
    r = await start('https://example.com/pull/1');
    assert.deepStrictEqual([r.status, r.body.error], [400, 'bad_pr']);
    for (const n of [10, 11, 99]) assert.strictEqual(await record(url(n)), undefined, 'no record of ' + n);
    assert.deepStrictEqual((await terminals()).filter((x) => x.role === 'reviewer'), []);
  });

  await t.test('a session\'s token is refused', async () => {
    answers(view(12, [PASSED]));
    const dev = (await R.call('POST', '/terminals', { cwd: repo })).body;
    const token = await until(() => { try { return { 'X-Office-Token': sessionToken(dev.sessionId) }; } catch (e) { return null; } }, 'the token');
    const r = await start(url(12), token);
    assert.ok([401, 403].includes(r.status), String(r.status));
    assert.strictEqual(await record(url(12)), undefined);
    await R.call('POST', '/terminals/' + dev.id + '/stop', {});
  });

  let first;
  await t.test('a PR with a pending pipeline is held, counted once and refused a second time; green, its reviewer starts', async () => {
    answers(view(12, [RUNNING]));
    const r = await start(url(12));
    assert.deepStrictEqual([r.status, r.body.ok, r.body.pr], [202, true, url(12)]);
    assert.strictEqual((await record(url(12))).held, true);
    assert.deepStrictEqual(await reviewersOf(url(12)), [], 'no reviewer while the pipeline runs');
    const again = await start(url(12));
    assert.deepStrictEqual([again.status, again.body.error], [409, 'reviewing']);
    answers(view(12, [PASSED]));
    first = await until(async () => (await reviewersOf(url(12)))[0], 'the reviewer');
    assert.strictEqual(first.title, 'Review PR #12');
    const checkout = (await R.call('GET', '/checkouts')).body.checkouts.find((c) => c.path === first.cwd);
    assert.deepStrictEqual([checkout.kind, checkout.commit], ['reviewer', head], 'its own checkout of the PR head');
    assert.strictEqual((await record(url(12))).count, 1);
    const during = await start(url(12));
    assert.deepStrictEqual([during.status, during.body.error], [409, 'reviewing']);
    assert.strictEqual((await record(url(12))).count, 1, 'a refused ask is not counted');
  });

  await t.test('a PR that has a review already is refused', async () => {
    await R.call('POST', '/terminals/' + first.id + '/stop', {});
    await until(async () => !(await terminals()).some((x) => x.id === first.id), 'the reviewer to stop');
    const r = await start(url(12));
    assert.deepStrictEqual([r.status, r.body.error], [409, 'reviewed']);
    assert.strictEqual((await record(url(12))).count, 1);
  });

  await t.test('the reviewer\'s prompt is the one a PR a hook reports gets, word for word', async () => {
    answers({ ...view(12, [PASSED]), ...view(13, [PASSED]) });
    assert.strictEqual((await R.call('POST', '/settings', { values: { maxAutoReviews: 3 } })).status, 200);
    assert.strictEqual((await R.call('POST', '/reviews', { auto: true })).status, 200);
    assert.strictEqual((await start(url(13))).status, 202);
    const asked = await until(async () => (await reviewersOf(url(13)))[0], 'the asked reviewer');
    const owner = (await R.call('POST', '/terminals', { cwd: repo })).body;
    git(repo, 'push', '-q', '-f', origin, 'HEAD:refs/pull/14/head');
    answers({ ...view(13, [PASSED]), ...view(14, [PASSED]) });
    await R.hook({ hook_event_name: 'PostToolUse', session_id: owner.sessionId.slice(0, 12), pr_url: url(14), cwd: repo });
    const hooked = await until(async () => (await reviewersOf(url(14)))[0], 'the hook\'s reviewer');
    const prompt = async (x, n) => until(async () => { const s = await R.screen(x.id, 500), end = s.indexOf(LAST); return end > 0 && normal(s.slice(s.indexOf('Review ' + url(n)), end + LAST.length), n); }, 'the brief of ' + n);
    const [a, b] = [await prompt(asked, 13), await prompt(hooked, 14)];
    assert.strictEqual(a, b);
  });

  await t.test('nothing was merged', () => {
    const calls = fs.readFileSync(path.join(gh, 'calls.log'), 'utf8');
    assert.ok(!/pr merge/.test(calls));
  });
});
