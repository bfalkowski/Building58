// Update type-checks the commit it would pull (relay/update.ts, relay/typecheck.ts, ticket 1385). A commit
// with a type error over its tsc-baseline.json is refused with type_check_failed and the reason, and the
// relay's folder stays where it was. Once main is fixed, Update pulls. A newer commit fetched into an
// update that waits joins it only when it passes; one that fails leaves the update on the commit it had.
// One merge at a time checks each merge and stops at the first that fails, with the merges before it in.
// Through a real relay.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, sleep, ROOT } = require('./helpers.ts');

const MODULES = path.join(import.meta.dirname, '..', '..', 'node_modules');
const LINK = process.platform === 'win32' ? 'junction' : 'dir';
const CONFIG = (include) => JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true, noEmit: true, module: 'nodenext', types: ['node'] }, include: [include] });
const BROKEN = "'use strict';\nconst n = 1;\nn.foo();\nmodule.exports = { n };\n";
const waitFor = async (fn, what, ms) => {
  const end = Date.now() + (ms || 30000);
  while (Date.now() < end) { let v = null; try { v = await fn(); } catch (e) { v = null; } if (v) return v; await sleep(200); }
  throw new Error('Timed out waiting for ' + what);
};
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
  commit(src, 'tsconfig.json', CONFIG('relay'), 'config');
  commit(src, 'tsc-baseline.json', '{}\n', 'baseline');
  commit(src, 'relay/x.js', "'use strict';\nmodule.exports = { n: 1 };\n", 'relay file');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  fs.symlinkSync(MODULES, path.join(dir, 'node_modules'), LINK);
  const start = sh(dir, 'rev-parse', 'HEAD');

  const R = await relay({ RELAY_UPDATE_DIR: dir }, home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });

  commit(src, 'relay/x.js', BROKEN, 'a type error'); sh(src, 'push', '-q', 'origin', 'main');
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

test('a newer commit that fails the type check does not join an update that waits', async (t) => {
  const R0 = await relay({});
  const home = R0.home;
  await R0.kill();
  const src = makeRepo(home, 'src'), origin = path.join(home, 'relay-origin.git'), dir = path.join(home, 'relay-folder');
  commit(src, '.gitignore', 'node_modules\n', 'ignore');
  commit(src, 'tsconfig.json', CONFIG('relay'), 'config');
  commit(src, 'tsc-baseline.json', '{}\n', 'baseline');
  commit(src, 'relay/x.js', "'use strict';\nmodule.exports = { n: 1 };\n", 'relay file');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  fs.symlinkSync(MODULES, path.join(dir, 'node_modules'), LINK);
  const repo = makeRepo(home);
  const R = await relay({ RELAY_UPDATE_DIR: dir, RELAY_RESUME: '1', RELAY_UPDATE_WAIT_MS: '3000', RELAY_UPDATE_FORCED_MS: '600000' }, home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: s.sessionId.slice(0, 12) });

  commit(src, 'relay/x.js', "'use strict';\nmodule.exports = { n: 2 };\n", 'good'); sh(src, 'push', '-q', 'origin', 'main');
  const good = sh(src, 'rev-parse', 'HEAD');
  const first = await R.call('POST', '/update', {});
  assert.strictEqual(first.status, 202, JSON.stringify(first.body));
  assert.strictEqual(first.body.to, good);
  commit(src, 'relay/x.js', BROKEN, 'a type error'); sh(src, 'push', '-q', 'origin', 'main');
  const broken = sh(src, 'rev-parse', 'HEAD');

  await waitFor(() => sh(dir, 'rev-parse', 'HEAD') !== first.body.from, 'the forced restart to pull', 60000);
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), good, 'the restart ran the commit that passed, not ' + broken.slice(0, 7));
  assert.match(R.output(), new RegExp('Update will not pull ' + broken.slice(0, 7) + ', since it fails the type check.* The update that waits keeps ' + good.slice(0, 7) + '\\.'));
});

test('one merge at a time checks each merge, and stops at the first that fails the type check', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const src = path.join(home, 'src'), origin = path.join(home, 'origin.git'), dir = path.join(home, 'relay-folder');
  sh(home, 'init', '-q', '-b', 'main', src);
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'relay', 'office', 'shared', 'package.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(src, f));
  }
  fs.writeFileSync(path.join(src, '.gitignore'), 'node_modules\n');
  fs.writeFileSync(path.join(src, 'tsconfig.json'), CONFIG('office/typed'));
  fs.writeFileSync(path.join(src, 'tsc-baseline.json'), '{}\n');
  sh(src, 'add', '-A'); sh(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'the relay');
  const firstCommit = sh(src, 'rev-parse', 'HEAD');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  const merge = (pr, file, text) => {
    sh(src, 'checkout', '-qb', 'pr-' + pr);
    commit(src, file, text, 'PR ' + pr);
    sh(src, 'checkout', '-q', 'main');
    sh(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '-m', 'Merge pull request #' + pr + ' from someone/pr-' + pr, 'pr-' + pr);
    return sh(src, 'rev-parse', 'HEAD');
  };
  const goodFile = path.join(home, '.office-world', 'good-commit.json');
  const R = await relay({ RELAY_ROLLBACK: '1', RELAY_RESUME: '1', RELAY_ROLLBACK_SECONDS: '15' }, home, { root: dir });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  await waitFor(() => JSON.parse(fs.readFileSync(goodFile, 'utf8')).commit === firstCommit, 'the first commit to pass its check', 60000);

  const passes = merge(51, 'office/typed/a.js', "'use strict';\nmodule.exports = { a: 1 };\n");
  const fails = merge(52, 'office/typed/b.js', BROKEN);
  sh(src, 'push', '-q', 'origin', 'main');
  const r = await R.call('POST', '/update', {});
  assert.strictEqual(r.status, 202, JSON.stringify(r.body));
  const g = await waitFor(async () => { const b = (await R.call('GET', '/update')).body; return !b.update && /Update stopped at 2 of 2, PR 52/.test(b.note || '') && b; }, 'the loop to stop at PR 52', 120000);
  assert.match(g.note, /Update stopped at 2 of 2, PR 52, before its restart: Update will not pull [0-9a-f]{7}, since it fails the type check .*office\/typed\/b\.js has 1 type errors.* PR 51 is in\./);
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), passes, 'the merge before the one that fails is in');
  assert.notStrictEqual(passes, fails);
});
