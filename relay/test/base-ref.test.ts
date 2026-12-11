// The shared base ref helper (relay/base-ref.ts), used by relay/push-hold.ts and relay/autopilot.ts.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { refsOf, baseRef, newWorkSince } = require('../base-ref.ts');

function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-base-ref-')));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a'), '0');
  git('add', '-A'); git('commit', '-qm', 'zero');
  let n = 0;
  const commit = () => { fs.writeFileSync(path.join(dir, 'a'), String(++n)); git('commit', '-qam', 'c' + n); return git('rev-parse', 'HEAD'); };
  return { dir, git, commit, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('the task remote is listed first, origin second, and origin only once', () => {
  assert.deepStrictEqual(refsOf('main', 'fork'), ['refs/remotes/fork/main', 'refs/remotes/origin/main']);
  assert.deepStrictEqual(refsOf('main', 'origin'), ['refs/remotes/origin/main']);
  assert.deepStrictEqual(refsOf('dev'), ['refs/remotes/origin/dev']);
});

test('baseRef takes the task remote, falls back to origin, and gives null with neither', (t) => {
  const r = repo(); t.after(r.done);
  const one = r.commit(), two = r.commit();
  const here = (args) => r.git(...args);
  r.git('update-ref', 'refs/remotes/origin/main', one);
  assert.strictEqual(baseRef(here, 'main', 'fork'), one);
  r.git('update-ref', 'refs/remotes/fork/main', two);
  assert.strictEqual(baseRef(here, 'main', 'fork'), two);
  assert.strictEqual(baseRef(here, 'main'), one);
  assert.strictEqual(baseRef(here, 'dev', 'fork'), null);
});

test('the verdict reads new work against the base on the remote its base branch tracks', async (t) => {
  const r = repo(); t.after(r.done);
  const since = r.commit();
  const fresh = r.commit();
  r.git('update-ref', 'refs/remotes/origin/main', since);
  assert.strictEqual(await newWorkSince(r.dir, 'main', since, fresh), true);
  r.git('config', 'branch.main.remote', 'fork');
  assert.strictEqual(await newWorkSince(r.dir, 'main', since, fresh), true, 'a missing fork ref falls back to origin');
  r.git('update-ref', 'refs/remotes/fork/main', fresh);
  assert.strictEqual(await newWorkSince(r.dir, 'main', since, fresh), false, 'the fork base already holds the commit');
});

test('with no base ref at all, new work is counted', async (t) => {
  const r = repo(); t.after(r.done);
  const since = r.commit(), fresh = r.commit();
  assert.strictEqual(await newWorkSince(r.dir, 'main', since, fresh), true);
});
