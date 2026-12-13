// T-534, T-1192: the not-needed close checks the commit against the remote base after a fetch, so a commit only on unpushed local main is refused and one only on origin/main is taken.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.ts');

const git = (repo, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' }).trim();
const commit = (repo, name) => {
  fs.writeFileSync(path.join(repo, name), name + '\n');
  git(repo, 'add', name);
  git(repo, 'commit', '-qm', name);
  return git(repo, 'rev-parse', 'HEAD');
};

test('a commit only on unpushed local main is refused, a pushed one is taken', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const bare = path.join(R.home, 'remote.git');
  git(repo, 'init', '-q', '--bare', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', 'origin', 'main');
  const pushed = commit(repo, 'pushed.txt');
  git(repo, 'push', '-q', 'origin', 'main');
  const localOnly = commit(repo, 'local.txt');

  const file = async (title) => (await R.call('POST', '/tickets', { title, repo })).body.ticket;
  const mine = await file('Already done');
  const task = (await R.call('POST', '/tickets/' + mine.id + '/start', {})).body.task;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(task.owner.sessionId) }; } catch (e) { return null; } }, 'the token');
  const propose = (sha) => R.call('POST', '/tickets/' + mine.id + '/propose', { action: 'close', commit: sha, why: 'x' }, token);

  const refused = await propose(localOnly);
  assert.deepStrictEqual([refused.status, refused.body.error], [409, 'not_on_main']);
  assert.match(refused.body.message, /not on origin\/main/);
  const taken = await propose(pushed);
  assert.deepStrictEqual([taken.status, taken.body.did], [200, 'proposed'], JSON.stringify(taken.body));
});

test('a base not on the remote yet, or a remote that is gone, is refused', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const bare = path.join(R.home, 'remote.git');
  git(repo, 'init', '-q', '--bare', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  const sha = commit(repo, 'work.txt');

  const mine = (await R.call('POST', '/tickets', { title: 'Already done', repo })).body.ticket;
  const task = (await R.call('POST', '/tickets/' + mine.id + '/start', {})).body.task;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(task.owner.sessionId) }; } catch (e) { return null; } }, 'the token');
  const propose = () => R.call('POST', '/tickets/' + mine.id + '/propose', { action: 'close', commit: sha, why: 'x' }, token);

  const unpushed = await propose();
  assert.deepStrictEqual([unpushed.status, unpushed.body.error], [409, 'not_on_main']);
  assert.match(unpushed.body.message, /main is not on origin yet/);

  git(repo, 'push', '-q', 'origin', 'main');
  fs.renameSync(bare, bare + '.gone');
  const gone = await propose();
  assert.deepStrictEqual([gone.status, gone.body.error], [409, 'not_on_main']);
  assert.match(gone.body.message, /origin could not be reached/);
});

test('a commit only on origin/main is taken when local main is behind it', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const bare = path.join(R.home, 'remote.git');
  git(repo, 'init', '-q', '--bare', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', 'origin', 'main');
  const other = path.join(R.home, 'other');
  git(R.home, 'clone', '-q', '-b', 'main', bare, other);
  const merged = commit(other, 'merged.txt');
  git(other, 'push', '-q', 'origin', 'main');
  assert.throws(() => git(repo, 'cat-file', '-e', merged), /./);

  const mine = (await R.call('POST', '/tickets', { title: 'Already done', repo })).body.ticket;
  const task = (await R.call('POST', '/tickets/' + mine.id + '/start', {})).body.task;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(task.owner.sessionId) }; } catch (e) { return null; } }, 'the token');
  const taken = await R.call('POST', '/tickets/' + mine.id + '/propose', { action: 'close', commit: merged, why: 'x' }, token);
  assert.deepStrictEqual([taken.status, taken.body.did], [200, 'proposed'], JSON.stringify(taken.body));
});
