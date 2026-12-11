'use strict';
// The type check (relay/typecheck.ts, ticket 1385): tsc over relay/, office/ and shared/ against the
// per-file counts in tsc-baseline.json, which may only go down. Also: a relay .ts file with import and export runs
// on Bun with no build step, syntax Node cannot strip always fails, run.js runs TypeScript test files, and Update's
// check of a commit (checkCommit) finds a new type error without moving the folder. A file renamed with
// git mv keeps its old count, Windows line ends parse, and a commit that changes bun.lock is
// skipped, since its packages are not installed yet.
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const typecheck = require('../typecheck.ts');

const ROOT = path.join(__dirname, '..', '..');
const MODULES = path.join(ROOT, 'node_modules');
const LINK = process.platform === 'win32' ? 'junction' : 'dir';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const tmp = (t, name) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-typecheck-' + name + '-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const write = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const project = (t, name, files) => {
  const dir = tmp(t, name);
  fs.symlinkSync(MODULES, path.join(dir, 'node_modules'), LINK);
  write(dir, 'package.json', '{ "private": true }\n');
  write(dir, 'tsconfig.json', JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json'), compilerOptions: { types: ['node'] }, include: ['relay'] }));
  for (const [file, text] of Object.entries(files)) write(dir, file, text);
  return dir;
};

test('a count that went up or a new file fails, a count that went down is found, and lowering never raises', () => {
  const base = { 'a.js': 3, 'b.js': 2 };
  assert.deepStrictEqual(typecheck.compare(base, { 'a.js': 3, 'b.js': 2 }), { over: [], under: [] });
  assert.deepStrictEqual(typecheck.compare(base, { 'a.js': 4, 'b.js': 2 }).over, [{ file: 'a.js', was: 3, now: 4 }]);
  assert.deepStrictEqual(typecheck.compare(base, { 'a.js': 3, 'b.js': 2, 'c.js': 1 }).over, [{ file: 'c.js', was: 0, now: 1 }]);
  assert.deepStrictEqual(typecheck.compare(base, { 'a.js': 1 }), { over: [], under: [{ file: 'a.js', was: 3, now: 1 }, { file: 'b.js', was: 2, now: 0 }] });
  assert.deepStrictEqual(typecheck.lowered(base, { 'a.js': 1, 'b.js': 5, 'c.js': 2 }), { 'a.js': 1, 'b.js': 2 });
  const found = typecheck.parse('relay/a.js(1,2): error TS2339: Property x.\n  more text\nrelay/a.js(3,4): error TS2345: Argument.\nerror TS5023: Unknown compiler option.\n');
  assert.deepStrictEqual(found.counts, { 'relay/a.js': 2 });
  assert.strictEqual(found.total, 2);
  assert.deepStrictEqual(found.loose, ['TS5023 Unknown compiler option.']);
  assert.deepStrictEqual(typecheck.problems(found, { 'relay/a.js': 2 }), ['tsc: TS5023 Unknown compiler option.']);
  assert.deepStrictEqual(typecheck.parse('relay/a.js(1,2): error TS2339: Property x.\r\nrelay/b.js(3,4): error TS2345: Argument.\r\n').counts, { 'relay/a.js': 1, 'relay/b.js': 1 }, 'Windows line ends');
});

test('a renamed file keeps its old count, and lowering moves the count to the new name', () => {
  const carried = typecheck.carry({ 'relay/a.js': 5, 'relay/b.js': 2 }, { 'relay/a.ts': 'relay/a.js' });
  assert.deepStrictEqual(carried, { 'relay/a.ts': 5, 'relay/b.js': 2 });
  assert.deepStrictEqual(typecheck.compare(carried, { 'relay/a.ts': 3, 'relay/b.js': 2 }), { over: [], under: [{ file: 'relay/a.ts', was: 5, now: 3 }] });
  assert.deepStrictEqual(typecheck.lowered(carried, { 'relay/a.ts': 3, 'relay/b.js': 2 }), { 'relay/a.ts': 3, 'relay/b.js': 2 });
  assert.deepStrictEqual(typecheck.compare(carried, { 'relay/a.ts': 6, 'relay/b.js': 2 }).over, [{ file: 'relay/a.ts', was: 5, now: 6 }], 'a renamed file still may not gain errors');
  assert.deepStrictEqual(typecheck.carry({ 'relay/a.js': 5, 'relay/a.ts': 1 }, { 'relay/a.ts': 'relay/a.js' }), { 'relay/a.js': 5, 'relay/a.ts': 1 }, 'a count already under the new name stays');
});

test('renames finds a file moved with git mv since a commit, with types added', async (t) => {
  const dir = tmp(t, 'renames');
  git(dir, 'init', '-q', '-b', 'main');
  const body = Array.from({ length: 12 }, (_, i) => 'const v' + i + ' = ' + i + ';').join('\n');
  write(dir, 'relay/a.js', "'use strict';\n" + body + '\n');
  git(dir, 'add', '-A'); git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'a');
  const base = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'mv', 'relay/a.js', 'relay/a.ts');
  write(dir, 'relay/a.ts', body.replace(/ = /g, ': number = ') + '\nexport { v0 };\n');
  assert.deepStrictEqual(await typecheck.renames(dir, base), { 'relay/a.ts': 'relay/a.js' });
});

test('no count in tsc-baseline.json is higher than at the merge base with main', async (t) => {
  let base;
  try { base = git(ROOT, 'merge-base', 'HEAD', 'origin/main'); } catch (e) {
    if (process.env.CI) assert.fail('CI has no origin/main to compare ' + typecheck.BASELINE + ' with. Check out with fetch-depth: 0.');
    t.skip('no origin/main here to compare with');
    return;
  }
  let before;
  try { before = JSON.parse(git(ROOT, 'show', base + ':' + typecheck.BASELINE)); } catch (e) { t.skip('the merge base has no ' + typecheck.BASELINE); return; }
  const after = typecheck.readBaseline(ROOT);
  const carried = typecheck.carry(before, await typecheck.renames(ROOT, base));
  assert.deepStrictEqual(typecheck.compare(carried, after).over, [], 'Do not raise a count in ' + typecheck.BASELINE + '. Fix the new type error instead.');
});

test('this checkout passes the type check, with the baseline at the counts tsc finds', async () => {
  const found = await typecheck.run(ROOT);
  const baseline = typecheck.readBaseline(ROOT);
  assert.deepStrictEqual(typecheck.problems(found, baseline), [], 'Fix the new type errors (bun x tsc -p . --noEmit).');
  assert.deepStrictEqual(typecheck.compare(baseline, found.counts).under, [], 'A count went down. Lower it: bun relay/typecheck.ts --lower');
});

test('syntax Node cannot strip fails whatever the baseline says, and import and export in a .ts file pass', async (t) => {
  const dir = project(t, 'syntax', {
    'relay/colors.ts': 'enum Color { Red }\nexport const red = Color.Red;\n',
    'relay/space.ts': 'namespace Space { export const n = 1; }\nexport const n = Space.n;\n',
    'relay/esm.ts': "import path from 'node:path';\nexport const one: string = path.join('a', 'b');\n",
    'relay/fine.ts': 'export const two: number = 2;\n'
  });
  const found = await typecheck.run(dir);
  const generous = { 'relay/colors.ts': 9, 'relay/space.ts': 9 };
  const bad = typecheck.problems(found, generous);
  for (const file of ['relay/colors.ts', 'relay/space.ts']) assert.ok(bad.some((p) => p.startsWith(file + ':')), file + ' fails: ' + bad.join('\n'));
  for (const file of ['relay/esm.ts', 'relay/fine.ts']) assert.ok(!bad.some((p) => p.startsWith(file)), file + ' passes: ' + bad.join('\n'));
});

test('a relay .ts file with export runs on Bun with no build step, and a CommonJS file requires it', () => {
  const run = spawnSync(process.execPath, ['-e', "const o = require('./relay/owed-first.ts'); const l = [{ id: 'b', bringBack: { at: 2 } }, { id: 'a', bringBack: { at: 1, error: 'wip_limit' } }, { id: 'c' }]; console.log(o.oldest(l).id + ' ' + o.canStart(l).id)"], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(run.status, 0, run.stderr);
  assert.strictEqual(run.stdout.trim(), 'a b');
  assert.ok(Number(process.versions.node.split('.')[0]) >= 24, 'checked on Node ' + process.versions.node);
});

test('run.js runs .test.ts files, with import or with require, and .test.mts files', (t) => {
  const dir = tmp(t, 'runner');
  write(dir, 'one.test.mts', "import test from 'node:test';\nimport assert from 'node:assert';\ntest('typed', () => { const n: number = 1; assert.strictEqual(n, 1); });\n");
  write(dir, 'three.test.ts', "import test from 'node:test';\nimport assert from 'node:assert';\ntest('esm', () => { const b: boolean = true; assert.ok(b); });\n");
  write(dir, 'two.test.ts', "const test = require('node:test');\nconst assert = require('node:assert');\ntest('typed', () => { const s: string = 'a'; assert.strictEqual(s, 'a'); });\n");
  const run = spawnSync(process.execPath, [path.join(__dirname, 'run.js'), dir], { encoding: 'utf8', env: { ...process.env, TEST_SLOTS: '0' } });
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /# 3 test files, 3 passed/);
});

test('checkCommit checks a commit in a worktree: a new type error is a problem, and the folder does not move', async (t) => {
  const dir = tmp(t, 'commit');
  git(dir, 'init', '-q', '-b', 'main');
  fs.symlinkSync(MODULES, path.join(dir, 'node_modules'), LINK);
  write(dir, '.gitignore', 'node_modules\n');
  const commit = (file, text) => { write(dir, file, text); git(dir, 'add', '-A'); git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', file); return git(dir, 'rev-parse', 'HEAD'); };
  const none = commit('relay/a.js', "'use strict';\nmodule.exports = { n: 1 };\n");
  assert.match((await typecheck.checkCommit(dir, none)).skipped, /has no tsconfig\.json/);
  commit('tsconfig.json', JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true, noEmit: true, module: 'nodenext', types: ['node'] }, include: ['relay'] }));
  const clean = commit(typecheck.BASELINE, '{}\n');
  assert.deepStrictEqual((await typecheck.checkCommit(dir, clean)).problems, []);
  const broken = commit('relay/b.js', "'use strict';\nconst n = 1;\nn.foo();\n");
  git(dir, 'checkout', '-q', clean);
  const found = await typecheck.checkCommit(dir, broken);
  assert.deepStrictEqual(found.problems, ['relay/b.js has 1 type errors, and ' + typecheck.BASELINE + ' allows 0']);
  assert.strictEqual(git(dir, 'rev-parse', 'HEAD'), clean, 'the folder stays where it was');
  assert.strictEqual(git(dir, 'worktree', 'list').split('\n').length, 1, 'the worktree is gone');
  const locked = commit('bun.lock', '{ "lockfileVersion": 2 }\n');
  git(dir, 'checkout', '-q', clean);
  assert.match((await typecheck.checkCommit(dir, locked)).skipped, /changes its lockfile/, 'its packages are not installed yet, so it is not checked');
});

const fakeTsc = (t, name, body) => {
  const dir = tmp(t, name);
  write(dir, 'fake-tsc.js', body);
  return { dir, bin: path.join(dir, 'fake-tsc.js') };
};
const SOME_ERRORS = "console.log('relay/a.js(1,2): error TS2339: Property x.');\n";

test('a tsc that printed some errors and then died by a signal is refused, with its stderr and the signal', async (t) => {
  const { dir, bin } = fakeTsc(t, 'signal', SOME_ERRORS + "console.error('out of memory');\nprocess.kill(process.pid, 'SIGKILL');\n");
  await assert.rejects(typecheck.run(dir, bin), /tsc failed.*SIGKILL.*out of memory/);
});

test('a tsc that printed some errors and exited 3 is refused, with its stderr and the exit code', async (t) => {
  const { dir, bin } = fakeTsc(t, 'exit3', SOME_ERRORS + "console.error('boom');\nprocess.exit(3);\n");
  await assert.rejects(typecheck.run(dir, bin), /tsc failed.*exit code 3.*boom/);
});

test('a tsc that printed errors and exited 2 is a full result, and so is one that exited 0', async (t) => {
  const two = fakeTsc(t, 'exit2', SOME_ERRORS + 'process.exit(2);\n');
  assert.deepStrictEqual((await typecheck.run(two.dir, two.bin)).counts, { 'relay/a.js': 1 });
  const zero = fakeTsc(t, 'exit0', 'process.exit(0);\n');
  assert.strictEqual((await typecheck.run(zero.dir, zero.bin)).total, 0);
});

test('a tsc that prints a lot and exits 2 at once loses none of its output', async (t) => {
  const { dir, bin } = fakeTsc(t, 'big', "process.stdout.write('relay/a.js(1,2): error TS2339: Property x.\\n'.repeat(50000));\nprocess.exit(2);\n");
  assert.strictEqual((await typecheck.run(dir, bin)).total, 50000);
});

const lowerTree = (t, name, files, baseline) => {
  const dir = project(t, name, files);
  write(dir, 'tsconfig.json', JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json'), compilerOptions: { types: ['node'] }, include: ['src'] }));
  for (const file of ['typecheck.ts', 'ref-mend.ts']) write(dir, 'relay/' + file, fs.readFileSync(path.join(ROOT, 'relay', file)));
  write(dir, typecheck.BASELINE, JSON.stringify(baseline, null, 2) + '\n');
  const lower = () => spawnSync(process.execPath, [path.join(dir, 'relay', 'typecheck.ts'), '--lower'], { cwd: dir, encoding: 'utf8' });
  return { dir, lower, baseline: () => fs.readFileSync(path.join(dir, typecheck.BASELINE), 'utf8') };
};
const BAD = "'use strict';\nconst n = 1;\nn.foo();\n";
const GOOD = "'use strict';\nmodule.exports = { n: 1 };\n";

test('--lower refuses while a count is above its baseline, and leaves the baseline file as it was', (t) => {
  const tree = lowerTree(t, 'lower-over', { 'src/a.js': BAD + 'n.bar();\n', 'src/b.js': BAD }, { 'src/a.js': 1, 'src/b.js': 3 });
  const before = tree.baseline();
  const run = tree.lower();
  assert.strictEqual(run.status, 1);
  assert.match(run.stdout, /src\/a\.js has 3 type errors, and tsc-baseline\.json allows 1/);
  assert.match(run.stdout, /Fix these first: --lower writes only when the check passes\./);
  assert.doesNotMatch(run.stdout, /Wrote/);
  assert.strictEqual(tree.baseline(), before, 'src/b.js could have been lowered, and nothing was written');
});

test('--lower refuses while tsc reports an error with no file, and leaves the baseline file as it was', (t) => {
  const tree = lowerTree(t, 'lower-loose', { 'src/a.js': BAD }, { 'src/a.js': 3 });
  write(tree.dir, 'tsconfig.json', JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json'), compilerOptions: { types: ['node'] }, include: ['nowhere'] }));
  const before = tree.baseline();
  const run = tree.lower();
  assert.strictEqual(run.status, 1);
  assert.match(run.stdout, /tsc: TS18003 /);
  assert.match(run.stdout, /Fix these first/);
  assert.strictEqual(tree.baseline(), before);
});

test('--lower with only lower counts exits 0 and writes them', (t) => {
  const tree = lowerTree(t, 'lower-ok', { 'src/a.js': BAD, 'src/b.js': GOOD }, { 'src/a.js': 3, 'src/b.js': 2 });
  const run = tree.lower();
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /Wrote tsc-baseline\.json: 1 errors in 1 files\./);
  assert.deepStrictEqual(JSON.parse(tree.baseline()), { 'src/a.js': 1 });
});
