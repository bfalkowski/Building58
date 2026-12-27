// Shared packages: the checkout that task worktrees come from keeps its installed packages, dev tools
// included, so a new Dev finds eslint and the test tools without running an install.
// ensure(top) runs bun install --frozen-lockfile in that checkout when node_modules is missing or was
// installed from a different bun.lock, and stamps node_modules/.room-lock with the git blob id of that bun.lock.
// It runs RELAY_BUN_CMD when set (tests use a stand-in). It installs in a new folder per lock, <git dir>/room-modules/<id>,
// from a copy of bun.lock and package.json, then swaps node_modules of top to a link to that folder. A folder
// is never rewritten, a moved real node_modules stays as before-<time>, so a Dev linked to it keeps its packages; folders no worktree links are removed after a swap.
// A checkout without bun.lock is left alone. A failed install leaves no stamp and no folder, so the next task
// tries again and no worktree is linked to a half install; ensure returns the reason, or null when all is well.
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

const dirOf = async (top) => path.join(path.resolve(top, await git(top, ['rev-parse', '--git-common-dir'])), 'room-modules');
const stampIn = (folder) => { try { return fs.readFileSync(path.join(folder, 'node_modules', '.room-lock'), 'utf8').trim(); } catch (e) { return null; } };

async function swap(top, folder, root) {
  const link = path.join(top, 'node_modules');
  let old = null;
  try { old = fs.lstatSync(link); } catch (e) { old = null; }
  if (old && !old.isSymbolicLink()) fs.renameSync(link, path.join(root, 'before-' + Date.now()));
  const next = link + '.next-' + process.pid;
  fs.rmSync(next, { force: true });
  fs.symlinkSync(path.join(folder, 'node_modules'), next);
  fs.renameSync(next, link);
}

async function prune(top, root) {
  const used = (await git(top, ['worktree', 'list', '--porcelain']).catch(() => '')).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
  const keep = new Set<string>(), base = fs.realpathSync(root);
  for (const w of used) { try { keep.add(path.relative(base, fs.realpathSync(path.join(w, 'node_modules'))).split(path.sep)[0]); } catch (e) { continue; } }
  for (const name of fs.readdirSync(root)) if (!keep.has(name) && !name.startsWith('before-')) fs.rmSync(path.join(root, name), { recursive: true, force: true });
}

async function ensure(top, run?) {
  const want = await lockOf(top);
  if (!want || stampOf(top) === want) return null;
  return serial(top + '#modules', async () => {
    if (stampOf(top) === want) return null;
    let folder = null, made = false;
    try {
      const root = await dirOf(top);
      folder = path.join(root, want);
      if (stampIn(folder) !== want) {
        made = true;
        fs.rmSync(folder, { recursive: true, force: true });
        fs.mkdirSync(folder, { recursive: true });
        for (const f of [LOCK, 'package.json', 'bunfig.toml']) if (fs.existsSync(path.join(top, f))) fs.copyFileSync(path.join(top, f), path.join(folder, f));
        await (run || exec)(folder);
        fs.mkdirSync(path.join(folder, 'node_modules'), { recursive: true });
        fs.writeFileSync(path.join(folder, STAMP), want + '\n');
      }
      await swap(top, folder, root);
      await prune(top, root).catch(() => {});
      return null;
    } catch (e) {
      if (folder && made) fs.rmSync(folder, { recursive: true, force: true });
      console.error('Could not install packages in ' + top + ': ' + e.message);
      return e.message || 'the install failed';
    }
  });
}

async function follow(top, base, start) {
  const theirs = await git(top, ['rev-parse', '--verify', '--quiet', start + ':' + LOCK]).catch(() => null);
  if (!theirs || theirs === await lockOf(top)) return false;
  try {
    if (await git(top, ['symbolic-ref', '--short', 'HEAD']) !== base) return false;
    if (await git(top, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no'])) return false;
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
