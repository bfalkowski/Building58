// The mutation check (relay/mutation.ts, ticket 1413): the mutator's operators, the tool run on a small module with a
// strong test (every wrong version caught) and a weak one (survivors), the score compare, and a baseline that names
// each plan module and has no score lower than at the merge base with main.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { mutantsOf, mutate, compare, percent, planModules, testsFor } from '../mutation.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const FILE = 'mutation-baseline.json';
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const apply = (source, m) => source.slice(0, m.start) + m.text + source.slice(m.end);

test('each operator makes its wrong version, and types, imports and comments are left alone', () => {
  const source = [
    "import fs from 'fs';",
    '// if (a > b) return true;',
    'type T = { ok: true };',
    'export function f(a: number, b: number) {',
    '  if (a > b && b) return a + b;',
    '  log(a);',
    '  return !b ? 1 : 2;',
    '}',
    '',
  ].join('\n');
  const wrong = mutantsOf(source).map((m) => apply(source, m));
  const has = (text) => assert.ok(wrong.some((w) => w.includes(text)), 'no wrong version holds ' + text);
  has('a >= b && b'); has('a > b || b'); has('a - b'); has('if (true)'); has('if (false)'); has('return null;');
  has('  ;\n'); has('return b ? 1'); has('b ? 1 : 2'); has('!b ? 1 : 2;');
  assert.ok(wrong.every((w) => w.includes('type T = { ok: true }')), 'a type was changed');
  assert.ok(wrong.every((w) => w.includes("import fs from 'fs';")), 'an import was changed');
  assert.ok(wrong.every((w) => w.includes('// if (a > b) return true;')), 'a comment was changed');
  assert.ok(mutantsOf(source).every((m) => m.line >= 4), 'a line above the function was changed');
});

function project(t, test) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-mutation-test-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'relay', 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'relay', 'sample-plan.ts'), "export const older = (a, b) => {\n  if (a > b) return true;\n  return false;\n};\n");
  fs.writeFileSync(path.join(dir, 'relay', 'test', 'sample-plan.test.ts'), "import test from 'node:test';\nimport assert from 'node:assert';\nimport { older } from '../sample-plan.ts';\ntest('older', () => {\n" + test + '\n});\n');
  return dir;
}

test('the tool catches every wrong version of a module with a strong test, and finds the ones a weak test lets through', async (t) => {
  const strong = project(t, '  assert.strictEqual(older(2, 1), true);\n  assert.strictEqual(older(1, 2), false);\n  assert.strictEqual(older(1, 1), false);');
  const [good] = await mutate(['relay/sample-plan.ts'], { root: strong, jobs: 2 });
  assert.strictEqual(good.green, true);
  assert.ok(good.made >= 4);
  assert.deepStrictEqual(good.survivors, []);
  assert.strictEqual(good.caught, good.made);

  const weak = project(t, '  assert.strictEqual(typeof older(2, 1), "boolean");');
  const [bad] = await mutate(['relay/sample-plan.ts'], { root: weak, jobs: 2 });
  assert.strictEqual(bad.green, true);
  assert.strictEqual(bad.made, good.made);
  assert.ok(bad.survivors.some((m) => m.was === '>' && m.text === '>='), 'the > to >= wrong version should survive a test that never checks the edge');
  assert.ok(bad.caught < bad.made);
});

test('a test that fails on the real code is a red positive control, and no wrong version is tried', async (t) => {
  const red = project(t, '  assert.strictEqual(older(1, 2), true);');
  const [r] = await mutate(['relay/sample-plan.ts'], { root: red });
  assert.strictEqual(r.green, false);
  assert.strictEqual(r.made, 0);
});

test('a score that went down fails, one that went up is found, and a module the baseline lacks is named', () => {
  const base = { 'a.ts': { made: 10, caught: 8 }, 'b.ts': { made: 10, caught: 5 } };
  assert.deepStrictEqual(compare(base, base), { down: [], missing: [], up: [] });
  assert.strictEqual(compare(base, { 'a.ts': { made: 10, caught: 7 } }).down.length, 1);
  assert.strictEqual(compare(base, { 'a.ts': { made: 20, caught: 15 } }).down.length, 1, 'the share counts, not the number caught');
  assert.deepStrictEqual(compare(base, { 'a.ts': { made: 20, caught: 16 } }), { down: [], missing: [], up: [] });
  assert.deepStrictEqual(compare(base, { 'a.ts': { made: 10, caught: 9 } }).up, ['a.ts']);
  assert.deepStrictEqual(compare(base, { 'c.ts': { made: 1, caught: 1 } }).missing, ['c.ts']);
  assert.strictEqual(percent({ made: 3, caught: 2 }), 66.6);
  assert.strictEqual(percent({ made: 0, caught: 0 }), 100);
});

test('the baseline names each plan module, each has tests, and each score is a real count', () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, FILE), 'utf8'));
  assert.deepStrictEqual(Object.keys(baseline), planModules(), 'a plan module is missing from ' + FILE + ' or one is gone. Run bun relay/mutation.ts --update.');
  for (const [file, { made, caught }] of Object.entries<any>(baseline)) {
    assert.ok(testsFor(file).length > 0, file + ' has no test file');
    assert.ok(Number.isInteger(made) && Number.isInteger(caught) && made > 0 && caught >= 0 && caught <= made, file + ' has a score that is not a count');
  }
});

test('no score in mutation-baseline.json is lower than at the merge base with main', (t) => {
  let base;
  try { base = git('merge-base', 'HEAD', 'origin/main'); } catch (e) {
    if (process.env.CI) assert.fail('CI has no origin/main to compare ' + FILE + ' with. Check out with fetch-depth: 0.');
    t.skip('no origin/main here to compare with');
    return;
  }
  let before;
  try { before = JSON.parse(git('show', base + ':' + FILE)); } catch (e) { t.skip('the merge base has no ' + FILE); return; }
  const after = JSON.parse(fs.readFileSync(path.join(ROOT, FILE), 'utf8'));
  const { down } = compare(before, after);
  assert.deepStrictEqual(down, [], 'Do not lower a score in ' + FILE + '. Add the assertion that catches each survivor, or delete the code no test needs.');
});
