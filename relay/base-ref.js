// The base ref of a task: one place that finds refs/remotes/<remote>/<base>, so relay/autopilot.js
// (giveVerdict) and relay/push-hold.js (check, which also runs in the Dev's checkout) cannot drift.
// It tries the task's remote first, then origin. See docs/manual/roles.html#push-hold.
'use strict';
const { execFileSync } = require('child_process');

function resolve(git, ref) {
  try { return git(['rev-parse', '--verify', '--quiet', ref]) || null; } catch (e) { return null; }
}

function baseRef(git, base, remote) {
  return resolve(git, 'refs/remotes/' + (remote || 'origin') + '/' + base) || resolve(git, 'refs/remotes/origin/' + base);
}

function gitIn(cwd) {
  return (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
}

function remoteOf(git, base) {
  try { return git(['config', 'branch.' + base + '.remote']) || 'origin'; } catch (e) { return 'origin'; }
}

module.exports = { baseRef, remoteOf, gitIn };
