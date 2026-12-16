// relay/set-hooks.ts, the prepare script: it sets core.hooksPath in a clone, and skips quietly in a
// folder with no .git, such as a downloaded zip.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { ROOT, bun } = require('./helpers.ts');

const SCRIPT = path.join(ROOT, 'relay', 'set-hooks.ts');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'set-hooks-')));
const run = (dir) => spawnSync(bun(), [SCRIPT], { cwd: dir, encoding: 'utf8' });

test('in a clone it sets core.hooksPath, and in a folder with no .git it exits 0 and says nothing', (t) => {
  const repo = tmp();
  const zip = tmp();
  t.after(() => { fs.rmSync(repo, { recursive: true, force: true }); fs.rmSync(zip, { recursive: true, force: true }); });
  execFileSync('git', ['init', '-q', repo]);
  const a = run(repo);
  assert.strictEqual(a.status, 0, a.stderr);
  assert.strictEqual(execFileSync('git', ['config', 'core.hooksPath'], { cwd: repo }).toString().trim(), '.githooks');
  const b = run(zip);
  assert.strictEqual(b.status, 0, b.stderr);
  assert.strictEqual(b.stdout + b.stderr, '');
  assert.ok(!fs.existsSync(path.join(zip, '.git')), 'no repo is made');
});

test('package.json prepare runs the script through hooks', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.scripts.prepare, 'bun run hooks');
  assert.strictEqual(pkg.scripts.hooks, 'bun relay/set-hooks.ts');
});
