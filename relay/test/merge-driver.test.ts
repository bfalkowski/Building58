// Ticket 1146: two branches that each change docs/openapi.json merge with no conflict once the repo's
// .gitattributes names the driver and relay/merge-driver.ts has set it; without the driver they conflict.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import * as mergeDriver from '../merge-driver.ts';

const root = path.join(import.meta.dirname, '..', '..');

function scratch() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-merge-driver-')));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  const merge = (branch) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '--no-edit', branch], { cwd: dir, encoding: 'utf8' });
  const file = path.join(dir, 'docs', 'openapi.json');
  const write = (text, name) => { fs.writeFileSync(file, text); git('commit', '-qam', name); };
  git('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.copyFileSync(path.join(root, '.gitattributes'), path.join(dir, '.gitattributes'));
  fs.writeFileSync(file, '{\n  "paths": {\n    "/a": {}\n  }\n}\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-q', '-b', 'task');
  write('{\n  "paths": {\n    "/a": {},\n    "/task": {}\n  }\n}\n', 'task');
  git('checkout', '-q', 'main');
  write('{\n  "paths": {\n    "/a": {},\n    "/main": {}\n  }\n}\n', 'main');
  git('checkout', '-q', 'task');
  return { dir, file, merge, git, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('the repo names the driver for docs/openapi.json', () => {
  assert.strictEqual(fs.readFileSync(path.join(root, '.gitattributes'), 'utf8').trim(), 'docs/openapi.json merge=' + mergeDriver.NAME);
});

test('without the driver, two branches that each changed openapi.json conflict', () => {
  const s = scratch();
  try {
    assert.notStrictEqual(s.merge('main').status, 0);
    assert.match(fs.readFileSync(s.file, 'utf8'), /^<<<<<<< /m);
  } finally { s.done(); }
});

test('with the driver set, the same merge ends with no conflict marker and keeps the current side', () => {
  const s = scratch();
  try {
    assert.strictEqual(mergeDriver.ensure(s.dir), true);
    assert.strictEqual(mergeDriver.ensure(s.dir), false);
    const r = s.merge('main');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const text = fs.readFileSync(s.file, 'utf8');
    assert.doesNotMatch(text, /^(<<<<<<<|=======|>>>>>>>)/m);
    assert.match(text, /"\/task"/);
  } finally { s.done(); }
});

test('a worktree of the repo uses the driver set on the repo', () => {
  const s = scratch();
  try {
    mergeDriver.ensure(s.dir);
    const wt = path.join(s.dir, '.worktrees', 'w');
    s.git('worktree', 'add', '-q', '-b', 'task2', wt, 'task');
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '--no-edit', 'main'], { cwd: wt, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  } finally { s.done(); }
});

test('the conflict steps say what to do with docs/openapi.json', async () => {
  const text = await import('../conflict-text.ts');
  assert.match(text.STEPS('main'), /docs\/openapi\.json conflicts, take either side, then run bun run openapi/);
});
