// The mutation check on a pull request and its Metrics card (ticket 1503): which plan modules a change names
// (relay/mutation-changed.ts), the run of the script (no plan module changed: nothing runs; a test weakened: exit 1
// with the survivors named), the scores read from a made-up baseline (relay/mutation-scores.ts), and /metrics with it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { changedModules } from '../mutation-changed.ts';
import { view } from '../mutation-scores.ts';
const { relay } = require('./helpers.ts');

const ROOT = path.join(import.meta.dirname, '..', '..');
const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'relay', 'mutation-changed.ts'), ...args], { cwd: ROOT, encoding: 'utf8' });

test('a changed plan module or its test file names the module, and anything else names none', () => {
  assert.deepStrictEqual(changedModules(['relay/pause-months-plan.ts']), ['relay/pause-months-plan.ts']);
  assert.deepStrictEqual(changedModules(['relay/test/pause-months.test.ts']), ['relay/pause-months-plan.ts']);
  assert.deepStrictEqual(changedModules(['relay/test/room-uptime.test.ts', 'relay/ready-plan.ts']), ['relay/ready-plan.ts', 'relay/uptime-plan.ts']);
  assert.deepStrictEqual(changedModules(['relay/metrics.ts', 'relay/test/metrics.test.ts', 'docs/manual/gates.md', 'relay/mutation.ts']), []);
});

test('a change with no plan module runs no check and exits 0', () => {
  const got = run('--files', 'relay/metrics.ts', 'README.md');
  assert.strictEqual(got.status, 0);
  assert.match(got.stdout, /does not run/);
  assert.doesNotMatch(got.stdout, /wrong versions caught/);
});

test('a plan module whose test is weak fails, and the survivors are named', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-mutci-'));
  const file = path.join(ROOT, 'relay', 'zz-weak-plan.ts'), spec = path.join(ROOT, 'relay', 'test', 'zz-weak-plan.test.ts');
  try {
    fs.writeFileSync(file, 'export const big = (n: number) => n > 5;\n');
    fs.writeFileSync(spec, "import test from 'node:test';\nimport assert from 'node:assert';\nimport { big } from '../zz-weak-plan.ts';\ntest('weak', () => { assert.strictEqual(big(9), true); });\n");
    const got = run('--files', 'relay/zz-weak-plan.ts');
    assert.strictEqual(got.status, 1, got.stdout + got.stderr);
    assert.match(got.stdout, /survived line 1: ">" to ">="/);
    assert.match(got.stderr, /zz-weak-plan\.ts is not in mutation-baseline\.json/);
    fs.writeFileSync(spec, "import test from 'node:test';\nimport assert from 'node:assert';\nimport { big } from '../zz-weak-plan.ts';\ntest('strong', () => { assert.strictEqual(big(9), true); assert.strictEqual(big(5), false); assert.strictEqual(big(6), true); });\n");
    const strong = run('--files', 'relay/zz-weak-plan.ts');
    assert.doesNotMatch(strong.stdout, /survived/);
  } finally {
    fs.rmSync(file, { force: true }); fs.rmSync(spec, { force: true }); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the scores come from the baseline file, lowest first, and a missing or bad file gives no rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-mutscore-'));
  try {
    const file = path.join(dir, 'b.json');
    fs.writeFileSync(file, JSON.stringify({ 'relay/a-plan.ts': { made: 10, caught: 10 }, 'relay/b-plan.ts': { made: 8, caught: 6 }, 'relay/c-plan.ts': { made: 'x' } }));
    assert.deepStrictEqual(view(file), { modules: [{ module: 'relay/b-plan.ts', made: 8, caught: 6, percent: 75 }, { module: 'relay/a-plan.ts', made: 10, caught: 10, percent: 100 }] });
    assert.deepStrictEqual(view(path.join(dir, 'none.json')), { modules: [] });
    fs.writeFileSync(file, 'not json');
    assert.deepStrictEqual(view(file), { modules: [] });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('GET /metrics answers each module\'s score from the baseline file', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-mutmetrics-')));
  const file = path.join(home, 'baseline.json');
  fs.writeFileSync(file, JSON.stringify({ 'relay/a-plan.ts': { made: 4, caught: 3 } }));
  const R = await relay({ RELAY_MUTATION_BASELINE: file }, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const got = await R.call('GET', '/metrics');
  assert.strictEqual(got.status, 200);
  assert.deepStrictEqual(got.body.mutation, { modules: [{ module: 'relay/a-plan.ts', made: 4, caught: 3, percent: 75 }] });
});
