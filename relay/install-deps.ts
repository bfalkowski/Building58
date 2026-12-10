// Update's install step: after the relay's folder moves to a new commit, install its packages there when
// the lockfile changed, so the code that starts next finds them. A commit with bun.lock installs with
// bun install --frozen-lockfile on the Bun that runs the relay, or on RELAY_BUN_CMD when it is set (tests
// set it to a stand-in). A commit from before Building58 moved its packages to Bun has only
// package-lock.json and needs Node, which the room no longer has, so the install refuses it and runs
// nothing; roll back the image to 0.6.x instead. A folder that has its dev tools (eslint) gets them
// again, and the image, which has none, stays without them (--production).
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { git } from './ref-mend.ts';

const LOCKS = ['bun.lock', 'package-lock.json'];

const exec = (cwd, cmd) => new Promise<void>((resolve, reject) => {
  execFile(process.env.RELAY_BUN_CMD || process.execPath, cmd.slice(1), { cwd, timeout: 300000 }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split('\n').pop())) : resolve()));
});

async function installCommand(dir, to, withTools) {
  const hasBunLock = await git(dir, ['ls-tree', '--name-only', to, '--', 'bun.lock']).then((out) => !!String(out).trim(), () => false);
  if (!hasBunLock) throw new Error(to.slice(0, 7) + ' is from before Building58 moved to Bun and needs Node, which this room does not have. Roll back the image to 0.6.x instead.');
  return withTools ? ['bun', 'install', '--frozen-lockfile'] : ['bun', 'install', '--frozen-lockfile', '--production'];
}

async function installIfLockChanged(dir, from, to, run?) {
  if (from === to) return false;
  const changed = await git(dir, ['diff', '--name-only', from, to, '--', ...LOCKS]);
  if (!changed) return false;
  const withTools = fs.existsSync(path.join(dir, 'node_modules', '.bin', 'eslint'));
  const cmd = await installCommand(dir, to, withTools);
  try { await (run || exec)(dir, cmd); } catch (e) { throw new Error(cmd.slice(0, 2).join(' ') + ' failed in ' + dir + ': ' + e.message); }
  return true;
}

export { installIfLockChanged };
