'use strict';
// Update type-checks the commit it would pull (relay/update.js, relay/typecheck.js, ticket 1385). A commit
// with a type error over its tsc-baseline.json is refused with type_check_failed and the reason, and the
// relay's folder stays where it was. Once main is fixed, Update pulls. Through a real relay.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { relay, makeRepo, until } = require('./helpers.js');

const MODULES = path.join(__dirname, '..', '..', 'node_modules');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd, file, text, message) => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message);
};

test('Update refuses a commit that fails the type check, and pulls once main is fixed', async (t) => {
  const R0 = await relay({});
  const home = R0.home;
  await R0.kill();
  const src = makeRepo(home, 'src'), origin = path.join(home, 'relay-origin.git'), dir = path.join(home, 'relay-folder');
  commit(src, '.gitignore', 'node_modules\n', 'ignore');
  commit(src, 'tsconfig.json', JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true, noEmit: true, module: 'nodenext', types: ['node'] }, include: ['relay'] }), 'config');
  commit(src, 'tsc-baseline.json', '{}\n', 'baseline');
  commit(src, 'relay/x.js', "'use strict';\nmodule.exports = { n: 1 };\n", 'relay file');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  fs.symlinkSync(MODULES, path.join(dir, 'node_modules'), 'dir');
  const start = sh(dir, 'rev-parse', 'HEAD');

  const R = await relay({ RELAY_UPDATE_DIR: dir }, home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });

  commit(src, 'relay/x.js', "'use strict';\nconst n = 1;\nn.foo();\nmodule.exports = { n };\n", 'a type error'); sh(src, 'push', '-q', 'origin', 'main');
  const refused = await R.call('POST', '/update', {});
  assert.strictEqual(refused.status, 409, JSON.stringify(refused.body));
  assert.strictEqual(refused.body.error, 'type_check_failed');
  assert.deepStrictEqual(refused.body.problems, ['relay/x.js has 1 type errors, and tsc-baseline.json allows 0']);
  assert.match(refused.body.message, /fails the type check/);
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), start, 'the folder did not move');
  assert.strictEqual(sh(dir, 'worktree', 'list').split('\n').length, 1, 'no worktree is left behind');

  commit(src, 'relay/x.js', "'use strict';\nmodule.exports = { n: 2 };\n", 'fixed'); sh(src, 'push', '-q', 'origin', 'main');
  const pulled = await R.call('POST', '/update', {});
  const fixed = sh(src, 'rev-parse', 'HEAD');
  assert.strictEqual(pulled.status, 202, JSON.stringify(pulled.body));
  assert.strictEqual(pulled.body.to, fixed);
  await until(async () => sh(dir, 'rev-parse', 'HEAD') === fixed, 'the folder to move to the fixed main');
});
