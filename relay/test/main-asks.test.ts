// The count of asks to merge main (relay/main-asks.ts): the fourth ask in a row is a failure for the Lead, with the count, and a push of the Dev's own resets it.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test, { after } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-main-asks-'));
process.env.RELAY_CHAT_FILE = path.join(dir, 'chat.json');
const failures = await import('../failures.ts');
const chat = await import('../chat.ts');
const asks = await import('../main-asks.ts');
const text = await import('../conflict-text.ts');
const PR = 'https://github.com/acme/widgets/pull/7';
const sh = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();

after(() => fs.rmSync(dir, { recursive: true, force: true }));
test('the fourth ask in a row sends the failure with the count, and a push in between resets it', async () => {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  const commit = (f) => { fs.writeFileSync(path.join(repo, f), f + Math.random()); sh(repo, 'add', f); sh(repo, 'commit', '-qm', f); return sh(repo, 'rev-parse', 'HEAD'); };
  commit('base');
  sh(repo, 'checkout', '-q', '-b', 'task');
  commit('work');
  const task = { pr: PR, worktree: repo };
  const mergeMain = () => {
    sh(repo, 'checkout', '-q', 'main'); commit('m' + Math.random()); sh(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
    sh(repo, 'checkout', '-q', 'task'); sh(repo, 'merge', '-q', '--no-ff', '-m', 'merge main', 'origin/main');
    return sh(repo, 'rev-parse', 'HEAD');
  };
  const rooms = () => chat.failureRooms('c');
  const counts = [];
  let head = sh(repo, 'rev-parse', 'HEAD');
  for (let i = 0; i < 3; i++) {
    counts.push((await failures.askedMain('c', task, head)).n);
    assert.strictEqual((await failures.askedMain('c', task, head)).n, counts[i], 'the same head asked again adds nothing');
    head = mergeMain();
  }
  assert.deepStrictEqual(counts, [1, 2, 3]);
  assert.deepStrictEqual(rooms(), [], 'three asks are not a failure');
  const fourth = await failures.askedMain('c', task, head);
  assert.strictEqual(fourth.n, 4);
  const [room] = rooms();
  assert.strictEqual(room.name, 'failure-merge-main-7');
  assert.match(room.posts.map((p) => p.text).join('\n'), /asked to merge main 4 times in a row/);

  head = commit('own work');
  assert.strictEqual((await failures.askedMain('c', task, head)).n, 1, 'a push of its own resets the count');
  head = mergeMain();
  assert.strictEqual((await failures.askedMain('c', task, head)).n, 2);
  assert.strictEqual(rooms().length, 1, 'no new failure after the reset');
  await failures.sweep('c', { prs: [{ pr: PR, open: false, merged: true, closed: false, failed: [], green: false }], now: 1 });
  assert.strictEqual(rooms().length, 0, 'the channel ends with its PR');
});

test('the count is pure: a head that merged main adds one, any other head starts at one', () => {
  assert.deepStrictEqual(asks.next(null, 'a', false), { n: 1, fresh: true });
  assert.deepStrictEqual(asks.next({ head: 'a', n: 2 }, 'b', true), { n: 3, fresh: true });
  assert.deepStrictEqual(asks.next({ head: 'a', n: 2 }, 'b', false), { n: 1, fresh: true });
  assert.deepStrictEqual(asks.next({ head: 'a', n: 2 }, 'a', false), { n: 2, fresh: false });
});

test('the message after a clean merge names the short run, and one that changes the Dev\'s own files does not', async () => {
  const repo = path.join(dir, 'repo2');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  const write = (f) => { fs.writeFileSync(path.join(repo, f), f + Math.random()); sh(repo, 'add', f); sh(repo, 'commit', '-qm', f); };
  write('a.txt'); write('b.txt');
  const origin = path.join(dir, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  sh(repo, 'remote', 'add', 'origin', origin);
  sh(repo, 'push', '-q', 'origin', 'main');
  sh(repo, 'checkout', '-q', '-b', 'task');
  write('a.txt');
  sh(repo, 'checkout', '-q', 'main'); write('b.txt'); sh(repo, 'push', '-q', 'origin', 'main'); sh(repo, 'checkout', '-q', 'task');
  assert.strictEqual(await text.isShortRun(repo), true, 'main changed b.txt, the Dev changed a.txt');
  assert.match(await text.shortRunFor(repo), /run only the tests of the files you changed, push, and stop: CI runs the full suite/);
  assert.match(text.STEPS('main', true), /changes none of the files you changed.*CI runs the full suite/);
  assert.ok(!text.STEPS('main').includes('CI runs the full suite') && text.STEPS('main').includes('foreground'));
  sh(repo, 'checkout', '-q', 'main'); write('a.txt'); sh(repo, 'push', '-q', 'origin', 'main'); sh(repo, 'checkout', '-q', 'task');
  assert.strictEqual(await text.isShortRun(repo), false, 'main changed a file the Dev changed');
  assert.strictEqual(await text.shortRunFor(repo), '');
  assert.strictEqual(await text.shortRunFor(''), '', 'no checkout, no short run');
});
