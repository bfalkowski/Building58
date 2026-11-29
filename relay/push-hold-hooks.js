// The push hold in a repo that does not run .githooks/pre-push (T-221). push-hold.js sync() calls
// ensure() when it writes a mark. ensure() gives the task's own worktree a hooks folder, office-hooks in
// its git folder, and points that worktree's core.hooksPath at it (git config --worktree, which turns on
// extensions.worktreeConfig for the repo; no other worktree, and not the main checkout, changes its
// hooksPath). Each hook there runs the repo's own hook of the same name with the same arguments and
// input, from the folder core.hooksPath named before, else the repo's hooks folder. pre-push first runs
// push-hold.js --pre-push, when the mark is there. A repo whose pre-push already runs push-hold.js, as
// Building58's does, is left alone. See docs/manual/roles.html#push-hold.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FOLDER = 'office-hooks';
const ORIG = 'orig';
const HOOKS = ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
  'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-auto-gc', 'post-rewrite',
  'reference-transaction', 'post-index-change', 'sendemail-validate'];

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const quote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

function script(name, pushHold) {
  const run = 'orig="$(cat "$dir/' + ORIG + '")"\n';
  if (name !== 'pre-push') {
    return '#!/bin/sh\ndir="$(cd "$(dirname "$0")" && pwd)"\n' + run + '[ -x "$orig/' + name + '" ] || exit 0\nexec "$orig/' + name + '" "$@"\n';
  }
  return '#!/bin/sh\ndir="$(cd "$(dirname "$0")" && pwd)"\n' + run +
    'input="$(cat)"\n' +
    'if [ -f "$dir/../office-push-hold.json" ]; then\n' +
    '  printf \'%s\\n\' "$input" | node ' + quote(pushHold) + ' --pre-push "$1" || exit 1\n' +
    'fi\n' +
    '[ -x "$orig/pre-push" ] || exit 0\n' +
    'printf \'%s\\n\' "$input" | "$orig/pre-push" "$@"\n';
}

function originalOf(worktree, dir, ours) {
  let set = '';
  try { set = git(worktree, ['config', '--get', 'core.hooksPath']); } catch (e) { set = ''; }
  if (set && path.resolve(worktree, set) !== ours) return path.resolve(worktree, set);
  let kept = '';
  try { kept = fs.readFileSync(path.join(ours, ORIG), 'utf8').trim(); } catch (e) { kept = ''; }
  if (kept) return kept;
  return path.resolve(worktree, git(worktree, ['rev-parse', '--git-common-dir']), 'hooks');
}

function runsHold(orig) {
  try { return /push-hold\.js/.test(fs.readFileSync(path.join(orig, 'pre-push'), 'utf8')); } catch (e) { return false; }
}

function ensure(worktree, dir) {
  try {
    const ours = path.join(dir, FOLDER);
    const pushHold = path.join(__dirname, 'push-hold.js');
    const wanted = script('pre-push', pushHold);
    const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; } };
    if (read(path.join(dir, 'config.worktree')).includes(ours) && read(path.join(ours, 'pre-push')) === wanted && read(path.join(ours, ORIG))) return false;
    const orig = originalOf(worktree, dir, ours);
    if (runsHold(orig)) return false;
    fs.mkdirSync(ours, { recursive: true });
    fs.writeFileSync(path.join(ours, ORIG), orig + '\n');
    for (const name of HOOKS) fs.writeFileSync(path.join(ours, name), script(name, pushHold), { mode: 0o755 });
    git(worktree, ['config', 'extensions.worktreeConfig', 'true']);
    git(worktree, ['config', '--worktree', 'core.hooksPath', ours]);
    return true;
  } catch (e) { return false; }
}

module.exports = { ensure, FOLDER };
