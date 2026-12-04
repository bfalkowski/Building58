// One git command at a time that adds, removes or reads the worktrees of a repo (T-1034). A fetch reads every
// worktree's HEAD, and git fails it with "bad object worktrees/<name>/HEAD" when another session's checkout is being
// added or removed in the same repo at that moment. Two reviews that start together made that happen, and one had
// no reviewer. The lock is per repo, keyed by its common git folder, so other repos do not wait.
'use strict';
const fs = require('fs');
const path = require('path');
const { git } = require('./ref-mend.js');

const tails = new Map();

async function keyOf(dir) {
  const raw = path.resolve(dir, await git(dir, ['rev-parse', '--git-common-dir']).catch(() => '.'));
  try { return fs.realpathSync(raw); } catch (e) { return raw; }
}
async function serial(dir, fn) {
  const key = await keyOf(dir);
  const before = tails.get(key) || Promise.resolve();
  const mine = before.then(fn, fn);
  const tail = mine.then(() => {}, () => {});
  tails.set(key, tail);
  tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return mine;
}

module.exports = { serial, held: () => tails.size };
