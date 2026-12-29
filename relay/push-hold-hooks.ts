// The push hold in a repo that does not run .githooks/pre-push (T-221). push-hold.ts sync() calls
// ensure() when it writes a mark. ensure() gives the task's own worktree a hooks folder, office-hooks in
// its git folder, and points that worktree's core.hooksPath at it (git config --worktree, which turns on
// extensions.worktreeConfig for the repo; no other worktree, and not the main checkout, changes its
// hooksPath). Each hook there runs the repo's own hook of the same name with the same arguments and
// input, from the folder core.hooksPath named before, else the repo's hooks folder. pre-push first runs
// push-hold.ts --pre-push, when the mark is there. A repo whose pre-push already runs push-hold.ts, as
// Building58's does, still gets the folder, and its pre-push does not run the hold twice.
// prepare-commit-msg adds the trailers Room-Role, Room-Ticket and Room-Session to a commit, from the
// ROOM_ROLE, ROOM_TICKET and ROOM_SESSION a session starts with (relay/terminal.ts), so history says which
// role, ticket and session made it. It skips a commit with no ROOM_ROLE, and a merge, squash, amend,
// cherry-pick or rebase, which git tells it by its arguments, a state folder, or --amend on git's command line (git gives no argument for commit --amend -m).
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const FOLDER = 'office-hooks';
const ORIG = 'orig';
const HOOKS = ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
  'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-auto-gc', 'post-rewrite',
  'reference-transaction', 'post-index-change', 'sendemail-validate'];

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const quote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

const TRAILERS = [
  'trailers=; [ -n "$3" ] && trailers=no',
  'parent="$(tr "\\000" " " < "/proc/$PPID/cmdline" 2>/dev/null || ps -o args= -p "$PPID" 2>/dev/null)"',
  'case " $parent " in *" --amend "*) trailers=no ;; esac',
  'case "$2" in ""|message|template) ;; *) trailers=no ;; esac',
  'for state in rebase-merge rebase-apply CHERRY_PICK_HEAD REVERT_HEAD; do [ -e "$(git rev-parse --git-path "$state" 2>/dev/null)" ] && trailers=no; done',
  'if [ -z "$trailers" ] && [ -n "$ROOM_ROLE" ]; then',
  '  git interpret-trailers --in-place --if-exists doNothing --trailer "Room-Role=$ROOM_ROLE" ${ROOM_TICKET:+--trailer "Room-Ticket=$ROOM_TICKET"} ${ROOM_SESSION:+--trailer "Room-Session=$ROOM_SESSION"} "$1" || true',
  'fi'
].join('\n') + '\n';

function script(name, pushHold, holds = true) {
  const run = 'orig="$(cat "$dir/' + ORIG + '")"\n';
  if (name !== 'pre-push') {
    const first = name === 'prepare-commit-msg' ? TRAILERS : '';
    return '#!/bin/sh\ndir="$(cd "$(dirname "$0")" && pwd)"\n' + run + first + '[ -x "$orig/' + name + '" ] || exit 0\nexec "$orig/' + name + '" "$@"\n';
  }
  return '#!/bin/sh\ndir="$(cd "$(dirname "$0")" && pwd)"\n' + run +
    'input="$(cat)"\n' +
    (holds ? 'if [ -f "$dir/../office-push-hold.json" ]; then\n' +
    '  printf \'%s\\n\' "$input" | ' + quote(process.execPath) + ' ' + quote(pushHold) + ' --pre-push "$1" || exit 1\n' +
    'fi\n' : '') +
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
  try { return /push-hold\.[jt]s/.test(fs.readFileSync(path.join(orig, 'pre-push'), 'utf8')); } catch (e) { return false; }
}

function ensure(worktree, dir) {
  try {
    const ours = path.join(dir, FOLDER);
    const pushHold = path.join(import.meta.dirname, 'push-hold.ts');
    const orig = originalOf(worktree, dir, ours);
    const holds = !runsHold(orig);
    const wanted = script('pre-push', pushHold, holds);
    const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; } };
    if (read(path.join(dir, 'config.worktree')).includes(ours) && read(path.join(ours, 'pre-push')) === wanted && read(path.join(ours, 'prepare-commit-msg')) === script('prepare-commit-msg', pushHold) && read(path.join(ours, ORIG))) return false;
    fs.mkdirSync(ours, { recursive: true });
    fs.writeFileSync(path.join(ours, ORIG), orig + '\n');
    for (const name of HOOKS) fs.writeFileSync(path.join(ours, name), script(name, pushHold, holds), { mode: 0o755 });
    git(worktree, ['config', 'extensions.worktreeConfig', 'true']);
    git(worktree, ['config', '--worktree', 'core.hooksPath', ours]);
    return true;
  } catch (e) { return false; }
}

export { ensure, FOLDER };
