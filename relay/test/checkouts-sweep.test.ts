// The start-up sweep in relay/checkouts.ts calls pruneGone (relay/prune-checkouts.ts) for each repo the checkouts file
// knows, so a checkout whose folder is gone is pruned, and one that is locked is kept. The state folder is a temp one.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'checkouts-sweep-')));
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env });
const main = path.join(base, 'main'), gone = path.join(base, 'wt', 'gone'), locked = path.join(base, 'wt', 'locked');
fs.mkdirSync(main);
git(main, 'init', '-q'); git(main, 'commit', '-q', '--allow-empty', '-m', 'x');
for (const [b, p] of [['a', gone], ['b', locked]]) git(main, 'worktree', 'add', '-q', '-b', b, p);
git(main, 'worktree', 'lock', locked);
for (const p of [gone, locked]) fs.rmSync(p, { recursive: true, force: true });
fs.writeFileSync(path.join(base, 'checkouts.json'), JSON.stringify({ c: [{ id: 'k1', kind: 'worker', repo: main, path: path.join(base, 'wt', 'other') }] }));
Object.assign(process.env, { RELAY_STATE_DIR: base, RELAY_CHECKOUTS_FILE: path.join(base, 'checkouts.json') });
test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const checkouts = await import('../checkouts.ts');

test('the sweep prunes a checkout whose folder is gone, and keeps a locked one', async () => {
  assert.match(git(main, 'worktree', 'list', '--porcelain'), /prunable/);
  await checkouts.sweep();
  const list = git(main, 'worktree', 'list', '--porcelain');
  assert.ok(!list.includes(gone), 'the unlocked missing checkout is pruned: ' + list);
  assert.ok(list.includes(locked), 'the locked one stays: ' + list);
});
