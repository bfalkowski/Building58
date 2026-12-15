// Prune the checkouts of a repo whose folder is gone (git worktree prune). Git removes only an entry whose folder
// is missing, and keeps a locked one, so a Dev's work is never touched. The room runs it on each repo it knows
// when it starts, so the list of checkouts, and the settings a Dev starts with, do not grow without end. It runs
// under the repo's lock (relay/repo-lock.ts) and a failure on one repo is logged and does not stop the next.
import fs from 'fs';
import { git } from './ref-mend.ts';
import { serial } from './repo-lock.ts';

async function pruneGone(repos: string[], log = (m) => console.error(m)) {
  for (const repo of Array.from(new Set(repos)).filter((r) => r && fs.existsSync(r))) {
    try { await serial(repo, () => git(repo, ['worktree', 'prune'])); } catch (e) { log('Could not prune the checkouts of ' + repo + ': ' + e.message); }
  }
}

export { pruneGone };
