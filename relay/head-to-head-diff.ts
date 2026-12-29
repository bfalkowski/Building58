// The text of one side's diff for the head-to-head comparison (relay/head-to-head-compare.ts diffOf reads it): `git diff -U0` of
// the task's branch against its merge base with the task's base, run in the task's checkout, or in the repo when the checkout is
// gone. It reads committed work only, so a Dev's loose edits are not counted. A branch git cannot read gives null, and the
// comparison shows no diff for that side. An answer is kept for one minute for each task and branch, so a Board that polls does
// not run git on each poll.
import { execFile } from 'child_process';
import fs from 'fs';
import { baseRefLater } from './base-ref.ts';

const KEEP_MS = 60 * 1000;
const kept = new Map<string, { at: number; text: string | null }>();
const git = (cwd, args) => new Promise<string>((resolve, reject) => execFile('git', ['--no-optional-locks'].concat(args), { cwd, timeout: 15000, maxBuffer: 64 * 1024 * 1024 }, (e, out) => (e ? reject(e) : resolve(String(out)))));

async function textOf(task, now = Date.now()) {
  const cwd = [task && task.worktree, task && task.repo].find((d) => d && fs.existsSync(d));
  if (!cwd || !task.branch || !task.base) return null;
  const key = cwd + '\n' + task.branch;
  const was = kept.get(key);
  if (was && now - was.at < KEEP_MS) return was.text;
  let text: string | null = null;
  try {
    const ref = (await baseRefLater(cwd, task.base)) || task.base;
    const mb = (await git(cwd, ['merge-base', ref, task.branch])).trim();
    if (mb) text = await git(cwd, ['diff', '-U0', '--no-renames', mb + '..' + task.branch]);
  } catch (e) { text = null; }
  kept.set(key, { at: now, text });
  return text;
}

export { textOf, KEEP_MS };
