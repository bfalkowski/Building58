// Update's install step: after the relay's folder moves to a new commit, run npm ci there when
// package-lock.json changed, so the code that starts next finds its packages. It installs runtime
// packages only (docs/constitution.md article 9).
'use strict';
const { execFile } = require('child_process');
const tasks = require('./tasks.js');

const npm = (cwd, args) => new Promise((resolve, reject) => {
  execFile('npm', args, { cwd, timeout: 300000, env: Object.assign({}, process.env, { npm_config_audit: 'false', npm_config_fund: 'false' }) }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split('\n').pop())) : resolve()));
});

async function installIfLockChanged(dir, from, to, run) {
  if (from === to) return false;
  const changed = await tasks.git(dir, ['diff', '--name-only', from, to, '--', 'package-lock.json']);
  if (!changed) return false;
  try { await (run || npm)(dir, ['ci', '--omit=dev']); } catch (e) { throw new Error('npm ci failed in ' + dir + ': ' + e.message); }
  return true;
}

module.exports = { installIfLockChanged };
