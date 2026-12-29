// What access the room's sessions run with, for the security officer (relay/security.ts). Names only:
// this file never returns the value of a variable, a token or a key file, and relay/test/security.test.ts
// checks that with made-up keys.
//
//   env          what relay/session-env.ts passes on to each session, takes out, and adds
//   logins       the logins in the home folder a session inherits, such as gh, ssh and aws
//   folders      where each session runs, and the person's Claude Code permission settings
//   rungs        which Lead may merge, start tickets or move the board (article 5)
//   secretCheck  whether the pre-commit hook is on, and what the check finds in the tracked files
//   egress       where the room's HTTPS may go: the proxy's mode (log or enforce) and the hosts it allows, in a container
//   sessionUser  the user sessions run as when it is not the relay's (ROOM_SESSION_USER, relay/session-user.ts), or null
//   gaps         where that is short of article 7, local with the least access
// measure() is a plain function of what it is given, so a test can call it with a made-up home.
import fs from 'fs';
import path from 'path';
import * as sessionEnv from './session-env.ts';
import * as worktreesModule from './worktrees.ts';
const EGRESS_HOSTS = path.join(import.meta.dirname, 'egress-hosts.json');

const word = (v) => String(v).replace(/[^\w.@-]/g, '').slice(0, 64);
const shown = (home, p) => (p === home || p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p);
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return null; } };
const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch (e) { return false; } };
const list = (items) => [...new Set(items.map(word).filter(Boolean))].join(', ');

type Login = [string, Function, Function | null, Function?];
const LOGINS: Login[] = [
  ['gh', (home, env) => path.join(env.GH_CONFIG_DIR || path.join(home, '.config', 'gh'), 'hosts.yml'),
    (text) => { const hosts = list(text.match(/^[^\s#][^:\s]*(?=:\s*$)/gm) || []); return hosts ? 'hosts: ' + hosts : 'no hosts'; }],
  ['git credentials', (home) => path.join(home, '.git-credentials'), () => null],
  ['ssh', (home) => path.join(home, '.ssh'), null, (dir) => {
    let keys = [];
    try { keys = fs.readdirSync(dir).filter((f) => /^id_/.test(f) && !f.endsWith('.pub')).sort(); } catch (e) { /* none */ }
    return keys.length ? 'keys: ' + list(keys) : 'no keys';
  }],
  ['aws', (home, env) => env.AWS_SHARED_CREDENTIALS_FILE || path.join(home, '.aws', 'credentials'),
    (text) => { const p = list((text.match(/^\s*\[([^\]]+)\]/gm) || []).map((x) => x.replace(/[[\]\s]/g, ''))); return p ? 'profiles: ' + p : 'no profiles'; }],
  ['gcloud', (home, env) => env.CLOUDSDK_CONFIG || path.join(home, '.config', 'gcloud'), null, () => null],
  ['npm', (home) => path.join(home, '.npmrc'), (text) => (/_authToken|_auth\s*=|_password/.test(text) ? 'has a token' : 'no token')],
  ['netrc', (home) => path.join(home, '.netrc'), () => null],
  ['docker', (home) => path.join(home, '.docker', 'config.json'), (text) => (/"auths"\s*:\s*\{\s*"/.test(text) ? 'has logins' : 'no logins')]
];
function logins(home, env) {
  return LOGINS.map(([name, where, ofFile, ofDir]) => {
    const p = where(home, env || {});
    const out: Record<string, any> = { name, file: shown(home, p), found: false };
    if (ofDir) { if (!isDir(p)) return out; out.found = true; const d = ofDir(p); if (d) out.detail = d; return out; }
    const text = read(p);
    if (text === null) return out;
    out.found = true;
    const d = ofFile(text);
    if (d) out.detail = d;
    return out;
  });
}

function whereOf(cwd, root) {
  if (/[\\/]\.worktrees[\\/]/.test(cwd) || worktreesModule.isCheckout(cwd)) return 'its own checkout';
  if (cwd === root || cwd.startsWith(root + path.sep)) return 'the relay\'s own folder';
  return 'another folder';
}

function claudeSettings(dir) {
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')) || {}; } catch (e) { return { read: false }; }
  const p = s.permissions || {};
  const n = (v) => (Array.isArray(v) ? v.length : 0);
  return { read: true, defaultMode: typeof p.defaultMode === 'string' ? word(p.defaultMode) : null, additionalDirectories: Array.isArray(p.additionalDirectories) ? p.additionalDirectories.length : 0, allow: n(p.allow), ask: n(p.ask), deny: n(p.deny) };
}

function egress(env) {
  if (env.RELAY_IN_CONTAINER !== '1') return { limit: 'none', note: 'The room does not run in a container, so nothing limits where a session connects.' };
  let hosts = [];
  try { hosts = JSON.parse(fs.readFileSync(EGRESS_HOSTS, 'utf8')).map(word); } catch (e) { hosts = []; }
  const mode = env.EGRESS_MODE === 'enforce' ? 'enforce' : 'log';
  return { limit: mode, hosts, note: mode === 'enforce' ? 'The room has no route out but the egress proxy, which refuses a host off the list (relay/egress-hosts.json) and logs it.' : 'The egress proxy only logs a host off the list ("would refuse") and still lets it through. Set EGRESS_MODE=enforce in .env and run docker compose up -d to refuse it.' };
}

function measure(input) {
  const home = input.home, root = input.root, live = input.live || [];
  const env = sessionEnv.names(input.env || {}, !!input.keysOut);
  const all = logins(home, input.env);
  const found = all.filter((l) => l.found && !/^no /.test(l.detail || ''));
  const sessions = live.map((s) => ({ who: word(s.who || 'a session'), role: s.role || 'session', cwd: shown(home, s.cwd || ''), where: whereOf(s.cwd || '', root) }));
  const claude = input.claude || { read: false };
  const leads = (k) => live.filter((s) => s.role === 'Lead' && (k === 'starts' ? s.starts > 0 : !!s[k])).map((s) => word(s.who || 'the Lead'));
  const rungs = { leadMerges: leads('merge'), leadStarts: leads('starts'), leadMovesBoard: leads('board') };
  const net = egress(input.env || {});
  const sc = input.secretCheck || {};
  const secretCheck = {
    hookOn: sc.hookOn === undefined ? null : !!sc.hookOn,
    found: (sc.found || []).slice(0, 20),
    ci: 'CI runs the check on what each pull request adds, and on every tracked file (Secret scan).',
    caughtNote: 'The relay does not see what the pre-commit hook stopped on a computer, so what it caught before a commit is not counted. Only what the tracked files hold now is.'
  };

  const gaps = [];
  const gap = (what, rung) => gaps.push({ what, waits: rung });
  if (env.loginLike.length) gap('Every session inherits variables that look like logins: ' + env.loginLike.join(', ') + '. Article 7 asks for only the logins its ticket uses.', 'rungs 3 and 4');
  if (found.length) gap('Every session can use these logins in the home folder: ' + found.map((l) => l.name + (l.detail ? ' (' + l.detail + ')' : '')).join('; ') + '. Article 7 asks for only the logins its ticket uses.', 'rungs 3 and 4');
  if (rungs.leadMerges.length) gap('The Lead (' + rungs.leadMerges.join(', ') + ') may merge, with the person\'s full GitHub login, not only the access a merge needs.', 'rung 4');
  if (rungs.leadStarts.length) gap('The Lead (' + rungs.leadStarts.join(', ') + ') may start tickets, and each runs with the person\'s logins.', 'rung 3');
  const own = sessions.filter((s) => s.where === 'the relay\'s own folder');
  if (own.length) gap(own.map((s) => s.who + ' (' + s.role + ')').join(', ') + ' run' + (own.length === 1 ? 's' : '') + ' in the relay\'s own folder, which the global hooks run from, so it can change the running relay\'s files.', 'article 7');
  const other = sessions.filter((s) => s.where === 'another folder');
  if (other.length) gap(other.map((s) => s.who + ' (' + s.role + ')').join(', ') + ' run' + (other.length === 1 ? 's' : '') + ' outside a checkout of its own.', 'article 7');
  if (net.limit === 'log') gap('The room\'s egress proxy is in log mode, so a session can still reach any host over HTTPS: it is logged, not refused.', 'the person sets EGRESS_MODE=enforce');
  if (secretCheck.hookOn === false) gap('The secret check\'s pre-commit hook is off in the relay\'s folder: git core.hooksPath is not .githooks. CI still runs the check.', 'article 7');
  if (secretCheck.found.length) gap('The secret check finds ' + secretCheck.found.length + ' line(s) in the tracked files that look like a key.', 'article 7');
  const apart = (input.env || {}).ROOM_SESSION_USER ? String((input.env || {}).ROOM_SESSION_USER) : null;
  if (!apart) gap('Every session runs as the same user as the relay, so it can read the relay\'s key, its other secrets and its state folder, and change its code. Only the container runs sessions as a user of their own.', 'the person runs an unattended room in the container (README.md)');
  if (claude.defaultMode === 'bypassPermissions') gap('Claude Code\'s default mode is bypassPermissions, so no session asks before it acts.', 'article 7');

  return {
    at: input.now || new Date().toISOString(),
    env: Object.assign(env, { note: 'Names only. A session gets the relay\'s environment, which is the person\'s, without what is removed, and with what is added (relay/session-env.ts). The relay takes its own key out of its environment as it starts (relay/server.ts), so it is not in this list to remove.' }),
    logins: all,
    folders: {
      sessions, claude,
      note: 'The relay passes no permission flag, so each session runs with the person\'s Claude Code settings. ' + (apart
        ? 'Each session runs as the user ' + apart + ', not as the relay: it can read and change the repos, the checkouts and Claude Code\'s folder, but not the relay\'s code, state, keys or processes.'
        : 'The operating system lets a session read and change every file the person\'s user can: those settings and their prompts are the only fence.')
    },
    sessionUser: apart,
    rungs, secretCheck, egress: net, gaps,
    cannotShow: ['logins kept in the macOS keychain or another credential store', 'what each login is allowed to do on its service, such as the scopes of the gh token', 'what a session read or ran: the relay sees hooks, not every command', 'the project settings in each checkout\'s own .claude folder', 'a secret in a saved report that matches none of the secret check\'s patterns and is not a value the relay holds, such as a .netrc password or a key body without its BEGIN line']
  };
}

export { measure, logins, claudeSettings };
