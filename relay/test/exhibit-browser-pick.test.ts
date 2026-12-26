// Exhibit's test command in evidence.yml runs the browser test files a PR adds or changes, so a PR that
// proves its fix in a browser test gives failing-before a test that fails on the base and passes on the
// head (ticket 1085, from the study of PRs 438, 614 and 637 in docs/field/exhibit-needs-person-study.md).
// PICK_BROWSER, the shell in evidence.yml that names those files, is cut out of the policy and run here in
// small git repos that have the three shapes Exhibit meets: a PR not merged yet, a PR merged with a merge
// commit (its head is already in main), and the clean worktree of the base with the PR's test files put in.
// A real run of the three PRs of the study is in the pull request of ticket 1085.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const REPO = path.join(import.meta.dirname, '..', '..');
const policy = fs.readFileSync(path.join(REPO, 'evidence.yml'), 'utf8');
const pick = policy.match(/export PICK_BROWSER='([^']*)'/);

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const write = (cwd, file, text) => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
};
const commit = (cwd, msg) => {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};
const picked = (cwd) => execFileSync('sh', ['-c', pick[1]], { cwd, encoding: 'utf8' }).split('\n').filter(Boolean);

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-browser-'));
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, 'relay/test/browser/old.test.ts', 'old\n');
  write(dir, 'relay/test/a.test.ts', 'a\n');
  write(dir, 'office/page.js', 'v1\n');
  const base = commit(dir, 'base');
  git(dir, 'update-ref', 'refs/remotes/origin/main', base);
  return { dir, base };
}

test('the policy has the picker, in single quotes, and the test command runs what it names', () => {
  assert.ok(pick, 'evidence.yml has export PICK_BROWSER=...');
  assert.match(policy, /browser="\$\(sh -c "\$PICK_BROWSER"\)"/);
  assert.match(policy, /ls relay\/test\/\*\.test\.ts; echo "\$browser"/);
  const exported = policy.indexOf('export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${XDG_CACHE_HOME:-$HOME/.cache}/ms-playwright}"');
  assert.ok(exported > 0, 'the browsers path is fixed in the command, so a file with its own HOME finds Chromium');
  assert.ok(exported < policy.indexOf('install ${CI:+--with-deps}'), 'it is set before the install');
  assert.ok(exported < policy.indexOf('HOME="$(mktemp -d)" bun -e'), 'it is set before each file gets a new HOME');
  assert.match(policy, /\[ -z "\$browser" \] \|\| bun x playwright-core install \$\{CI:\+--with-deps\} --only-shell chromium/);
});

test('a PR not merged yet gives the browser tests it added or changed, and nothing else', () => {
  const { dir } = repo();
  git(dir, 'switch', '-q', '-c', 'pr');
  write(dir, 'relay/test/browser/old.test.ts', 'changed\n');
  write(dir, 'relay/test/browser/new.test.js', 'new\n');
  write(dir, 'relay/test/b.test.ts', 'b\n');
  write(dir, 'relay/test/browser/page.ts', 'helper\n');
  write(dir, 'relay/test/browser/deep/x.test.ts', 'x\n');
  write(dir, 'office/page.js', 'v2\n');
  commit(dir, 'pr');
  assert.deepEqual(picked(dir), ['relay/test/browser/new.test.js', 'relay/test/browser/old.test.ts']);
});

test('a PR that changes no browser test gives none, and so does the plain base', () => {
  const { dir } = repo();
  git(dir, 'switch', '-q', '-c', 'pr');
  write(dir, 'office/page.js', 'v2\n');
  write(dir, 'relay/test/a.test.ts', 'a2\n');
  commit(dir, 'pr');
  assert.deepEqual(picked(dir), []);
  git(dir, 'switch', '-q', 'main');
  assert.deepEqual(picked(dir), []);
});

test('a browser test the PR deleted is not named', () => {
  const { dir } = repo();
  git(dir, 'switch', '-q', '-c', 'pr');
  fs.rmSync(path.join(dir, 'relay/test/browser/old.test.ts'));
  commit(dir, 'pr');
  assert.deepEqual(picked(dir), []);
});

test('a PR merged with a merge commit, whose head is already in main, still gives its browser tests', () => {
  const { dir } = repo();
  git(dir, 'switch', '-q', '-c', 'pr');
  write(dir, 'relay/test/browser/fix.test.ts', 'fix\n');
  write(dir, 'office/page.js', 'v2\n');
  const head = commit(dir, 'pr');
  git(dir, 'switch', '-q', 'main');
  write(dir, 'relay/test/browser/other.test.ts', 'other\n');
  const other = commit(dir, 'another PR changed a browser test first');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #1', 'pr');
  write(dir, 'relay/test/browser/later.test.ts', 'later\n');
  commit(dir, 'a later change');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #2', other);
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'checkout', '-q', '--detach', head);
  assert.deepEqual(picked(dir), ['relay/test/browser/fix.test.ts']);
});

test('the clean base with the PR test files put in gives those files, changed or new', () => {
  const { dir } = repo();
  write(dir, 'relay/test/browser/old.test.ts', 'from the head\n');
  write(dir, 'relay/test/browser/new.test.ts', 'from the head\n');
  write(dir, 'relay/test/c.test.ts', 'c\n');
  assert.deepEqual(picked(dir), ['relay/test/browser/new.test.ts', 'relay/test/browser/old.test.ts']);
});

test('a repo with no origin/main still names the files git shows as changed', () => {
  const { dir } = repo();
  git(dir, 'update-ref', '-d', 'refs/remotes/origin/main');
  write(dir, 'relay/test/browser/new.test.ts', 'new\n');
  assert.deepEqual(picked(dir), ['relay/test/browser/new.test.ts']);
});

test('a base commit that another PR took into its branch with a merge of main gives no browser test', () => {
  const { dir } = repo();
  git(dir, 'switch', '-q', '-c', 'other');
  write(dir, 'office/other.js', 'other\n');
  commit(dir, 'other work');
  git(dir, 'switch', '-q', 'main');
  write(dir, 'relay/test/browser/mainline.test.ts', 'mainline\n');
  const tip = commit(dir, 'a browser test lands on main');
  git(dir, 'switch', '-q', 'other');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge main into other', 'main');
  git(dir, 'switch', '-q', 'main');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #3', 'other');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'checkout', '-q', '--detach', tip);
  assert.deepEqual(picked(dir), []);
});
