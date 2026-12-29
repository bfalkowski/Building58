// Claude Code's own sandbox (bubblewrap on Linux) for the shell commands of a room session, epic 2284 part 3.
// Off until the setting Sandbox each session's shell commands is on (relay/config.ts, RELAY_SESSION_SANDBOX).
// It fences only what a session's Bash tool runs. Claude Code itself, its hooks, and the relay are not inside it,
// so traces, transcripts and metrics stay readable by the relay.
//
// forSession(o) returns the "sandbox" block that goes in the session's --settings (relay/terminal.ts):
//   writes     the session's checkout, and the git folder it shares with its main checkout (a worktree's commits,
//              branches and index live there). Claude Code adds its own temp folder for the session. Nothing else.
//   reads      refused for the state folder, the folder that holds the main checkout of the repo (its repos folder),
//              except the checkout and the shared git folder, which are allowed back in (Claude Code lets
//              allowRead win inside a denied folder), so other checkouts, the tokens in the state folder and .env
//              stay closed.
//   escape     allowUnsandboxedCommands is false: a command that fails in the sandbox is not offered a way out.
//   network    only the hosts on the egress list (relay/egress-hosts.json), the same list the egress proxy
//              enforces, so the sandbox adds no host of its own.
//   excluded   the room's own tool, ticket.ts, which must reach the relay on localhost and runs with the session's
//              token only. This is the one command outside the sandbox, and it is excluded by its full path in the relay's own folder only.
//              A relative relay/ticket.ts is a file in the session's own checkout, which it can write, so excluding it would let a session run anything outside the sandbox.
// probe() says whether bubblewrap can make the namespaces it needs here, once, by running it. Where it cannot,
// sessions start as before and the relay logs why (docs/manual/session-sandbox.md). A container usually needs
// the package bubblewrap, and a seccomp profile that lets an unprivileged user make a user namespace: that is a
// Dockerfile and compose change only the person merges, and nothing here makes it.
// Game seats (a round's session, relay/games.ts) get no block: they run inside seatBoundary.wrap (sandbox-exec) already.
// off(env) is the way back in one step: the setting off, and the next session starts with no sandbox block.
// Every function returns a value and never throws.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { loadHosts } from './egress-proxy.ts';

const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
const uniq = (list) => [...new Set(list.filter(Boolean))];
const ticketTool = (relayDir) => ['bun', 'node'].map((run) => run + ' ' + path.join(relayDir, 'ticket.ts'));

function commonGitDir(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
    return out ? real(out) : null;
  } catch (e) { console.error('Could not find the git folder of ' + cwd + ', so its session may not commit inside the sandbox: ' + (e.message || e).toString().split('\n')[0]); return null; }
}

function hostsOf(env) {
  try { return [...loadHosts(env)].sort(); } catch (e) { return []; }
}

function forSession(o: { cwd: string, stateDir: string, reposDir?: string, relayDir: string, gitDir?: string | null, hosts?: string[], env?: any }) {
  const cwd = real(o.cwd);
  const git = o.gitDir === undefined ? commonGitDir(cwd) : o.gitDir;
  const back = uniq([cwd, git]);
  const repos = o.reposDir || (git && path.basename(git) === '.git' ? path.dirname(path.dirname(git)) : null);
  const closed = uniq([real(o.stateDir), repos && real(repos)]).filter((d) => !back.includes(d));
  return {
    enabled: true,
    allowUnsandboxedCommands: false,
    excludedCommands: ticketTool(o.relayDir),
    filesystem: { allowWrite: back, denyRead: closed, allowRead: back },
    network: { allowedDomains: o.hosts || hostsOf(o.env) }
  };
}

let probed: { ok: boolean, why: string | null } | null = null;
function probe(run = execFileSync) {
  if (probed) return probed;
  if (process.platform !== 'linux') return (probed = { ok: false, why: 'The sandbox of Claude Code uses bubblewrap, which needs Linux.' });
  try {
    run('bwrap', ['--unshare-user', '--unshare-pid', '--ro-bind', '/', '/', '--dev', '/dev', 'true'], { stdio: 'ignore', timeout: 5000 });
    return (probed = { ok: true, why: null });
  } catch (e) {
    const why = e && e.code === 'ENOENT' ? 'bubblewrap (bwrap) is not installed in this image.' : 'bubblewrap cannot make a user namespace here (the container\'s seccomp profile or the kernel refuses it).';
    return (probed = { ok: false, why });
  }
}
const forgetProbe = () => { probed = null; };

function apply(settings, get, o, run?) {
  if (!get('sessionSandbox')) return { on: false, why: null };
  const can = probe(run);
  if (!can.ok) return { on: false, why: can.why };
  settings.sandbox = forSession(o);
  return { on: true, why: null };
}

export { forSession, probe, forgetProbe, apply };
