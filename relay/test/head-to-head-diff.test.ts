// The diff text of a head-to-head side (relay/head-to-head-diff.ts): committed work of the branch since its merge base, and null for a branch git cannot read.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import * as diff from '../head-to-head-diff.ts';
import * as compare from '../head-to-head-compare.ts';

const run = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });

test('it reads the committed diff of the branch, and nothing for a branch that is not there', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'h2h-diff-'));
  run(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  run(repo, 'add', '.'); run(repo, 'commit', '-qm', 'base');
  run(repo, 'checkout', '-qb', 'side');
  fs.mkdirSync(path.join(repo, 'test'));
  fs.writeFileSync(path.join(repo, 'test', 'x.test.ts'), "test('a', () => {});\ntest('b', () => {});\n");
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  run(repo, 'add', '.'); run(repo, 'commit', '-qm', 'work');
  fs.writeFileSync(path.join(repo, 'loose.txt'), 'not committed\n');
  const task = { repo, worktree: repo, base: 'main', branch: 'side' };
  assert.deepStrictEqual(compare.diffOf(await diff.textOf(task)), { files: 2, added: 3, removed: 1, testFiles: 1, tests: 2 });
  assert.strictEqual(await diff.textOf({ ...task, branch: 'nope' }), null);
  assert.strictEqual(await diff.textOf({ ...task, repo: '/no/such', worktree: '/no/such' }), null);
});
