// Which change to the room's setup a person already chose (relay/setup-files.ts, relay/update.ts). An Update the relay
// starts by itself holds a setup change for the person. When that change reached main through a PR a person merged, or
// approved (the ruleset asks the code owner, the person, to review these paths), it is their choice already, and the
// update pulls it. It reads each commit on main's first-parent line in from..to that touches a setup file, takes the PR
// number from its subject, and asks GitHub for that PR: it must be merged as that very commit, and a person (a GitHub
// User, not a bot) must have merged it or approved it. A commit with no PR number, a PR GitHub does not name, a PR the
// App merged with no person's approval, or any error from git or gh keeps the file held. The App never counts as a person.
//
//   judge(dir, from, to, files) -> { held: files no person approved, approved: [{ file, pr, by, how, sha }] }
import * as tasks from './tasks.ts';
import * as gh from './gh.ts';
import * as setupFiles from './setup-files.ts';

const isPerson = (u) => !!u && u.type === 'User' && !/\[bot\]$/i.test(String(u.login || ''));
const prOf = (subject) => (/#(\d+)/.exec(String(subject || '')) || [])[1] || null;

async function api(dir, route) {
  return JSON.parse(await gh.run(['api', route], { cwd: dir, timeout: 30000 }));
}

async function approverOf(dir, sha, subject) {
  const pr = prOf(subject);
  if (!pr) return null;
  const view = await api(dir, 'repos/{owner}/{repo}/pulls/' + pr);
  if (!view || !view.merged || view.merge_commit_sha !== sha) return null;
  if (isPerson(view.merged_by)) return { pr, by: view.merged_by.login, how: 'merged' };
  const reviews = await api(dir, 'repos/{owner}/{repo}/pulls/' + pr + '/reviews?per_page=100');
  const ok = (Array.isArray(reviews) ? reviews : []).find((r) => r && r.state === 'APPROVED' && isPerson(r.user));
  return ok ? { pr, by: ok.user.login, how: 'approved' } : null;
}

async function judge(dir: string, from: string, to: string, files: string[]) {
  const held = new Set<string>(), approved: any[] = [];
  const wanted = new Set<string>(files);
  try {
    const log = (await tasks.git(dir, ['log', '--first-parent', '--format=%H%x09%s', from + '..' + to, '--', ...files])).split('\n').filter(Boolean);
    for (const line of log) {
      const [sha, ...rest] = line.split('\t');
      const changed = (setupFiles.touches((await tasks.git(dir, ['diff', '--name-only', sha + '^1', sha])).split('\n').filter(Boolean)) as string[]).filter((f) => wanted.has(f));
      let who = null;
      try { who = await approverOf(dir, sha, rest.join('\t')); } catch (e) { who = null; }
      for (const file of changed) {
        if (who) approved.push({ file, sha, ...who });
        else held.add(file);
      }
    }
  } catch (e) { return { held: [...wanted], approved: [] }; }
  for (const f of files) if (!held.has(f) && !approved.some((a) => a.file === f)) held.add(f);
  return { held: [...held], approved };
}

export { judge, prOf, isPerson };
