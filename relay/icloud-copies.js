// iCloud and Finder copy a file in a synced folder under the same name plus " 2" (relay/autopilot 2.js beside
// relay/autopilot.js), and a folder the same way. Such a copy of a tracked file is no work. This finds them:
//   copiesIn(dir) -> the paths, relative to the checkout, of untracked files whose name, or the name of a
//                    folder above them, is a tracked name plus " N" before the extension. A file git ignores is
//                    not listed, and a tracked file is never one.
//   isCopy(file, tracked) -> whether one path is such a copy of a path in the Set tracked.
// The merge hold (relay/merge-hold.js) leaves them out of "uncommitted changes", eslint.config.js leaves them out
// of lint, and Needs you names them, with a button that moves them away.
//   note(dir, files) and seen(dir) keep what the last look found, so Needs you asks git nothing.
//   moveAway(dir) -> { moved, to } moves each copy under <git dir>/icloud-copies/<time>/ with its folders kept, so
//                    nothing is deleted. It looks again first, so a file that is no longer a copy stays.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const COPY = /^(.*?) \d+(\.[^. /]+)?$/;
const git = (dir, args) => execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
const lines = (out) => out.split('\0').filter(Boolean);

function isCopy(file, tracked) {
  const parts = file.split('/');
  return parts.some((part, i) => {
    const m = COPY.exec(part);
    return !!m && tracked.has(parts.slice(0, i).concat(m[1] + (m[2] || ''), ...parts.slice(i + 1)).join('/'));
  });
}

function copiesIn(dir) {
  const others = lines(git(dir, ['ls-files', '--others', '--exclude-standard', '-z']));
  if (!others.length) return [];
  const tracked = new Set(lines(git(dir, ['ls-files', '-z'])));
  return others.filter((f) => isCopy(f, tracked));
}

const kept = new Map();
const note = (dir, files) => { if (files && files.length) kept.set(dir, files.slice()); else kept.delete(dir); };
const seen = (dir) => (dir && kept.get(dir)) || [];

function moveAway(dir) {
  const files = copiesIn(dir);
  const to = path.join(path.resolve(dir, git(dir, ['rev-parse', '--git-dir']).trim()), 'icloud-copies', String(Date.now()));
  const moved = [];
  try {
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
      fs.renameSync(path.join(dir, f), path.join(to, f));
      moved.push(f);
    }
  } finally { note(dir, files.filter((f) => !moved.includes(f))); }
  return { moved, to };
}

module.exports = { copiesIn, isCopy, note, seen, moveAway };
