// The test controls check of a pull request (relay/test-controls.ts, ticket 1414).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync, execFileSync } from 'child_process';
import { repeatsFor, classify, changedPaths, testsIn, lostTests, testsRemoved, controlNone, judge, report, check, runShifted } from '../test-controls.ts';

const P = { ok: true, failedRun: 0, error: '' };
const F = { ok: false, failedRun: 1, error: 'boom' };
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
  const got = judge({ unit, browser: [], head: { a: P, b: P, c: F }, base: { a: false, b: true, c: false }, reason: '' });
  assert.deepStrictEqual(got.rows.map((r) => r.ok), [true, false, false]);
  assert.strictEqual(got.ok, false);
  assert.match(got.rows[1].note, /passes on the old code too/);
  assert.match(got.rows[2].note, /fails on the pull request's code/);
});

test('control: none lets a file with no negative control through and lists the reason, but never a failed positive control', () => {
  const got = judge({ unit: ['a', 'c'], browser: [], head: { a: P, c: F }, base: { a: true, c: false }, reason: 'a rename' });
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
  fs.writeFileSync(path.join(repo, 'relay', 'test', 'run.js'), 'const fs = require("fs"); const text = fs.readFileSync(process.argv[2], "utf8"); const fl = /failrun:(\\d+)/.exec(text); if (fl) { fs.appendFileSync("runs.log", process.argv[2] + "\\n"); const n = fs.readFileSync("runs.log", "utf8").split("\\n").filter(Boolean).length; if (n === Number(fl[1])) { console.error("flaky boom"); process.exit(1); } process.exit(0); } const want = /expects:(\\w+)/.exec(text)[1]; process.exit(fs.readFileSync("src.txt", "utf8").trim() === want ? 0 : 1);\n');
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

test('a flaky fix repeats 10 times, a normal pull request 5, and the title or kind tells which', () => {
  assert.strictEqual(repeatsFor('1745: Run each test 5 times', ''), 5);
  assert.strictEqual(repeatsFor('1745: Flaky: a saved message', ''), 10);
  assert.strictEqual(repeatsFor('Flaky test in x', ''), 10);
  assert.strictEqual(repeatsFor('1745: Fix the flaky-looking thing', ''), 5);
  assert.strictEqual(repeatsFor('1745: Fix a timing test', 'flaky'), 10);
  assert.strictEqual(repeatsFor('', 'bug'), 5);
});

test('a repeat failure is named by file, run and error, and a stable file passes every run', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'controls-repeat-'));
  try {
    const { repo, base, pr } = repoWith(home);
    const logOf = () => { try { return fs.readFileSync(path.join(repo, 'runs.log'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
    const stable = pr({ 'src.txt': 'new\n', 'relay/test/stable.test.ts': '// expects:new\n' });
    const good = await check({ base, head: stable, body: '', install: false, root: repo });
    assert.strictEqual(good.ok, true);
    assert.match(good.rows[0].note, /5 of 5 times/);

    const flaky = pr({ 'src.txt': 'new\n', 'relay/test/flaky.test.ts': '// failrun:3 expects:new\n' });
    const bad = await check({ base, head: flaky, body: 'control: none, because x', install: false, root: repo });
    assert.strictEqual(bad.ok, false);
    assert.match(report(bad), /flaky\.test\.ts \| FAIL: .*Run 3 of 5 failed: .*flaky boom/);
    assert.strictEqual(logOf(), 3, 'stops at the failed run');
    fs.rmSync(path.join(repo, 'runs.log'), { force: true });

    const late = pr({ 'src.txt': 'new\n', 'relay/test/late.test.ts': '// failrun:8 expects:new\n' });
    assert.strictEqual((await check({ base, head: late, body: 'control: none, because x', install: false, root: repo })).ok, true, 'run 8 is past a normal pull request');
    fs.rmSync(path.join(repo, 'runs.log'), { force: true });
    const fixed = await check({ base, head: late, body: 'control: none, because x', install: false, root: repo, title: '1745: Flaky: late' });
    assert.strictEqual(fixed.ok, false, 'a flaky fix reaches run 8');
    assert.match(fixed.rows[0].note, /Run 8 of 10 failed/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a file that passes on the real clock and fails with the clock 2 days ahead fails, and one that passes on both does not', () => {
  const got = judge({ unit: ['a', 'b'], browser: [], head: { a: P, b: P }, base: { a: false, b: false }, shifted: { a: F, b: P }, reason: '' });
  assert.deepStrictEqual(got.rows.map((r) => r.ok), [false, true]);
  assert.match(got.rows[0].note, /clock 2 days ahead/);
  assert.strictEqual(got.ok, false);
  assert.strictEqual(judge({ unit: ['a'], browser: [], head: { a: P }, base: { a: false }, shifted: { a: F }, reason: 'a rename' }).ok, false);
});

test('a test with a fixed fake clock that lets the code read the real clock is caught by the shifted run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shift-check-'));
  try {
    const lib = path.join(dir, 'lib.js');
    fs.writeFileSync(lib, 'let at = 0;\nexport const resume = () => { at = Date.now(); };\nexport const refused = (now) => now - at < 600000;\n');
    const body = (clock) => "import test from 'node:test';\nimport assert from 'node:assert';\nimport { resume, refused } from '" + lib + "';\ntest('x', () => { resume(); assert.strictEqual(refused(" + clock + '), false); });\n';
    const bad = path.join(dir, 'bad.test.ts'), good = path.join(dir, 'good.test.ts');
    fs.writeFileSync(bad, body('performance.timeOrigin + 86400000'));
    fs.writeFileSync(good, body('Date.now() + 700000'));
    assert.ok(runShifted, 'exported');
    const got = await runShifted(path.join(import.meta.dirname, '..', '..'), [bad, good]);
    assert.strictEqual(got[bad].ok, false);
    assert.strictEqual(got[good].ok, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const LINE = 'tests removed: it checked the old merge rule, which is gone';
const T = (...names) => names.map((n) => "test('" + n + "', () => {});\n").join('');

test('testsIn reads titles and the skip, todo and only marks, and lostTests lists what went or was newly marked', () => {
  const text = T('a', 'b') + "test.skip('c', () => {});\ntest('d', { skip: !nice }, () => {});\ntest('e', (t) => { t.skip('no origin'); });\nit.todo('f');\ntest(`g ${1}`, () => {});\n";
  assert.deepStrictEqual(testsIn(text).map((t) => [t.name, t.state]), [['a', ''], ['b', ''], ['c', 'skipped'], ['d', 'skipped'], ['e', 'skipped'], ['f', 'todo'], ['g ${1}', '']]);
  assert.deepStrictEqual(testsIn(T('a') + "test.only('b', () => {});\n").map((t) => t.state), ['left out by only', '']);
  assert.deepStrictEqual(lostTests(testsIn(T('a', 'b')), testsIn(T('a'))), ['b (gone)']);
  assert.deepStrictEqual(lostTests(testsIn(T('a')), testsIn(T('a', 'b'))), []);
  assert.deepStrictEqual(lostTests(testsIn(T('a')), testsIn("test.skip('a', () => {});\n")), ['a (skipped)']);
  assert.deepStrictEqual(lostTests(testsIn("test('d', { skip: !nice }, () => {});\n"), testsIn("test('d', { skip: !nice }, () => {});\n")), [], 'a skip that was there before is not listed');
  assert.deepStrictEqual(lostTests(testsIn(T('a')), testsIn(T('a2'))), ['a (gone)'], 'a reworded title is listed');
  assert.strictEqual(testsRemoved('x\nTests removed: a, because b\n'), 'a, because b');
  assert.strictEqual(testsRemoved('control: none, because a rename'), '');
  assert.strictEqual(testsRemoved('tests removed:'), '');
});

test('on a real repo: a deleted file, a deleted test and a new skip are refused with no line and allowed with it', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'controls-removed-'));
  try {
    const { repo, base } = repoWith(home);
    const sh = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    const seed = (files: Record<string, string>) => {
      sh('checkout', '-q', '-B', 'seed', base);
      for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); }
      sh('add', '.'); sh('commit', '-qm', 'seed');
      return sh('rev-parse', 'HEAD');
    };
    const after = (from, fn) => { sh('checkout', '-q', '-B', 'pr', from); fn(); sh('add', '-A'); sh('commit', '-qm', 'pr'); return sh('rev-parse', 'HEAD'); };
    const unit = 'relay/test/old.test.ts', browser = 'relay/test/browser/old.test.ts', both = 'relay/test/both.test.ts';
    const seeded = seed({ [unit]: '// expects:old\n' + T('one', 'two'), [browser]: '// expects:old\n' + T('page'), [both]: '// expects:old\n' + T('keep', 'drop', 'skipme') });
    const cases = {
      'a deleted unit test file': after(seeded, () => fs.rmSync(path.join(repo, unit))),
      'a deleted browser test file': after(seeded, () => fs.rmSync(path.join(repo, browser))),
      'one test deleted from a file that gains a new test': after(seeded, () => { fs.writeFileSync(path.join(repo, 'src.txt'), 'new\n'); fs.writeFileSync(path.join(repo, both), '// expects:new\n' + T('keep', 'skipme', 'added')); }),
      'a new skip in a file that gains a new test': after(seeded, () => { fs.writeFileSync(path.join(repo, 'src.txt'), 'new\n'); fs.writeFileSync(path.join(repo, both), '// expects:new\n' + T('keep', 'drop', 'added') + "test.skip('skipme', () => {});\n"); })
    };
    for (const [name, head] of Object.entries(cases)) {
      const refused = await check({ base: seeded, head, body: '', install: false, root: repo });
      assert.strictEqual(refused.ok, false, name + ' is refused');
      assert.ok(refused.removed.length > 0, name + ' is listed');
      assert.match(report(refused), /FAIL: the pull request removes or skips tests/);
      const none = await check({ base: seeded, head, body: 'control: none, because a refactor', install: false, root: repo });
      assert.strictEqual(none.ok, false, name + ': control: none does not stand in for the line');
      const allowed = await check({ base: seeded, head, body: 'control: none, because a refactor\n' + LINE, install: false, root: repo });
      assert.strictEqual(allowed.ok, true, name + ' is allowed with the line');
      assert.match(report(allowed), /Let through: tests removed: it checked the old merge rule/);
    }
    const moved = after(seeded, () => { fs.rmSync(path.join(repo, unit)); fs.writeFileSync(path.join(repo, both), '// expects:old\n' + T('keep', 'drop', 'skipme', 'one', 'two')); });
    const got = await check({ base: seeded, head: moved, body: 'control: none, because the tests only moved', install: false, root: repo });
    assert.deepStrictEqual(got.removed, [], 'tests that moved to another file under the same title are not listed');
    assert.strictEqual(got.ok, true);
    const renamed = after(seeded, () => sh('mv', unit, 'relay/test/renamed.test.ts'));
    const rn = await check({ base: seeded, head: renamed, body: 'control: none, because a rename', install: false, root: repo });
    assert.deepStrictEqual(rn.removed, []);
    assert.strictEqual(rn.ok, true);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a skipped describe skips every test inside it, and test.each is read (2051)', () => {
  const group = (head, ...names) => head + "('group', () => {\n" + names.map((n) => "  test('" + n + "', () => { assert.ok(\"}\"); });\n").join('') + "});\n";
  const live = T('after');
  assert.deepStrictEqual(testsIn(group('describe.skip', 'a', 'b') + live).map((t) => [t.name, t.state]), [['a', 'skipped'], ['b', 'skipped'], ['after', '']]);
  assert.deepStrictEqual(testsIn(group('describe', 'a', 'b') + live).map((t) => t.state), ['', '', '']);
  assert.deepStrictEqual(testsIn("describe('g', { skip: true }, () => {\n  test('a', () => {});\n});\n").map((t) => t.state), ['skipped']);
  assert.deepStrictEqual(lostTests(testsIn(group('describe', 'a')), testsIn(group('describe.skip', 'a'))), ['a (skipped)']);
  assert.deepStrictEqual(lostTests(testsIn(group('describe', 'a')), testsIn(group('describe', 'a'))), []);
  const each = (head) => head + "([[1, ')'], [2, '(']])('case %s', (n) => {});\n";
  assert.deepStrictEqual(testsIn(each('test.each')).map((t) => [t.name, t.state]), [['case %s', '']]);
  assert.deepStrictEqual(testsIn(each('it.skip.each')).map((t) => t.state), ['skipped']);
  assert.deepStrictEqual(lostTests(testsIn(each('test.each')), testsIn(T('other'))), ['case %s (gone)']);
  assert.deepStrictEqual(lostTests(testsIn(each('test.each')), testsIn(each('test.each'))), []);
  assert.deepStrictEqual(testsIn('const s = "describe.skip(\'g\', () => {";\n' + T('real')).map((t) => t.state), [''], 'a skip inside a string is not read');
});

test('describe.only, describe.todo, and a skipped body with a comment or a template read right (2051)', () => {
  const only = "describe.only('g', () => {\n  test('a', () => {});\n});\n" + T('b');
  assert.deepStrictEqual(testsIn(only).map((t) => [t.name, t.state]), [['a', ''], ['b', 'left out by only']]);
  assert.deepStrictEqual(testsIn("describe.todo('g', () => {\n  test('a', () => {});\n});\n").map((t) => t.state), ['todo']);
  const tricky = "describe.skip('g', () => {\n  // a ) in a comment\n  const x = `{\n(`;\n  test('a', () => {});\n});\n" + T('after');
  assert.deepStrictEqual(testsIn(tricky).map((t) => t.state), ['skipped', '']);
  assert.deepStrictEqual(testsIn("describe.skip('g', () => {\n  describe('inner', () => {\n    test('a', () => {});\n  });\n});\n" + T('after')).map((t) => t.state), ['skipped', '']);
});

test('a title inside a string, and a call that does not start a line, are not read as a test (1893)', () => {
  const text = T('real') + 'const sample = "test.only(\'fake\', () => {});\\n";\nfoo(test(\'inline\', () => {}));\n  it(\'indented\', () => {});\n';
  assert.deepStrictEqual(testsIn(text).map((t) => [t.name, t.state]), [['real', ''], ['indented', '']]);
  assert.deepStrictEqual(testsIn(fs.readFileSync(import.meta.filename, 'utf8')).filter((t) => t.state), [], 'this file holds no skip or only mark of its own');
});

test('a computed title, the table form of each, and describe.each are read, and a lost one is listed (2073)', () => {
  const computed = "test(name, () => {});\ntest('a' + b, () => {});\ntest(titleFor(1, 2), () => {});\n";
  assert.deepStrictEqual(testsIn(computed).map((t) => t.name), ['unread title: name', "unread title: 'a' + b", 'unread title: titleFor(1, 2)']);
  assert.deepStrictEqual(lostTests(testsIn(computed), testsIn(T('other'))).length, 3, 'a computed test that is lost is listed');
  assert.deepStrictEqual(lostTests(testsIn(computed), testsIn(computed)), [], 'the same computed titles are not listed');
  const table = (head) => head + "`\n  a | b\n  ${1} | ${')'}\n`('case $a', ({ a }) => {});\n";
  assert.deepStrictEqual(testsIn(table('test.each')).map((t) => [t.name, t.state]), [['case $a', '']]);
  assert.deepStrictEqual(testsIn(table('it.skip.each')).map((t) => t.state), ['skipped']);
  assert.deepStrictEqual(lostTests(testsIn(table('test.each')), testsIn(T('other'))), ['case $a (gone)'], 'a table-form test that is lost is listed');
  assert.deepStrictEqual(lostTests(testsIn(table('test.each')), testsIn(table('test.each'))), []);
  const eachGroup = (head) => head + "([[1], [2]])('group %s', (n) => {\n  test('inner', () => {});\n});\n" + T('after');
  assert.deepStrictEqual(testsIn(eachGroup('describe.each')).map((t) => [t.name, t.state]), [['inner', ''], ['after', '']]);
  assert.deepStrictEqual(testsIn(eachGroup('describe.skip.each')).map((t) => [t.name, t.state]), [['inner', 'skipped'], ['after', '']]);
  assert.deepStrictEqual(lostTests(testsIn(eachGroup('describe.each')), testsIn(eachGroup('describe.skip.each'))), ['inner (skipped)']);
  assert.deepStrictEqual(lostTests(testsIn(eachGroup('describe.each')), testsIn(T('after'))), ['inner (gone)']);
  assert.deepStrictEqual(testsIn("describe(name, { skip: true }, () => {\n  test('a', () => {});\n});\n").map((t) => t.state), ['skipped'], 'a computed describe title still reads the skip');
  assert.deepStrictEqual(testsIn('const s = "test.each`a`(\'x\', f)";\n' + T('real')).map((t) => t.name), ['real'], 'a string is not read');
});
