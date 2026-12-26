// Prune the checkouts of a repo whose folder is gone (git worktree prune). Git removes only an entry whose folder
// is missing, and keeps a locked one, so a Dev's work is never touched. The room runs it on each repo it knows
// when it starts, so the list of checkouts, and the settings a Dev starts with, do not grow without end. It runs
// under the repo's lock (relay/repo-lock.ts). A failure on one repo, or a repo that takes longer than LIMIT (a hung
// git, or the lock held by a command that does not end), is logged and does not delay the next.
import fs from 'fs';
import { git } from './ref-mend.ts';
import { serial } from './repo-lock.ts';

const LIMIT = 15000;

function within<T>(work: Promise<T>, limit: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('it took longer than ' + limit + ' ms')), limit); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function pruneGone(repos: string[], log = (m) => console.error(m), limit = LIMIT) {
  for (const repo of Array.from(new Set(repos)).filter((r) => r && fs.existsSync(r))) {
    try { await within(serial(repo, () => git(repo, ['worktree', 'prune'], { timeout: limit })), limit); } catch (e) { log('Could not prune the checkouts of ' + repo + ': ' + e.message); }
  }
}

export { pruneGone, LIMIT };
