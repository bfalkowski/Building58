// Update's install step: after the relay's folder moves to a new commit, install its packages there when
// the lockfile changed, so the code that starts next finds them. A commit with bun.lock installs with
// bun install --frozen-lockfile on the Bun that runs the relay. A commit from before Building58 moved its
// packages to Bun has only package-lock.json, so a rollback that far installs with npm ci, as it did then.
// A folder that has its dev tools (eslint) gets them again, and the image, which has none, stays without
// them (--production, or npm ci --omit=dev).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { git } = require('./ref-mend.js');

const LOCKS = ['bun.lock', 'package-lock.json'];

const exec = (cwd, cmd) => new Promise((resolve, reject) => {
  const tool = cmd[0] === 'bun' ? process.execPath : cmd[0];
  execFile(tool, cmd.slice(1), { cwd, timeout: 300000, env: Object.assign({}, process.env, { npm_config_audit: 'false', npm_config_fund: 'false' }) }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split('\n').pop())) : resolve()));
});

async function installCommand(dir, to, withTools) {
  const hasBunLock = await git(dir, ['ls-tree', '--name-only', to, '--', 'bun.lock']).then((out) => !!String(out).trim(), () => false);
  if (hasBunLock) return withTools ? ['bun', 'install', '--frozen-lockfile'] : ['bun', 'install', '--frozen-lockfile', '--production'];
  return withTools ? ['npm', 'ci'] : ['npm', 'ci', '--omit=dev'];
}

async function installIfLockChanged(dir, from, to, run) {
  if (from === to) return false;
  const changed = await git(dir, ['diff', '--name-only', from, to, '--', ...LOCKS]);
  if (!changed) return false;
  const withTools = fs.existsSync(path.join(dir, 'node_modules', '.bin', 'eslint'));
  const cmd = await installCommand(dir, to, withTools);
  try { await (run || exec)(dir, cmd); } catch (e) { throw new Error(cmd.slice(0, 2).join(' ') + ' failed in ' + dir + ': ' + e.message); }
  return true;
}

module.exports = { installIfLockChanged };
