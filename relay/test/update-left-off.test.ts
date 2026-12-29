// leftOff (relay/update.ts) with a real git folder: null on main, { dir, branch } on another branch or detached, null with local changes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert');

test('leftOff names a folder off main and says nothing for main or a dirty main', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const dir = path.join(home, 'folder');
  const was = process.env.RELAY_UPDATE_DIR;
  process.env.RELAY_UPDATE_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.RELAY_UPDATE_DIR; else process.env.RELAY_UPDATE_DIR = was; fs.rmSync(home, { recursive: true, force: true }); });
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' });
  fs.mkdirSync(dir);
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(dir, 'a'), '1'); git('add', 'a'); git('commit', '-q', '-m', 'one');
  const update = require('../update.ts');
  assert.strictEqual(await update.leftOff(), null, 'on main');
  fs.writeFileSync(path.join(dir, 'a'), '2');
  assert.strictEqual(await update.leftOff(), null, 'local changes are another refusal');
  git('checkout', '-q', '.');
  git('checkout', '-q', '-b', 'other');
  assert.deepStrictEqual(await update.leftOff(), { dir, branch: 'other' });
  git('checkout', '-q', '--detach');
  assert.deepStrictEqual(await update.leftOff(), { dir, branch: '' });
});
