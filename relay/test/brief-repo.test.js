// The Dev's brief names a lint command and lint files only when the task's repo has them. It names the
// lint and test commands of the repo's own package manager: bun run for a repo with bun.lock, npm otherwise.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const tasks = require('../tasks.js');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-brief-repo-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

function repo(name, files) {
  const dir = path.join(home, name);
  fs.mkdirSync(dir);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
  return dir;
}
const briefOf = (worktree) => tasks.briefing({ title: 'T', worktree, branch: 'task/t', base: 'main', ticket: '1' });

test('a repo with no package.json gets no lint line and no timeout advice', () => {
  const text = briefOf(repo('none', {}));
  assert.ok(!/npm run lint/.test(text));
  assert.ok(!/eslint/.test(text));
  assert.ok(!/needs timeout/.test(text));
});

test('a repo with a package.json and no lint script gets no lint line', () => {
  const text = briefOf(repo('nolint', { 'package.json': '{"scripts":{"test":"x"}}' }));
  assert.ok(!/npm run lint/.test(text));
  assert.ok(!/eslint/.test(text));
});

test('a repo with a lint script and no eslint files names the command only', () => {
  const text = briefOf(repo('lintonly', { 'package.json': '{"scripts":{"lint":"x"}}' }));
  assert.ok(text.includes('Run bun run lint before you push'));
  assert.ok(!/Never change/.test(text));
});

test('a repo with bun.lock gets bun run lint and bun run test', () => {
  const text = briefOf(repo('bunrepo', { 'package.json': '{"scripts":{"lint":"x","test":"y"}}', 'bun.lock': '{}' }));
  assert.ok(text.includes('Run bun run lint before you push'));
  assert.ok(text.includes('If bun run test fails in files you did not touch'));
  assert.ok(!/npm/.test(text));
});

test('a repo without bun.lock gets bun run too, since the room has no npm', () => {
  const text = briefOf(repo('npmrepo', { 'package.json': '{"scripts":{"lint":"x","test":"y"}}', 'package-lock.json': '{}' }));
  assert.ok(text.includes('Run bun run lint before you push'));
  assert.ok(text.includes('If bun run test fails in files you did not touch'));
  assert.ok(!/\bnpm (run|test|ci|install)\b/.test(text), 'no npm command: ' + text);
});

test('a repo with a lint script names only the eslint files that exist', () => {
  const text = briefOf(repo('some', { 'package.json': '{"scripts":{"lint":"x"}}', 'eslint.config.js': '', 'eslint-suppressions.json': '{}' }));
  assert.ok(text.includes('Never change eslint.config.js or eslint-suppressions.json to pass it.'));
  assert.ok(!text.includes('eslint-local.js'));
});

test('a repo with another eslint config name gets the Never change sentence for it', () => {
  for (const name of ['eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yaml', '.eslintrc.yml']) {
    const text = briefOf(repo('cfg-' + name, { 'package.json': '{"scripts":{"lint":"x"}}', [name]: '' }));
    assert.ok(text.includes('Never change ' + name + ' to pass it.'), name);
  }
});

test('the wait advice does not name timeout', () => {
  assert.ok(!/\btimeout\b/.test(briefOf(repo('wait', {}))));
});

test('the brief has the Dev split mixed work first, push the workflow branch once, return to the task branch, then stop', () => {
  const text = briefOf(repo('workflows', {}));
  const at = (part) => text.indexOf(part);
  assert.ok(at('.github/workflows') >= 0);
  assert.ok(at('so decide before you commit') > 0);
  assert.ok(at('push and open the PR') > at('so decide before you commit'));
  assert.ok(at('started from origin/main, commit the workflow change there alone') > at('push and open the PR'));
  assert.ok(at('run git push once so the room') > at('started from origin/main'));
  assert.ok(at('Then check out task/t again') > at('run git push once so the room'));
  assert.ok(at('Then stop: say the commit is ready, which branch holds it') > at('Then check out task/t again'));
});
