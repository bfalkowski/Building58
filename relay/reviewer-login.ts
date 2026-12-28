// The reviewer login check (ticket 1999): in a room that is a GitHub App, a reviewer posts with the gh login in its own folder
// (relay/gh-roles.ts, the gh-reviewer folder). When that folder has no hosts.yml with a token, the reviewer cannot post, and its
// idle would look like a quiet review.
//
//   missing(env) -> null, or the reason, when the room is a GitHub App (GITHUB_APP_ID) and the reviewer's hosts.yml is absent or has no oauth_token.
//   check(channel, env) -> the same, and keeps it for Needs you. The reviewer start (relay/checkouts.ts) calls it before the seat's
//     first prompt, so the person is told before the idle tell runs. The seat still starts.
//   needsOf(channel) -> [{ id, kind: 'start-check', line }]: one item while the login is missing. It looks again each time it is
//     asked, so the item goes when the login is made (the next sign-in, relay/github-app.ts). Kept in memory.
// A room that is not a GitHub App has no role folders, so nothing is checked and nothing is shown.
import fs from 'fs';
import path from 'path';
import * as ghRoles from './gh-roles.ts';

const ID = 'start-check|reviewer-login';
const shown: Record<string, string> = {};

function missing(env: Record<string, string | undefined> = process.env): string | null {
  if (!env.GITHUB_APP_ID) return null;
  const folder = ghRoles.dirOf('reviewer', env);
  let text = '';
  try { text = fs.readFileSync(path.join(folder, 'hosts.yml'), 'utf8'); } catch { return 'the reviewer has no gh login: ' + folder + ' has no hosts.yml'; }
  return /oauth_token:\s*\S+/.test(text) ? null : 'the reviewer has no gh login: ' + folder + '/hosts.yml has no token';
}

function check(channel: string, env: Record<string, string | undefined> = process.env): string | null {
  const why = missing(env);
  if (why) shown[channel] = why; else delete shown[channel];
  return why;
}

function needsOf(channel: string, env: Record<string, string | undefined> = process.env) {
  if (!shown[channel]) return [];
  const why = check(channel, env);
  return why ? [{ id: ID, kind: 'start-check', line: 'A reviewer started that cannot post: ' + why + '. It cannot comment or review on GitHub. The relay makes the login at its next GitHub sign-in; if that fails, check the room\'s App key and installation.' }] : [];
}

export { missing, check, needsOf };
