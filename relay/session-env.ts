// The environment the relay gives each Claude Code session it starts (relay/terminal.ts), and the same
// thing as names only, for the security officer (relay/access.ts). One list, so the report says what
// the sessions really get.
//
// A session gets the relay's own environment, which is the person's, with these taken out:
//   the relay's key and settings, and the alert address (a webhook address can be a secret), so a session cannot act as the relay or as the person's room page, and
//   the database's connection string and password (the postgres store, relay/store-start.ts), so no session can reach the database, and
//   the GitHub App's private key in a container, so a session gets only the App's one-hour token
//   the variables of a Claude Code session that started the relay. A child session saves no
//   conversation, so it could never be brought back.
// With the setting Keep keys out of each session (relay/config.ts, RELAY_SESSION_KEYS, ticket 2302, epic 2284 part 4) on, build also takes out
//   every RELAY_JIRA_ variable (the Jira token, user, address and room user), so a session reads no Jira key and calls the relay for what Jira holds, and
//   GH_TOKEN and GITHUB_TOKEN when the room is a GitHub App and the session has a role folder of its own (set.GH_CONFIG_DIR, a Dev or a reviewer, relay/gh-roles.ts), so it has only its role's one-hour token in that folder, which gh and git's credential helper read.
//   A Lead, PM, manager, officer or plain session has no role folder, so it keeps GH_TOKEN: taking it out would leave it gh's default folder, the relay's own wider login.
//   The way back is one step: the setting off, and the next session starts with them as before. Where the room has no App, GH_TOKEN is the only GitHub login, so it stays.
//   CLAUDE_CODE_OAUTH_TOKEN and ANTHROPIC_API_KEY stay: Claude Code itself needs them.
// and the room's own variables added: for a Dev or a reviewer in a room that is a GitHub App, GH_CONFIG_DIR, the
// folder of its own gh login, a token with fewer permissions than the App has (relay/gh-roles.ts), and its desk, channel, ticket token and where to send its hooks, and
// for a seat in a round of a game, OFFICE_SEAT and OFFICE_PLAY (relay/games.ts).
//
// gitEnv gives a session that runs as the session user (relay/session-user.ts), whose home is not the relay's,
// what the relay's user got at start (relay/container-setup.ts) and the session's home lacks: the git name and
// email, and, with GH_TOKEN or a GitHub App, gh as git's credential helper for github.com, so commit, push and
// gh pr create work (ticket 1515). It uses git's own environment config (GIT_CONFIG_COUNT), so it needs no file
// in a checkout or a home, and each session start reads the identity again.
//
// slotGate adds the test slot gate (relay/test/slot-gate.js) to NODE_OPTIONS, after what the person
// set there, unless TEST_SLOTS is 0. NODE_OPTIONS names a stub in the room's state folder (with a session user,
// in ROOM_SHARED_DIR, mode 644, since the session user cannot read the state folder), and the stub
// loads the gate only if it is still there, since a session can outlive the code that started it, as
// after a rollback, and node does not start when NODE_OPTIONS names a file that is gone. The stub is an ES module
// that NODE_OPTIONS loads with --import, so a session's node must be 20.6 or later.
import fs from 'fs';
import { execFileSync } from 'child_process';
import path from 'path';
import { pathToFileURL } from 'url';
import * as files from './store.ts';
import * as sessionUser from './session-user.ts';
import * as ghRoles from './gh-roles.ts';

const GATE = path.join(import.meta.dirname, 'test', 'slot-gate.js');

const RELAY = ['RELAY_KEY', 'OFFICE_RELAY_KEY', 'GITHUB_APP_PRIVATE_KEY', 'RELAY_TICKET_KEY', 'RELAY_TERMINAL', 'RELAY_KEY_RANDOM',
  'RELAY_WORKER', 'RELAY_SUPERVISED', 'RELAY_HOST_SOCKET', 'RELAY_ALERT_URL', 'NTFY_URL', 'NTFY_TOPIC', 'NTFY_TOKEN',
  'RELAY_DATABASE_URL', 'POSTGRES_PASSWORD'];
const INHERITED = ['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'AI_AGENT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN'];
const REMOVED = RELAY.concat(INHERITED);
const ADDED = ['GH_CONFIG_DIR', 'NODE_OPTIONS', 'OFFICE_CHANNEL', 'OFFICE_HOOK_URL', 'OFFICE_PANEL_CHANNEL', 'OFFICE_PLAY', 'OFFICE_SEAT', 'OFFICE_TERMINAL_ID', 'OFFICE_TICKET_TOKEN', 'OFFICE_TICKET_URL'];
const LOGIN_LIKE = /TOKEN|SECRET|PASSW|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL|_AUTH|AUTH_|SESSION_?KEY|_PAT$/i;

const JIRA = /^RELAY_JIRA_/;
const GITHUB_LOGIN = ['GH_TOKEN', 'GITHUB_TOKEN'];

function keyNames(base, on, roleLogin) {
  if (!on) return [];
  const own = roleLogin && base && base.GITHUB_APP_ID ? GITHUB_LOGIN : [];
  return Object.keys(base || {}).filter((n) => JIRA.test(n)).concat(own.filter((n) => base[n] !== undefined));
}

function build(base, set, keysOut = false) {
  const env = Object.assign({}, base);
  for (const name of REMOVED.concat(keyNames(base, keysOut, !!(set && set.GH_CONFIG_DIR)))) delete env[name];
  return Object.assign(env, set);
}

function slotGate(base, stateDir) {
  if (String(base.TEST_SLOTS) === '0') return {};
  const shared = sessionUser.shared(base);
  const stub = path.join(shared || stateDir, 'slot-gate.mjs');
  const code = 'try { await import(' + JSON.stringify(pathToFileURL(GATE).href) + "); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }\n";
  files.write(stub, code);
  if (shared) fs.chmodSync(stub, 0o644);
  return { NODE_OPTIONS: [base.NODE_OPTIONS, '--import=' + JSON.stringify(stub)].filter(Boolean).join(' ') };
}

const ghEnv = ghRoles.ghEnv;

function gitEnv(base: Record<string, string | undefined>): Record<string, string> {
  if (!sessionUser.on(base)) return {};
  const entries: [string, string][] = [];
  try {
    const out = execFileSync('git', ['config', '--global', '--null', '--get-regexp', '^user\\.(name|email)$'], { env: { ...base, GIT_CONFIG_GLOBAL: undefined }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    for (const item of out.split('\0').filter(Boolean)) {
      const at = item.indexOf('\n');
      entries.push([item.slice(0, at), item.slice(at + 1)]);
    }
  } catch (e) { entries.length = 0; }
  if (base.GH_TOKEN || base.GITHUB_APP_ID) entries.push(['credential.https://github.com.helper', '!gh auth git-credential']);
  if (!entries.length) return {};
  const first = Number(base.GIT_CONFIG_COUNT) > 0 ? Math.floor(Number(base.GIT_CONFIG_COUNT)) : 0;
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(first + entries.length) };
  entries.forEach(([key, value], i) => { env['GIT_CONFIG_KEY_' + (first + i)] = key; env['GIT_CONFIG_VALUE_' + (first + i)] = value; });
  return env;
}

function names(base, keysOut = false) {
  const has = Object.keys(base || {});
  const gone = REMOVED.concat(keyNames(base, keysOut, true));
  const passedOn = has.filter((n) => !gone.includes(n) && !ADDED.includes(n)).sort();
  return {
    removed: has.filter((n) => gone.includes(n)).sort(),
    added: ADDED.slice(),
    passedOn,
    loginLike: passedOn.filter((n) => LOGIN_LIKE.test(n))
  };
}

export { ghEnv, gitEnv, build, names, slotGate, REMOVED, ADDED, LOGIN_LIKE };
