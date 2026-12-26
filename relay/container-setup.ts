// Gets Claude Code, gh and git ready in the container before the relay starts (docker/start.sh), and
// says which sign-ins it found. It runs at each start and never stops the start.
//
// Claude Code: a new Claude Code first asks for a text style, and asks again whether to use an API key
// found in the environment. Nobody answers those in a room, so this marks the first run done in
// CLAUDE_CONFIG_DIR/.claude.json and approves the ANTHROPIC_API_KEY the person put in .env. Claude Code
// also asks whether to teach auto mode about the environment, in every session at once after 5 denials counted in
// that shared config, so this marks that prompt dismissed (relay/known-prompts.ts). It also asks whether to
// trust each new folder, and a new task's checkout is a new folder. The person listed
// the repos in ROOM_REPOS, and the room runs from the Building58 folder, so those folders are marked trusted:
// Claude Code trusts a folder inside a trusted one, so each checkout under .worktrees starts with no question, and so does one in the room's checkout folder (relay/worktrees.ts), which is marked trusted too. It reads the
// sign-in from `claude auth status`, which sees that a token is there, not that it works.
//
// GitHub: with GITHUB_APP_ID, the room acts as that GitHub App (relay/github-app.ts): this makes its first
// token, and relay/container-forward.ts makes a new one every 10 minutes. Commits are named after its bot.
// Otherwise, with GH_TOKEN, gh is signed in already. This checks the token with `gh api user`, lets git
// push with it (`gh auth setup-git`), and names the commits after that account unless git has a name.
//
// Repos: each owner/name in ROOM_REPOS that is not in ~/repos yet is cloned there, into the repos
// volume. One already there is left as it is: the room fetches what it needs.
//
// Skills: with ROOM_PLUGINS (plugin@marketplace, by spaces or commas), each plugin not installed yet is installed
// into the claude volume, once the person has listed it, since a plugin is code every session runs. A marketplace
// serves its newest release, so then each listed plugin is held to its pin: one whose installed commit is not the
// commit plugins.json pins, or that has no pin, is uninstalled (its data is kept) before any session starts. Turning
// it off is not enough, since the repo's .claude/settings.json turns it on again in every session in the repo.
// Claude Code keeps one install per scope, and one per folder at project scope. The user one is uninstalled with
// Claude Code's own command. One at project or local scope is taken out of plugins/installed_plugins.json, since
// Claude Code's uninstall at that scope also edits the folder's .claude/settings.json, a file the repo tracks, in
// the room's checkout and in every task's. Any install still there is named as a failure. A
// session then runs without it (Claude Code only warns), and each start tries again, so the plugin is back once
// plugins.json pins the commit the marketplace serves. The line says what was installed, what was there, what failed,
// and what was removed and why. What was removed is kept in plugins/room-removed.json (relay/plugins.ts removedIn),
// so Needs you says why and does not say to install it.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { oneLine } from './clean.ts';
import * as files from './store.ts';
import * as githubAppModule from './github-app.ts';
import * as pluginsModule from './plugins.ts';
import * as worktreesModule from './worktrees.ts';

const run = (cmd, args, ms?) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: ms || 20000 }).trim();
const said = (e) => oneLine((e && (e.stderr || e.message)) || e, 200);

function claudeConfig(env, trusted?) {
  const dir = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const file = path.join(dir, '.claude.json');
  const config = files.load(file, {}, files.isRecord);
  config.hasCompletedOnboarding = true;
  if (!config.theme) config.theme = 'dark';
  if (env.ANTHROPIC_API_KEY) {
    const tail = env.ANTHROPIC_API_KEY.slice(-20);
    const answers = config.customApiKeyResponses || {};
    const approved = Array.isArray(answers.approved) ? answers.approved : [];
    const rejected = Array.isArray(answers.rejected) ? answers.rejected : [];
    config.customApiKeyResponses = { approved: approved.includes(tail) ? approved : approved.concat(tail), rejected: rejected.filter((x) => x !== tail) };
  }
  if (!(config.autoModeEnvSetup && config.autoModeEnvSetup.dismissed)) config.autoModeEnvSetup = Object.assign({}, config.autoModeEnvSetup, { dismissed: true, dismissedAt: Date.now() });
  if (trusted && trusted.length) {
    config.projects = config.projects && typeof config.projects === 'object' ? config.projects : {};
    for (const folder of trusted) config.projects[folder] = Object.assign({}, config.projects[folder], { hasTrustDialogAccepted: true });
  }
  files.save(file, config);
  return file;
}

function claudeSignIn() {
  let out;
  try { out = run('claude', ['auth', 'status', '--json']); } catch (e) { out = e.stdout; }
  let status;
  try { status = JSON.parse(out); } catch (e) { return 'Claude Code: could not read the sign-in from claude auth status.'; }
  if (status.loggedIn) return 'Claude Code: signed in (' + oneLine(status.authMethod, 40) + ', ' + oneLine(status.apiProvider, 40) + ').';
  return 'Claude Code: not signed in. Set CLAUDE_CODE_OAUTH_TOKEN (from claude setup-token) or ANTHROPIC_API_KEY in .env, then run docker compose up -d again.';
}

async function gitHubApp(env) {
  let r;
  try { r = await githubAppModule.signIn(env); } catch (e) { return 'GitHub: the App could not sign in: ' + said(e); }
  try { run('gh', ['auth', 'setup-git']); } catch (e) { return 'GitHub: signed in as ' + r.login + ', but git cannot push with it: ' + said(e); }
  run('git', ['config', '--global', 'user.name', r.login]);
  run('git', ['config', '--global', 'user.email', r.botId + '+' + r.login + '@users.noreply.github.com']);
  const lost = r.roleErrors && r.roleErrors.length ? ' Dev and reviewer sessions get no new GitHub login until it works (a role token made before may still work, for up to an hour): ' + r.roleErrors.map((m) => oneLine(m, 200)).join('; ') + '.' : '';
  return 'GitHub: signed in as the App ' + r.login + '. Its token is made again every 10 minutes. git pushes with it.' + lost;
}

function gitHub(env) {
  if (!env.GH_TOKEN) return 'GitHub: no GH_TOKEN in .env. Sessions cannot push or open pull requests.';
  let user;
  try { user = JSON.parse(run('gh', ['api', 'user'])); } catch (e) { return 'GitHub: GH_TOKEN did not work: ' + said(e); }
  const login = oneLine(user.login, 60);
  try { run('gh', ['auth', 'setup-git']); } catch (e) { return 'GitHub: signed in as ' + login + ', but git cannot push with it: ' + said(e); }
  const has = (key) => { try { return !!run('git', ['config', '--global', key]); } catch (e) { return false; } };
  if (!has('user.name')) run('git', ['config', '--global', 'user.name', oneLine(user.name, 100) || login]);
  if (!has('user.email')) run('git', ['config', '--global', 'user.email', user.id + '+' + login + '@users.noreply.github.com']);
  return 'GitHub: signed in as ' + login + '. git pushes with the same token.';
}

const REPO = /^([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/;
function repoList(value) {
  const ok: any[] = [], bad: any[] = [];
  for (const item of String(value || '').split(/[\s,]+/).filter(Boolean)) {
    const m = item.match(REPO);
    if (!m || m[2] === '.' || m[2] === '..') bad.push(oneLine(item, 100));
    else if (!ok.some((r) => r.name === m[2])) ok.push({ owner: m[1], name: m[2], full: m[1] + '/' + m[2] });
    else bad.push(oneLine(item, 100) + ' (a repo with that name is listed already)');
  }
  return { ok, bad };
}

function repos(env, home) {
  const { ok, bad } = repoList(env.ROOM_REPOS);
  const lines = bad.map((b) => 'Repos: ' + b + ' is not owner/name, so it is left out.');
  if (!ok.length && !bad.length) return ['Repos: none in ROOM_REPOS. Add owner/name for each repo the room works on.'];
  for (const r of ok) {
    const dir = path.join(home, 'repos', r.name);
    if (fs.existsSync(path.join(dir, '.git'))) { lines.push('Repos: ' + r.full + ' is in ' + dir + '.'); continue; }
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) { lines.push('Repos: ' + dir + ' is there but is not a git repo, so ' + r.full + ' is not cloned.'); continue; }
    const part = dir + '.cloning';
    fs.rmSync(part, { recursive: true, force: true });
    try {
      run('git', ['clone', '--quiet', 'https://github.com/' + r.full + '.git', part], 600000);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(part, dir);
      lines.push('Repos: cloned ' + r.full + ' into ' + dir + '.');
    } catch (e) {
      fs.rmSync(part, { recursive: true, force: true });
      lines.push('Repos: could not clone ' + r.full + ', so the next start tries again: ' + said(e));
    }
  }
  return lines;
}

function skills(env, run) {
  const pl = pluginsModule, dir = pl.claudeDir(env), want = pl.ids(env.ROOM_PLUGINS), pins = pl.list();
  const lines = want.bad.map((b) => 'Skills: ' + b + ' is not plugin@marketplace or owner/repo, so it is left out.');
  if (!want.plugins.length && !want.sources.length) return lines.concat('Skills: none in ROOM_PLUGINS, so briefs name no skills. Add plugin@marketplace for each plugin to install.');
  const did: any[] = [], had: any[] = [], failed: any[] = [];
  const attempt = (what, args) => { try { run('claude', args, 300000); return true; } catch (e) { failed.push(what + ' (' + said(e) + ')'); return false; } };
  const markets = new Set(pl.knownMarkets(dir));
  for (const source of want.sources) attempt('marketplace ' + source, ['plugin', 'marketplace', 'add', source]);
  for (const id of want.plugins) {
    const have = pl.installedIn(dir).get(id);
    if (have) { had.push(id); continue; }
    const market = id.split('@')[1], repo = pins.marketplaces[market];
    if (!markets.has(market) && market !== pl.BUILT_IN) {
      if (!repo) { failed.push(id + ' (no marketplace ' + market + ' in plugins.json: add its owner/repo to ROOM_PLUGINS)'); continue; }
      if (!attempt('marketplace ' + repo, ['plugin', 'marketplace', 'add', repo])) continue;
      markets.add(market);
    }
    if (attempt(id, ['plugin', 'install', id])) did.push(id);
  }
  const removed = hold(dir, want.plugins, run, failed);
  try { files.write(pl.removedFile(dir), JSON.stringify(removed) + '\n'); } catch (e) { failed.push('saving what was removed (' + said(e) + ')'); }
  const parts: any[] = [];
  if (did.length) parts.push('installed ' + did.join(', '));
  if (had.length) parts.push('already there ' + had.join(', '));
  if (failed.length) parts.push('failed ' + failed.join('; ') + ', so the next start tries again');
  if (removed.length) parts.push('removed, so no session runs it: ' + removed.map((r) => r.id + ' (' + r.why + ')').join('; ') + '. The marketplace serves another commit than plugins.json pins: a pull request that moves the pin brings it back');
  return lines.concat('Skills: ' + parts.join('. ') + '.');
}

function hold(dir, wanted, run, failed) {
  const pl = pluginsModule, out: { id: string, why: string }[] = [];
  for (const id of wanted) {
    const off = pl.entriesIn(dir, id).filter((e) => pl.offPin(id, e));
    if (!off.length) continue;
    if (off.some((e) => e.scope === 'user')) {
      try { run('claude', ['plugin', 'uninstall', id, '--keep-data', '--scope', 'user'], 120000); } catch (err) { failed.push('removing ' + id + ' (' + said(err) + ')'); }
    }
    dropFolders(dir, id, failed);
    const left = pl.entriesIn(dir, id).filter((e) => pl.offPin(id, e));
    if (left.length) failed.push('removing ' + id + ' (' + left.length + ' install' + (left.length === 1 ? ' is' : 's are') + ' still there)');
    else out.push({ id, why: pl.offPin(id, off[0]) });
  }
  return out;
}

function dropFolders(dir, id, failed) {
  const pl = pluginsModule, file = path.join(dir, 'plugins', 'installed_plugins.json'), all = pl.readJson(file);
  if (!all || !all.plugins || !Array.isArray(all.plugins[id])) return;
  const keep = all.plugins[id].filter((x) => !(x && (x.scope || 'user') !== 'user' && pl.offPin(id, { commit: String(x.gitCommitSha || '') })));
  if (keep.length === all.plugins[id].length) return;
  if (keep.length) all.plugins[id] = keep; else delete all.plugins[id];
  try { files.write(file, JSON.stringify(all, null, 2) + '\n'); } catch (e) { failed.push('removing ' + id + ' from ' + file + ' (' + said(e) + ')'); }
}

const trustedFolders = (home, env) => [path.join(home, 'building58'), worktreesModule.root(env)].concat(repoList(env.ROOM_REPOS).ok.map((r) => path.join(home, 'repos', r.name)));
async function main(env) {
  const home = os.homedir();
  const trusted = trustedFolders(home, env);
  try { claudeConfig(env, trusted); } catch (e) { console.log('Claude Code: could not write its settings: ' + said(e)); }
  console.log(claudeSignIn());
  console.log(env.GITHUB_APP_ID ? await gitHubApp(env) : gitHub(env));
  for (const line of repos(env, home)) console.log(line);
  try { for (const line of skills(env, run)) console.log(line); } catch (e) { console.log('Skills: could not check the plugins: ' + said(e)); }
}

if (import.meta.main) main(process.env).catch((e) => console.log('Setup: ' + said(e)));
export { claudeConfig, gitHubApp, repoList, skills, trustedFolders };
