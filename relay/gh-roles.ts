// What each kind of session may do on GitHub, and where its gh login is kept (ticket 1260).
// The room's GitHub App has all the permissions the room needs, and the relay's own login (Autopilot, the
// merge, labels, tickets) keeps them, in gh's default folder. A Dev or a reviewer gets a token the App
// asks GitHub for with fewer permissions and only the repos in ROOM_REPOS (relay/github-app.ts):
//   dev       contents write (push), pull requests write (open, comment), issues write (tickets), and read
//             of checks, statuses and actions (CI logs). No workflow files, no actions write.
//   reviewer  contents read, pull requests write (comments, reviews), issues write (gh pr comment posts
//             as an issue comment), and read of checks and statuses. No push.
// GitHub's merge endpoint asks for contents write and pull requests write, the same as a push and a pull
// request, so the dev token can merge on its own permissions. A token cannot stop that. A ruleset on main
// that only a second App may bypass can (see the pull request of ticket 1260).
//
// Each role's login is in its own folder next to gh's: gh-dev and gh-reviewer, or with a session user in
// ROOM_SHARED_DIR, since the relay writes it and the session user reads it. ghEnv() is the GH_CONFIG_DIR
// a session of that role gets (relay/session-env.ts), only when the room is a GitHub App. All sessions
// share one user, so the folders keep a role's token out of its own gh, not out of another role's reach.
import os from 'os';
import path from 'path';
import * as sessionUser from './session-user.ts';

const PERMISSIONS: Record<string, Record<string, string>> = {
  dev: { contents: 'write', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', actions: 'read', metadata: 'read' },
  reviewer: { contents: 'read', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', metadata: 'read' }
};
const ROLES = Object.keys(PERMISSIONS);

function dirOf(role: string, env: Record<string, string | undefined>, home?: string): string {
  const shared = sessionUser.shared(env);
  if (shared) return path.join(shared, 'gh-' + role);
  const own = env.GH_CONFIG_DIR || path.join(home || os.homedir(), '.config', 'gh');
  return path.join(path.dirname(own), 'gh-' + role);
}

function repoNames(env: Record<string, string | undefined>): string[] {
  const names = String(env.ROOM_REPOS || '').split(/[\s,]+/).filter(Boolean).map((r) => (r.includes('/') ? r.split('/')[1] : r).replace(/\.git$/, ''));
  return [...new Set(names)];
}

function ghEnv(role: string | null, env: Record<string, string | undefined>): Record<string, string> {
  if (!role || !ROLES.includes(role) || !env.GITHUB_APP_ID) return {};
  return { GH_CONFIG_DIR: dirOf(role, env) };
}

export { PERMISSIONS, ROLES, dirOf, repoNames, ghEnv };
