// The Dev's brief names a lint command and lint files only when the task's repo has them.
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
  assert.ok(text.includes('Run npm run lint before you push'));
  assert.ok(!/Never change/.test(text));
});

test('a repo with a lint script names only the eslint files that exist', () => {
  const text = briefOf(repo('some', { 'package.json': '{"scripts":{"lint":"x"}}', 'eslint.config.js': '', 'eslint-suppressions.json': '{}' }));
  assert.ok(text.includes('Never change eslint.config.js or eslint-suppressions.json to pass it.'));
  assert.ok(!text.includes('eslint-local.js'));
});

test('the wait advice does not name timeout', () => {
  assert.ok(!/\btimeout\b/.test(briefOf(repo('wait', {}))));
});

test('the brief tells the Dev a change under .github/workflows stops at a ready commit for the person to push', () => {
  const text = briefOf(repo('workflows', {}));
  assert.ok(text.includes('.github/workflows'));
  assert.ok(text.includes('do not try to push it'));
  assert.ok(text.includes('stop and say so'));
});
