// The shared base ref helper (relay/base-ref.js), used by relay/push-hold.js and relay/autopilot.js.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { baseRef, remoteOf, gitIn } = require('../base-ref.js');

function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-base-ref-')));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a'), '1');
  git('add', '-A'); git('commit', '-qm', 'one');
  const one = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dir, 'a'), '2');
  git('commit', '-qam', 'two');
  const two = git('rev-parse', 'HEAD');
  return { dir, git, one, two, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('the task remote wins over origin, and origin is the fallback', (t) => {
  const r = repo(); t.after(r.done);
  r.git('update-ref', 'refs/remotes/origin/main', r.one);
  const here = gitIn(r.dir);
  assert.strictEqual(baseRef(here, 'main', 'fork'), r.one);
  r.git('update-ref', 'refs/remotes/fork/main', r.two);
  assert.strictEqual(baseRef(here, 'main', 'fork'), r.two);
  assert.strictEqual(baseRef(here, 'main'), r.one);
  assert.strictEqual(baseRef(here, 'dev', 'fork'), null);
});

test('remoteOf reads the base branch remote and defaults to origin', (t) => {
  const r = repo(); t.after(r.done);
  const here = gitIn(r.dir);
  assert.strictEqual(remoteOf(here, 'main'), 'origin');
  r.git('config', 'branch.main.remote', 'fork');
  assert.strictEqual(remoteOf(here, 'main'), 'fork');
});

test('both callers use the helper', () => {
  for (const f of ['push-hold.js', 'autopilot.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(src, /base-ref\.js/);
    assert.doesNotMatch(src, /'refs\/remotes\/'/);
  }
});
