// Which GitHub repo a folder is a clone of, as owner/name in lower case, from its origin remote.
// Two clones of one repo share it, so the relay can tell that a merge landed in its own repo even when
// the task works in another folder. See docs/manual/running.html#update.
'use strict';
const { execFileSync } = require('child_process');

const REMOTE = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;

function nameOf(url) {
  const m = REMOTE.exec(String(url || '').trim());
  return m ? (m[1] + '/' + m[2]).toLowerCase() : null;
}
function githubOf(dir) {
  if (!dir) return null;
  try { return nameOf(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })); } catch (e) { return null; }
}

module.exports = { githubOf, nameOf };
