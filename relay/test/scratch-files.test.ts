// Scratch files (relay/scratch-files.ts): .reply.md and .pr-body.md stay out of git, and a change to one holds no merge.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
process.env.RELAY_SETTINGS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-settings-')), 'settings.json');
delete process.env.RELAY_REVIEW_POLL_SECONDS;
const { holdOf, unsavedWork, dirtyIn } = require('../merge-hold.ts');
const { SCRATCH, isScratch } = require('../scratch-files.ts');

const ROOT = path.join(import.meta.dirname, '..', '..');
const now = 10 * 60 * 60 * 1000;
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
function repo(t, files: Record<string, string> = { 'a.txt': 'one\n' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  sh(dir, 'init', '-q');
  for (const [f, text] of Object.entries<any>(files)) fs.writeFileSync(path.join(dir, f), text);
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-qm', 'one');
  sh(dir, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  return dir;
}
const idle = { state: 'idle', lastActAt: now - 1000, lastOutAt: now - 1000 };
const task = (worktree) => ({ id: 'abc123', pr: 'https://github.com/a/b/pull/1', worktree });

test('the scratch names are in .gitignore, and no scratch file is tracked on main', () => {
  const ignored = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n');
  for (const f of SCRATCH) assert.ok(ignored.includes('/' + f), f + ' is anchored in .gitignore');
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0');
  assert.deepStrictEqual(tracked.filter(isScratch), []);
  assert.strictEqual(isScratch('src/.reply.md'), false, 'only a name at the top of a checkout');
});

test('a tracked scratch file that is deleted or changed holds no merge; a source file that changes does, and names itself', (t) => {
  const dir = repo(t, { 'a.txt': 'one\n', '.reply.md': 'old\n' });
  fs.rmSync(path.join(dir, '.reply.md'));
  assert.strictEqual(unsavedWork(dir), null);
  assert.strictEqual(holdOf(task(dir), idle, now), null, 'the PR merges');
  assert.deepStrictEqual(dirtyIn(dir), []);
  fs.writeFileSync(path.join(dir, '.reply.md'), 'new\n');
  assert.strictEqual(unsavedWork(dir), null, 'changed, not deleted');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
  assert.strictEqual(holdOf(task(dir), idle, now).act, 'person', 'the merge is held');
  assert.deepStrictEqual(dirtyIn(dir), ['a.txt'], 'the Dev can be told which file');
});

test('a commit that adds a scratch file is refused with a line that says so; one that removes it, and one that adds source, go through', (t) => {
  const dir = repo(t);
  sh(dir, 'config', 'core.hooksPath', path.join(ROOT, '.githooks'));
  const commit = () => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'try'], { cwd: dir, encoding: 'utf8' });
  for (const f of SCRATCH) {
    fs.writeFileSync(path.join(dir, f), 'x\n');
    sh(dir, 'add', '-f', f);
    const r = commit();
    assert.notStrictEqual(r.status, 0, f);
    assert.match(r.stderr, new RegExp('scratch file'));
    sh(dir, 'rm', '-qf', '--cached', f);
  }
  fs.writeFileSync(path.join(dir, 'b.txt'), 'x\n');
  sh(dir, 'add', 'b.txt');
  assert.strictEqual(commit().status, 0, 'source goes through');
  fs.writeFileSync(path.join(dir, '.reply.md'), 'x\n');
  sh(dir, 'add', '-f', '.reply.md');
  sh(dir, 'commit', '-qm', 'old', '--no-verify');
  sh(dir, 'rm', '-q', '.reply.md');
  assert.strictEqual(commit().status, 0, 'removing one goes through');
});

test('an ignored scratch file is still listed for the Dev to delete', (t) => {
  const dir = repo(t, { 'a.txt': 'one\n', '.gitignore': '.reply.md\n' });
  assert.deepStrictEqual(require('../merge-hold.ts').scratchIn(dir), []);
  fs.writeFileSync(path.join(dir, '.reply.md'), 'x\n');
  assert.deepStrictEqual(require('../merge-hold.ts').scratchIn(dir), ['.reply.md']);
});
