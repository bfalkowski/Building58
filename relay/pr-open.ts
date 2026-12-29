// The relay opens a task's PR itself when its Dev could not (ticket 2017). The rule is relay/pr-open-plan.ts: a Dev's turn has ended with its
// branch pushed, commits ahead of its base and no PR. Claude Code's auto mode can refuse a Dev's gh pr create with no detail, and then the
// pushed work waits for a person. The PR watch (relay/pr-watch.ts) calls openFor on each look, so it happens within one PR watch interval.
//
//   openFor(task, devState, idleMs, stopped, tries) -> { url } | { error } | {}
//     tries is { head, n }, what the caller kept: the relay tries a head TRIES times, so a refusal is not repeated every look and a network
//     failure still gets another look.
//     Reads the checkout: the branch is pushed when HEAD is origin/<branch>, the commits ahead are those HEAD has and origin/<base> has not.
//     Asks GitHub for an open PR on the branch first, and opens none when there is one. The body is BODY_FILE in the checkout (the Dev
//     writes it with the Write tool, so a refused command does not lose it), else the commit messages. The PR is made by the room's App
//     through relay/gh.ts, from the branch, and the caller gives the task its link.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import * as gh from './gh.ts';
import { planOf, BODY_FILE, TRIES } from './pr-open-plan.ts';

const git = (cwd, args) => new Promise<string>((resolve, reject) => execFile('git', ['-C', cwd].concat(args), { timeout: 10000, maxBuffer: 16 * 1024 * 1024 }, (e, out) => (e ? reject(e) : resolve(String(out).trim()))));
const tryGit = (cwd, args) => git(cwd, args).catch(() => '');

async function factsOf(task) {
  const dir = task.worktree, remote = 'origin/';
  const head = await tryGit(dir, ['rev-parse', 'HEAD']);
  const pushed = !!head && head === await tryGit(dir, ['rev-parse', '--verify', '-q', 'refs/remotes/' + remote + task.branch]);
  const base = (await tryGit(dir, ['rev-parse', '--verify', '-q', 'refs/remotes/' + remote + task.base])) ? remote + task.base : task.base;
  const ahead = pushed ? Number(await tryGit(dir, ['rev-list', '--count', base + '..HEAD'])) || 0 : 0;
  const commits = ahead ? await tryGit(dir, ['log', '--reverse', '--format=%B', base + '..HEAD']) : '';
  let bodyFile = '';
  try { bodyFile = fs.readFileSync(path.join(dir, BODY_FILE), 'utf8'); } catch (e) { bodyFile = ''; }
  return { head, pushed, ahead, commits, bodyFile };
}

const PR_LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/;

async function openFor(task, devState, idleMs, stopped, tries = null) {
  if (!task.worktree || !task.branch || !fs.existsSync(task.worktree)) return {};
  const facts = await factsOf(task);
  const plan = planOf({ pr: task.pr, stopped, dev: devState, idleMs, pushed: facts.pushed, ahead: facts.ahead, bodyFile: facts.bodyFile, commits: facts.commits, ticket: task.ticket, jiraKey: task.jiraKey, title: task.title, tried: !!tries && tries.head === facts.head && tries.n >= TRIES });
  if (plan.act !== 'open') return { why: plan.why, head: facts.head };
  try {
    const open = JSON.parse(await gh.run(['pr', 'list', '--head', task.branch, '--state', 'open', '--json', 'url,headRefName,isCrossRepository'], { cwd: task.worktree, timeout: 20000 }));
    if (open.some((p) => p.headRefName === task.branch && !p.isCrossRepository)) return { head: facts.head };
    const out = await gh.run(['pr', 'create', '--head', task.branch, '--base', task.base, '--title', plan.title, '--body-file', '-'], { cwd: task.worktree, input: plan.body, timeout: 60000 });
    const url = (String(out).match(PR_LINK) || [])[0];
    return url ? { url, from: plan.from, head: facts.head } : { error: 'gh pr create printed no PR link: ' + String(out).slice(0, 200), head: facts.head };
  } catch (e) { return { error: e.message, head: facts.head }; }
}

export { openFor, BODY_FILE };
