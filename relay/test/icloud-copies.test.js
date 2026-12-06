// iCloud copies of tracked files, named like them plus " 2" (relay/icloud-copies.js), with real git checkouts:
// which untracked files count, that lint ignores them (eslint.config.js), and that moving them away keeps them.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { ESLint } = require('eslint');
const { copiesIn, isCopy, seen, note, moveAway } = require('../icloud-copies.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const put = (dir, file, text = 'x\n') => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
function repo(t, tracked) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icloud-copies-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  sh(dir, 'init', '-q');
  for (const f of tracked) put(dir, f);
  sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', 'one');
  return dir;
}

test('an untracked file named like a tracked one plus a number is a copy, and nothing else is', (t) => {
  const dir = repo(t, ['x.js', 'lib/y.test.js', 'noext', 'src/z.js']);
  for (const f of ['x 2.js', 'lib/y.test 2.js', 'noext 3', 'src 2/z.js']) put(dir, f);
  for (const f of ['w 2.js', 'x 2y.js', 'x2.js', 'lib/q 2.js', 'x 2.md']) put(dir, f);
  assert.deepStrictEqual(copiesIn(dir).sort(), ['lib/y.test 2.js', 'noext 3', 'src 2/z.js', 'x 2.js']);
});

test('a tracked file, an ignored file and a clean checkout are no copies', (t) => {
  const dir = repo(t, ['x.js', 'x 2.js', '.gitignore']);
  assert.deepStrictEqual(copiesIn(dir), [], 'x 2.js is tracked');
  put(dir, '.gitignore', 'x 3.js\n');
  sh(dir, 'commit', '-qam', 'ignore');
  put(dir, 'x 3.js');
  assert.deepStrictEqual(copiesIn(dir), [], 'git ignores it');
  assert.strictEqual(isCopy('x 2.js', new Set(['x.js'])), true);
  assert.strictEqual(isCopy('x 2.js', new Set()), false);
});

test('moving copies away keeps their folders and content, leaves other files, and clears what Needs you saw', (t) => {
  const dir = repo(t, ['x.js', 'lib/y.js']);
  put(dir, 'x 2.js', 'copy\n'); put(dir, 'lib/y 2.js', 'copy two\n'); put(dir, 'mine.js', 'work\n');
  note(dir, copiesIn(dir));
  assert.strictEqual(seen(dir).length, 2);
  const out = moveAway(dir);
  assert.deepStrictEqual(out.moved.sort(), ['lib/y 2.js', 'x 2.js']);
  assert.ok(out.to.startsWith(path.join(fs.realpathSync(dir), '.git', 'icloud-copies')) || out.to.startsWith(path.join(dir, '.git', 'icloud-copies')));
  assert.strictEqual(fs.readFileSync(path.join(out.to, 'lib', 'y 2.js'), 'utf8'), 'copy two\n');
  assert.ok(!fs.existsSync(path.join(dir, 'x 2.js')));
  assert.ok(fs.existsSync(path.join(dir, 'mine.js')), 'work that is no copy stays');
  assert.deepStrictEqual(seen(dir), []);
  assert.deepStrictEqual(moveAway(dir).moved, [], 'a second press moves nothing');
});

test('lint ignores an untracked copy of a tracked file, and not another new file', async (t) => {
  const root = path.join(__dirname, '..', '..');
  const copy = path.join(root, 'relay', 'clean 2.js'), other = path.join(root, 'relay', 'zz-icloud-new.js');
  t.after(() => { fs.rmSync(copy, { force: true }); fs.rmSync(other, { force: true }); });
  fs.writeFileSync(copy, 'let a = ;\n'); fs.writeFileSync(other, 'let a = ;\n');
  const eslint = new ESLint({ cwd: root });
  assert.strictEqual(await eslint.isPathIgnored(copy), true);
  assert.strictEqual(await eslint.isPathIgnored(other), false);
});
