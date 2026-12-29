// Timed snapshots of a checkout's uncommitted work (relay/wip-snapshots.ts), with real git repos and checkouts.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';

process.env.RELAY_WIP_KEPT_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wip-state-')), 'wip-kept.json');
process.env.TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wip-tmp-'));
const wip = await import('../wip-snapshots.ts');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wip-'));
  const repo = path.join(home, 'repo'), folder = path.join(home, 'checkout');
  git(home, 'init', '-q', '-b', 'main', repo);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n'); fs.writeFileSync(path.join(repo, 'b.txt'), 'bee\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'secret.env\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'init');
  git(repo, 'worktree', 'add', '-q', '-b', 'task/x', folder);
  return { home, repo, folder };
}
const state = (folder) => ({ head: git(folder, 'rev-parse', 'HEAD'), branch: git(folder, 'symbolic-ref', 'HEAD'), status: git(folder, 'status', '--porcelain', '--ignored'), index: git(folder, 'ls-files', '-s'), refs: git(folder, 'for-each-ref', '--format=%(refname)') });

test('a snapshot leaves the branch, the index and the files as they were', async () => {
  const { repo, folder } = setup();
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(folder, 'b.txt'), 'staged\n'); git(folder, 'add', 'b.txt');
  fs.writeFileSync(path.join(folder, 'new.txt'), 'new\n');
  fs.writeFileSync(path.join(folder, 'secret.env'), 'KEY\n');
  const before = state(folder), indexBytes = fs.readFileSync(path.join(repo, '.git', 'worktrees', 'checkout', 'index'));
  const r = await wip.snapshot(repo, folder, 'abc123');
  assert.strictEqual(r.made, true);
  assert.deepStrictEqual({ ...state(folder), refs: '' }, { ...before, refs: '' });
  assert.strictEqual(state(folder).refs, before.refs + '\nrefs/office/wip/abc123');
  assert.ok(indexBytes.equals(fs.readFileSync(path.join(repo, '.git', 'worktrees', 'checkout', 'index'))), 'the index file is the same bytes');
  assert.strictEqual(fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), 'two\n');
  assert.strictEqual(git(repo, 'show', r.ref + ':a.txt'), 'two');
  assert.strictEqual(git(repo, 'show', r.ref + ':b.txt'), 'staged');
  assert.strictEqual(git(repo, 'show', r.ref + ':new.txt'), 'new', 'a new file is in the snapshot');
  assert.throws(() => git(repo, 'show', r.ref + ':secret.env'), 'an ignored file is not');
  assert.strictEqual(git(repo, 'rev-parse', r.ref + '^1'), before.head, 'the snapshot sits on the checkout\'s commit');
  assert.deepStrictEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('office-wip-')), [], 'the temporary index is gone');
});

test('a checkout with no changes, or the same changes as the last snapshot, makes no new snapshot', async () => {
  const { repo, folder } = setup();
  assert.deepStrictEqual(await wip.snapshot(repo, folder, 'abc123'), { made: false, why: 'clean' });
  assert.strictEqual(git(repo, 'for-each-ref', 'refs/office/wip'), '');
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  const first = await wip.snapshot(repo, folder, 'abc123');
  const again = await wip.snapshot(repo, folder, 'abc123');
  assert.strictEqual(again.made, false);
  assert.strictEqual(again.why, 'same');
  assert.strictEqual(git(repo, 'rev-parse', first.ref), first.commit, 'the ref still names the first commit');
  fs.writeFileSync(path.join(folder, 'a.txt'), 'three\n');
  const next = await wip.snapshot(repo, folder, 'abc123');
  assert.strictEqual(next.made, true);
  assert.strictEqual(git(repo, 'show', next.ref + ':a.txt'), 'three');
});

test('a checkout that git holds index.lock in is skipped, and the lock stays', async () => {
  const { repo, folder } = setup();
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  const lock = path.join(repo, '.git', 'worktrees', 'checkout', 'index.lock');
  fs.writeFileSync(lock, '');
  assert.deepStrictEqual(await wip.snapshot(repo, folder, 'abc123'), { made: false, why: 'locked' });
  assert.ok(fs.existsSync(lock));
  fs.rmSync(lock);
  assert.strictEqual((await wip.snapshot(repo, folder, 'abc123')).made, true, 'the next timer takes it');
});

test('a folder that is gone, or an id that is no ref name, is skipped', async () => {
  const { repo, folder } = setup();
  assert.strictEqual((await wip.snapshot(repo, folder + '-gone', 'abc123')).made, false);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  assert.strictEqual((await wip.snapshot(repo, folder, '../x y')).made, false);
});

test('the work comes back from the ref after the checkout is removed', async () => {
  const { repo, folder } = setup();
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n'); fs.writeFileSync(path.join(folder, 'new.txt'), 'new\n');
  const list = () => [{ id: 'abc123', folder, repo }];
  assert.deepStrictEqual(await wip.once(list), ['refs/office/wip/abc123']);
  assert.deepStrictEqual(await wip.once(list), [], 'the second timer finds nothing new');
  git(repo, 'worktree', 'remove', '--force', folder);
  git(repo, 'checkout', '-q', 'task/x');
  assert.strictEqual(fs.existsSync(folder), false);
  git(repo, 'stash', 'apply', '-q', 'refs/office/wip/abc123');
  assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'two\n');
  assert.strictEqual(fs.readFileSync(path.join(repo, 'new.txt'), 'utf8'), 'new\n');
});

test('a ref is kept for a week after Clean up, and deleted after that', async () => {
  const { repo, folder } = setup();
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  await wip.snapshot(repo, folder, 'abc123');
  assert.deepStrictEqual(await wip.lastOf(repo, 'abc123'), { ref: 'refs/office/wip/abc123', commit: git(repo, 'rev-parse', 'refs/office/wip/abc123') });
  assert.strictEqual(await wip.lastOf(repo, 'nope'), null);
  const t0 = 1800000000000, until = wip.keep(repo, 'abc123', t0);
  assert.strictEqual(Date.parse(until) - t0, wip.KEEP_DAYS * 86400000);
  assert.deepStrictEqual(await wip.expire(t0 + 6 * 86400000), []);
  assert.ok(git(repo, 'rev-parse', '--verify', 'refs/office/wip/abc123'));
  assert.deepStrictEqual(await wip.expire(t0 + 8 * 86400000), ['refs/office/wip/abc123']);
  assert.strictEqual(git(repo, 'for-each-ref', 'refs/office/wip'), '');
});

function fakeGit(owner) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'wip-bin-'));
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nif [ -n "$GIT_INDEX_FILE" ] && [ ! -e "$(dirname "$GIT_INDEX_FILE")/owner-' + owner + '" ]; then echo "fatal: Unable to create \'$(dirname "$GIT_INDEX_FILE")/index.lock\': Permission denied" >&2; exit 128; fi\nexec ' + real + ' "$@"\n', { mode: 0o755 });
  return bin;
}

test('with two users the temporary index goes to the checkout\'s owner, and with one user it stays', async () => {
  const { repo, folder } = setup();
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  const path0 = process.env.PATH, other = process.getuid() + 1000;
  process.env.PATH = fakeGit(other) + path.delimiter + path0;
  try {
    wip.reset();
    const given: any[] = [];
    wip.useOwner(() => ({ uid: process.getuid(), gid: process.getgid() }), (p, uid, gid) => given.push([p, uid, gid]));
    await assert.rejects(wip.snapshot(repo, folder, 'abc123'), /Permission denied/);
    assert.deepStrictEqual(given, [], 'one user: nothing changes owner');
    wip.useOwner(() => ({ uid: other, gid: other }), (p, uid, gid) => { given.push([uid, gid]); fs.writeFileSync(path.join(p, 'owner-' + uid), ''); });
    const r = await wip.snapshot(repo, folder, 'abc123');
    assert.strictEqual(r.made, true, 'the other user\'s git can write the index');
    assert.deepStrictEqual(given, [[other, other]]);
    assert.strictEqual(git(repo, 'show', r.ref + ':a.txt'), 'two');
  } finally {
    process.env.PATH = path0;
    wip.useOwner(() => null);
  }
});

test('Health keeps the last good snapshot of each task, and 15 minutes with none good is one fault with the cause', async () => {
  const { repo, folder } = setup();
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  const t0 = 1800000000000, list = () => [{ id: 'abc123', folder, repo }, { id: 'def456', folder: folder + '-gone', repo }];
  wip.reset(); wip.useOwner(() => null);
  await wip.once(list, t0);
  const ok = wip.view().tasks.find((t) => t.id === 'abc123');
  assert.strictEqual(ok.lastGoodAt, new Date(t0).toISOString());
  assert.strictEqual(wip.trouble(t0 + 60 * 60000), null, 'a task that works means no fault');
  wip.reset();
  const bad = () => [{ id: 'abc123', folder: fs.mkdtempSync(path.join(os.tmpdir(), 'wip-notrepo-')), repo }];
  await wip.once(bad, t0);
  assert.strictEqual(wip.trouble(t0 + 14 * 60000), null, 'not yet');
  const t = wip.trouble(t0 + 15 * 60000);
  assert.strictEqual(t.kind, 'wip-snapshot');
  assert.match(t.line, /15 minutes/);
  assert.match(t.line, /Cause: .+/);
  assert.strictEqual(wip.view().tasks[0].lastGoodAt, null);
  await wip.once(list, t0 + 16 * 60000);
  assert.strictEqual(wip.trouble(t0 + 40 * 60000), null, 'one good run clears it');
});

test('one failing task is a fault even while another task snapshots, and a closed task leaves Health', async () => {
  const { repo, folder } = setup();
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two\n');
  const t0 = 1800000000000, notRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'wip-notrepo-'));
  wip.reset(); wip.useOwner(() => null);
  const list = () => [{ id: 'abc123', folder, repo }, { id: 'bad999', folder: notRepo, repo }];
  await wip.once(list, t0);
  await wip.once(list, t0 + 10 * 60000);
  assert.strictEqual(wip.trouble(t0 + 14 * 60000), null);
  assert.match(wip.trouble(t0 + 15 * 60000).line, /task bad999 .*Cause: .*not a git repository/);
  await wip.once(() => [{ id: 'abc123', folder, repo }], t0 + 16 * 60000);
  assert.deepStrictEqual(wip.view().tasks.map((t) => t.id), ['abc123']);
  assert.strictEqual(wip.trouble(t0 + 60 * 60000), null);
});
