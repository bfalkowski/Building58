// A review whose PR has no refs/pull/N/head yet (GitHub lags) fetches the PR's branch by name instead.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, writeAnswers } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const commit = (cwd, file, text) => { fs.writeFileSync(path.join(cwd, file), text); sh(cwd, 'add', file); sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'change ' + file); return sh(cwd, 'rev-parse', 'HEAD'); };

test('a review of a PR with no refs/pull ref fetches its branch by name', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'fake-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir });
  t.after(R.stop);
  const repo = makeRepo(R.home), PR = 'https://github.com/acme/widgets/pull/7';
  const upstream = path.join(R.home, 'upstream.git'), fork = path.join(R.home, 'fork.git');
  for (const bare of [upstream, fork]) sh(R.home, 'init', '-q', '--bare', bare);
  fs.writeFileSync(path.join(R.home, '.gitconfig'),
    '[url "' + upstream + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n[url "' + fork + '"]\n\tinsteadOf = https://github.com/me/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'checkout', '-q', '-b', 'feature');
  const tip = commit(repo, 'pr.txt', 'the pr\n');
  const refs = () => sh(repo, 'for-each-ref', '--format=%(refname)', 'refs/office');
  const answer = (view) => writeAnswers(ghDir, JSON.stringify(view === null ? { fail: 'gh is down' } : { prs: { [PR]: view } }));
  const view = (extra?) => Object.assign({ headRefName: 'feature', headRefOid: tip, headRepository: { name: 'widgets' }, headRepositoryOwner: { login: 'acme' } }, extra);
  const review = () => R.call('POST', '/checkouts', { from: repo, pr: PR });
  const refused = async (message) => {
    const r = await review();
    assert.strictEqual(r.status, 502, JSON.stringify(r.body));
    assert.strictEqual(r.body.error, 'fetch');
    assert.match(r.body.message, /refs\/pull|Could not fetch/);
    assert.match(r.body.message, message);
    assert.strictEqual(refs(), '');
  };
  const done = async (r) => {
    await R.call('POST', '/terminals/' + r.body.id + '/stop', {});
    await until(async () => !(await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === r.body.id), 'it to stop');
    await until(async () => !(await R.call('GET', '/checkouts')).body.checkouts.some((c) => c.path === r.body.cwd), 'its checkout to go');
  };

  await t.test('the branch is on the PR\'s repo: the review starts at its head', async () => {
    sh(repo, 'push', '-q', upstream, 'HEAD:refs/heads/feature');
    answer(view());
    const r = await review();
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(sh(r.body.cwd, 'rev-parse', 'HEAD'), tip);
    await done(r);
  });
  await t.test('a branch whose head is not headRefOid is refused, and names both ways', async () => {
    answer(view({ headRefOid: 'a'.repeat(40) }));
    await refused(/branch feature .*at \w{7}, not aaaaaaa/);
  });
  await t.test('if gh cannot say, the error names both ways', async () => {
    answer(null);
    await refused(/gh is down/);
  });
  await t.test('a PR from a fork fetches the branch from the fork', async () => {
    const forkTip = commit(repo, 'fork.txt', 'from the fork\n');
    sh(repo, 'push', '-q', fork, 'HEAD:refs/heads/fix');
    answer(view({ headRefName: 'fix', headRefOid: forkTip, headRepository: { name: 'widgets' }, headRepositoryOwner: { login: 'me' } }));
    const r = await review();
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(sh(r.body.cwd, 'rev-parse', 'HEAD'), forkTip);
    await done(r);
  });
  await t.test('a branch that is not there is refused', async () => {
    answer(view({ headRefName: 'missing' }));
    await refused(/missing/);
  });
});
