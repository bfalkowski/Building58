// relay/repo-lock.js: git commands that add, remove or read the worktrees of one repo run one at a time (1034).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { serial, held } = require('../repo-lock.js');
const { git } = require('../ref-mend.ts');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-lock-')));
const repoIn = async (dir) => {
  await git(dir, ['init', '-q']);
  await git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'a']);
  return dir;
};
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };

test('two jobs on one repo never overlap, and a worktree of it counts as the same repo', async (t) => {
  const a = await repoIn(tmp());
  const linked = path.join(tmp(), 'linked');
  await git(a, ['worktree', 'add', '--detach', linked]);
  t.after(() => { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(path.dirname(linked), { recursive: true, force: true }); });
  const log = [], first = gate(), began = gate();
  const one = serial(a, async () => { log.push('one in'); began.open(); await first.wait; log.push('one out'); });
  await began.wait;
  const two = serial(linked, async () => { log.push('two in'); });
  await git(linked, ['rev-parse', 'HEAD']);
  await git(linked, ['rev-parse', 'HEAD']);
  const early = await Promise.race([two.then(() => 'two ran'), new Promise((r) => setImmediate(() => r('held')))]);
  assert.strictEqual(early, 'held', 'the second waits for the first');
  assert.deepStrictEqual(log, ['one in']);
  first.open();
  await Promise.all([one, two]);
  assert.deepStrictEqual(log, ['one in', 'one out', 'two in']);
});

test('a job that fails does not stop the next, and its error comes back to its caller', async (t) => {
  const a = await repoIn(tmp());
  t.after(() => fs.rmSync(a, { recursive: true, force: true }));
  const bad = serial(a, async () => { throw new Error('boom'); });
  const good = serial(a, async () => 'fine');
  await assert.rejects(bad, /boom/);
  assert.strictEqual(await good, 'fine');
  await good;
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(held(), 0, 'nothing is kept once the jobs end');
});

test('jobs on two repos do not wait for each other', async (t) => {
  const a = await repoIn(tmp()), b = await repoIn(tmp());
  t.after(() => { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }); });
  const stuck = gate();
  const slow = serial(a, () => stuck.wait);
  assert.strictEqual(await serial(b, async () => 'other repo'), 'other repo');
  stuck.open();
  await slow;
});
