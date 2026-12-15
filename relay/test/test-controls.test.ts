// The test controls check of a pull request (relay/test-controls.ts, ticket 1414).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync, execFileSync } from 'child_process';
import { classify, changedPaths, controlNone, judge, report, check } from '../test-controls.ts';

const SCRIPT = path.join(import.meta.dirname, '..', 'test-controls.ts');

test('unit test files and browser test files are told apart, and anything else is left out', () => {
  const got = classify(['relay/test/a.test.ts', 'relay/test/b.test.js', 'relay/test/c.test.mts', 'relay/test/browser/d.test.ts', 'relay/test/helpers.ts', 'relay/server.ts', 'relay/test/nested/e.test.ts', 'relay/test/a.test.ts']);
  assert.deepStrictEqual(got, { unit: ['relay/test/a.test.ts', 'relay/test/b.test.js', 'relay/test/c.test.mts'], browser: ['relay/test/browser/d.test.ts'] });
});

test('a rename gives its new path, and a path with a space or a newline is kept whole', () => {
  const out = 'A\0relay/test/a b.test.ts\0M\0relay/test/c\nd.test.ts\0R087\0relay/test/old.test.ts\0relay/test/new.test.ts\0';
  assert.deepStrictEqual(changedPaths(out), ['relay/test/a b.test.ts', 'relay/test/c\nd.test.ts', 'relay/test/new.test.ts']);
});

test('control: none needs its reason, and the line may sit anywhere in the body', () => {
  assert.strictEqual(controlNone('Fix.\n\ncontrol: none, because a pure rename\n\nmore'), 'a pure rename');
  assert.strictEqual(controlNone('  Control: None, because  test-only change  '), 'test-only change');
  assert.strictEqual(controlNone('control: none'), '');
  assert.strictEqual(controlNone('control: none, because'), '');
  assert.strictEqual(controlNone('I will not write control: none, because it is quoted mid-line'), '');
  assert.strictEqual(controlNone(undefined), '');
});

test('a file with both controls is ok, one that fails on the head or passes on the base is not', () => {
  const unit = ['a', 'b', 'c'];
  const got = judge({ unit, browser: [], head: { a: true, b: true, c: false }, base: { a: false, b: true, c: false }, reason: '' });
  assert.deepStrictEqual(got.rows.map((r) => r.ok), [true, false, false]);
  assert.strictEqual(got.ok, false);
  assert.match(got.rows[1].note, /passes on the old code too/);
  assert.match(got.rows[2].note, /fails on the pull request's code/);
});

test('control: none lets a file with no negative control through and lists the reason, but never a failed positive control', () => {
  const got = judge({ unit: ['a', 'c'], browser: [], head: { a: true, c: false }, base: { a: true, c: false }, reason: 'a rename' });
  assert.deepStrictEqual(got.rows.map((r) => r.ok), [true, false]);
  assert.match(got.rows[0].note, /control: none, because a rename/);
  assert.match(report(got), /FAIL: fails on the pull request/);
});

test('the report names the browser files as not run and says when there is nothing to check', () => {
  assert.match(report(judge({ unit: [], browser: ['relay/test/browser/x.test.ts'], head: {}, base: {}, reason: '' })), /Not run.*relay\/test\/browser\/x\.test\.ts/);
  assert.match(report(judge({ unit: [], browser: [], head: {}, base: {}, reason: '' })), /nothing to check/);
});

// A repo with a fake runner: a test file says "expects:<word>", and passes when src.txt holds that word.
function repoWith(home) {
  const repo = path.join(home, 'repo');
  const sh = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  fs.mkdirSync(path.join(repo, 'relay', 'test', 'browser'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'relay', 'test', 'run.js'), 'const fs = require("fs"); const want = /expects:(\\w+)/.exec(fs.readFileSync(process.argv[2], "utf8"))[1]; process.exit(fs.readFileSync("src.txt", "utf8").trim() === want ? 0 : 1);\n');
  fs.writeFileSync(path.join(repo, 'src.txt'), 'old\n');
  sh('init', '-q', '-b', 'main');
  sh('add', '.');
  sh('commit', '-qm', 'base');
  const base = sh('rev-parse', 'HEAD');
  const pr = (files: Record<string, string>) => {
    sh('checkout', '-q', '-B', 'pr', base);
    for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); }
    sh('add', '.');
    sh('commit', '-qm', 'pr');
    return sh('rev-parse', 'HEAD');
  };
  return { repo, base, pr };
}

test('on a real repo: a fix with its test passes, a test that passes on the old code too is reported, and control: none lets it through', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'controls-test-'));
  try {
    const { repo, base, pr } = repoWith(home);
    const fix = pr({ 'src.txt': 'new\n', 'relay/test/fix.test.ts': '// expects:new\n' });
    const good = await check({ base, head: fix, body: '', install: false, root: repo });
    assert.strictEqual(good.ok, true);
    assert.deepStrictEqual(good.rows.map((r) => [r.file, r.ok]), [['relay/test/fix.test.ts', true]]);
    assert.deepStrictEqual(execFileSync('git', ['worktree', 'list'], { cwd: repo, encoding: 'utf8' }).trim().split('\n').length, 1, 'the old code worktree is removed');

    const weak = pr({ 'relay/test/weak.test.ts': '// expects:old\n' });
    const bad = await check({ base, head: weak, body: '', install: false, root: repo });
    assert.strictEqual(bad.ok, false);
    assert.match(report(bad), /weak\.test\.ts \| FAIL: passes on the old code too/);

    const said = await check({ base, head: weak, body: 'A refactor.\ncontrol: none, because a pure refactor', install: false, root: repo });
    assert.strictEqual(said.ok, true);
    assert.match(report(said), /Let through: control: none, because a pure refactor/);

    const broken = pr({ 'relay/test/broken.test.ts': '// expects:zzz\n' });
    const red = await check({ base, head: broken, body: 'control: none, because nothing', install: false, root: repo });
    assert.strictEqual(red.ok, false);
    assert.match(red.rows[0].note, /fails on the pull request's code/);

    const page = pr({ 'relay/test/browser/page.test.ts': '// expects:zzz\n', 'relay/other.ts': 'x\n' });
    const only = await check({ base, head: page, body: '', install: false, root: repo });
    assert.strictEqual(only.ok, true);
    assert.deepStrictEqual(only.browser, ['relay/test/browser/page.test.ts']);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('as a command it refuses a base or head that is not a commit hash, and exits 1 on a file without controls', () => {
  const bad = spawnSync(process.execPath, [SCRIPT, '--base', 'main; rm -rf /', '--head', 'x'], { encoding: 'utf8' });
  assert.strictEqual(bad.status, 2);
  assert.match(bad.stderr, /Usage/);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'controls-cmd-'));
  try {
    const { repo, base, pr } = repoWith(home);
    const weak = pr({ 'relay/test/weak.test.ts': '// expects:old\n' });
    const summary = path.join(home, 'summary.md');
    const run = (body) => spawnSync(process.execPath, [SCRIPT, '--base', base, '--head', weak, '--no-install'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PR_BODY: body, GITHUB_STEP_SUMMARY: summary } });
    const first = run('');
    assert.strictEqual(first.status, 1);
    assert.match(first.stdout, /weak\.test\.ts/);
    assert.match(fs.readFileSync(summary, 'utf8'), /FAIL/);
    assert.strictEqual(run('control: none, because test-only').status, 0);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
