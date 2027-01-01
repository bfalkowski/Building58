// The header or test check (relay/header-check.ts, ticket 1374): a changed product file changes its header block or a test that names it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { problems, headerOf, isProduct, check } from '../header-check.ts';

const HEAD_A = '// Does a thing.\n// More.\n';
const files = (base: Record<string, string>, head: Record<string, string>) => ({ base: new Map(Object.entries(base)), head: new Map(Object.entries(head)) });
const mod = { status: 'M', from: 'relay/x.ts', to: 'relay/x.ts' };

test('a changed file with the same header and no test fails, with a changed header or a naming test it passes', () => {
  const base = { 'relay/x.ts': `${HEAD_A}export const a = 1;\n` };
  const code = { 'relay/x.ts': `${HEAD_A}export const a = 2;\n` };
  assert.deepEqual(problems([mod], files(base, code)).map((p) => p.file), ['relay/x.ts']);
  const header = { 'relay/x.ts': `// Does a thing, now twice.\nexport const a = 2;\n` };
  assert.deepEqual(problems([mod], files(base, header)), []);
  const withTest = { ...code, 'relay/test/x.test.ts': "import { a } from '../x.ts';\n" };
  const changes = [mod, { status: 'M', from: 'relay/test/x.test.ts', to: 'relay/test/x.test.ts' }];
  assert.deepEqual(problems(changes, files(base, withTest)), []);
});

test('a test that names another file does not excuse the file', () => {
  const base = { 'relay/x.ts': `${HEAD_A}export const a = 1;\n` };
  const head = { 'relay/x.ts': `${HEAD_A}export const a = 2;\n`, 'relay/test/y.test.ts': "import { b } from '../xy.ts'; import 'relay/y.ts';" };
  const changes = [mod, { status: 'M', from: 'relay/test/y.test.ts', to: 'relay/test/y.test.ts' }];
  assert.equal(problems(changes, files(base, head)).length, 1);
});

test('a comment, a space, a rename and a deletion change no behavior and pass', () => {
  const base = { 'relay/x.ts': `${HEAD_A}export const a = 1;\n` };
  const spaced = { 'relay/x.ts': `${HEAD_A}\nexport const a = 1;  \n// note\n` };
  assert.deepEqual(problems([mod], files(base, spaced)), []);
  const moved = { 'relay/z.ts': base['relay/x.ts'] };
  assert.deepEqual(problems([{ status: 'R', from: 'relay/x.ts', to: 'relay/z.ts' }], files(base, moved)), []);
  assert.deepEqual(problems([{ status: 'D', from: 'relay/x.ts', to: 'relay/x.ts' }], files(base, {})), []);
});

test('a new file with a header passes and one without fails', () => {
  const add = { status: 'A', from: 'office/n.js', to: 'office/n.js' };
  assert.deepEqual(problems([add], files({}, { 'office/n.js': '// New page script.\nexport const n = 1;\n' })), []);
  assert.equal(problems([add], files({}, { 'office/n.js': 'export const n = 1;\n' })).length, 1);
});

test('a "header: none, because" line passes the change and a line without a reason does not', () => {
  const base = { 'relay/x.ts': `${HEAD_A}export const a = 1;\n` };
  const head = { 'relay/x.ts': `${HEAD_A}export const a = 2;\n` };
  assert.deepEqual(problems([mod], files(base, head), 'Fix a type\n\nheader: none, because a type fix only\n'), []);
  assert.equal(problems([mod], files(base, head), 'header: none, because\n').length, 1);
  assert.equal(problems([mod], files(base, head), 'header: none, because\nnext commit message\n').length, 1);
  assert.equal(problems([mod], files(base, head), 'a message').length, 1);
});

test('only code under relay/, office/ and shared/ is product', () => {
  for (const f of ['relay/a.ts', 'office/a.js', 'shared/a.js', 'relay/ticket-stores/a.ts']) assert.equal(isProduct(f), true, f);
  for (const f of ['relay/test/a.test.ts', 'relay/a.json', 'shared/a.d.ts', 'docs/a.js', 'office/baked/export.js', 'relay/evals/a.ts', 'README.md']) assert.equal(isProduct(f), false, f);
});

test('the header is the comment run at the top, after a #! line', () => {
  assert.equal(headerOf('#!/usr/bin/env bun\n// one\n// two\n\nconst a = 1;\n// not header\n'), '// one\n// two');
  assert.equal(headerOf('const a = 1;\n// not header\n'), '');
  assert.equal(headerOf('/* a\n b */\ncode'), '/* a\n b */');
  assert.equal(headerOf(null), '');
});

test('on a real git history it fails a code change and passes the same change with a header edit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'header-check-'));
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
  try {
    git('init', '-q', '-b', 'main');
    fs.mkdirSync(path.join(dir, 'relay'));
    fs.writeFileSync(path.join(dir, 'relay/x.ts'), `${HEAD_A}export const a = 1;\n`);
    git('add', '.'); git('commit', '-qm', 'base');
    git('switch', '-qc', 'work');
    fs.writeFileSync(path.join(dir, 'relay/x.ts'), `${HEAD_A}export const a = 2;\n`);
    git('commit', '-qam', 'code only');
    assert.deepEqual(check(dir, 'main').map((p) => p.file), ['relay/x.ts']);
    fs.writeFileSync(path.join(dir, 'relay/x.ts'), `// Does a thing, a is 2.\nexport const a = 2;\n`);
    git('commit', '-qam', 'header too');
    assert.deepEqual(check(dir, 'main'), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('this branch: each product file it changes since origin/main changes its header or a test', () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  let base: string;
  try {
    base = execFileSync('git', ['merge-base', 'origin/main', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return;
  }
  assert.deepEqual(check(root, base), []);
});
