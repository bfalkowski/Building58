// Shared packages: the checkout that task worktrees come from keeps its installed packages, dev tools
// included, so a new Dev finds eslint and the test tools without running an install.
// ensure(top) runs bun install --frozen-lockfile in that checkout when node_modules is missing or was
// installed from a different bun.lock, and stamps node_modules/.room-lock with the git blob id of that bun.lock.
// It runs RELAY_BUN_CMD when set (tests use a stand-in). A checkout without bun.lock is left alone, and a
// failed install leaves no stamp, so the next task tries again and no worktree is linked to a half install.
// matches(top, start) is true when the stamp equals the blob id of bun.lock at the commit a worktree starts
// from. A branch whose lock differs from the stamp gets no link and installs its own, so one Dev's install
// never changes the folder the others run on. Installs in one checkout run one at a time.
// follow(top, base, start) brings the working tree of top to the fetched main when bun.lock differs there,
// by a fast-forward only and only while top is on base with no changes to tracked files, so the stamp and
// the lock at start can agree. Otherwise it does nothing and matches stays false.
// A worktree whose Dev changes bun.lock later replaces its link with its own install (the brief says how).
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { git } from './ref-mend.ts';
import { serial } from './repo-lock.ts';

const LOCK = 'bun.lock';
const STAMP = path.join('node_modules', '.room-lock');
const stampOf = (top) => { try { return fs.readFileSync(path.join(top, STAMP), 'utf8').trim(); } catch (e) { return null; } };
const lockOf = (top) => (fs.existsSync(path.join(top, LOCK)) ? git(top, ['hash-object', LOCK]).catch(() => null) : Promise.resolve(null));

const exec = (cwd) => new Promise<void>((resolve, reject) => {
  execFile(process.env.RELAY_BUN_CMD || process.execPath, ['install', '--frozen-lockfile'], { cwd, timeout: 300000 }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split('\n').pop())) : resolve()));
});

async function ensure(top, run?) {
  const want = await lockOf(top);
  if (!want || stampOf(top) === want) return false;
  return serial(top + '#modules', async () => {
    if (stampOf(top) === want) return false;
    try {
      await (run || exec)(top);
      fs.mkdirSync(path.join(top, 'node_modules'), { recursive: true });
      fs.writeFileSync(path.join(top, STAMP), want + '\n');
      return true;
    } catch (e) { console.error('Could not install packages in ' + top + ': ' + e.message); return false; }
  });
}

async function follow(top, base, start) {
  const theirs = await git(top, ['rev-parse', '--verify', '--quiet', start + ':' + LOCK]).catch(() => null);
  if (!theirs || theirs === await lockOf(top)) return false;
  try {
    if (await git(top, ['symbolic-ref', '--short', 'HEAD']) !== base) return false;
    if (await git(top, ['status', '--porcelain', '--untracked-files=no'])) return false;
    await git(top, ['merge', '--ff-only', '--quiet', start]);
    return true;
  } catch (e) { return false; }
}

async function matches(top, start) {
  const stamp = stampOf(top);
  if (!stamp) return !(await lockOf(top));
  const theirs = await git(top, ['rev-parse', '--verify', '--quiet', start + ':' + LOCK]).catch(() => null);
  return theirs === null ? !(await lockOf(top)) : stamp === theirs;
}

export { ensure, follow, matches, STAMP };
