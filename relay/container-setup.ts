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
// Skills: the image holds the plugins plugins.json pins, in a folder outside the claude volume (Dockerfile,
// relay/install-plugins.ts), and CLAUDE_CODE_PLUGIN_CACHE_DIR points Claude Code at it, so nothing is installed
// here and no session can change what a plugin is: the volume's own plugins folder is not read. What the
// volume keeps is which plugins are on: this turns on, in settings.json in Claude Code's folder, each plugin
// listed in ROOM_PLUGINS (plugin@marketplace, by spaces or commas; none turns none on) that the image holds at its pin.
// One the person turned off there stays off. A listed plugin the image does not hold is named as a failure, and the
// next start tries again, so a pull request that adds it to plugins.json and a new image bring it. The line says what
// was turned on, what was on, what is not in the image and what failed.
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

function skills(env) {
  const pl = pluginsModule, want = pl.ids(env.ROOM_PLUGINS), store = env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const lines = want.bad.map((b) => 'Skills: ' + b + ' is not plugin@marketplace, so it is left out.')
    .concat(want.sources.map((x) => 'Skills: ' + x + ' is a marketplace, and the image fixes the marketplaces in plugins.json, so it is left out.'));
  if (!want.plugins.length) return lines.concat('Skills: none in ROOM_PLUGINS, so briefs name no skills. Add plugin@marketplace for each plugin to turn on.');
  if (!store) return lines.concat('Skills: CLAUDE_CODE_PLUGIN_CACHE_DIR is not set, so there is no folder of the image\'s plugins, and none is turned on.');
  const held = pl.installedIn(store), file = path.join(pl.claudeDir(env), 'settings.json');
  const settings = files.load(file, {}, files.isRecord), on = settings.enabledPlugins && typeof settings.enabledPlugins === 'object' ? settings.enabledPlugins : {};
  const did: any[] = [], had: any[] = [], off: any[] = [], failed: any[] = [];
  for (const id of want.plugins) {
    const have = held.get(id), why = have ? pl.offPin(id, have) : 'not in the image';
    if (why) { failed.push(id + ' (' + why + ')'); continue; }
    if (on[id] === false) off.push(id);
    else if (on[id] === true) had.push(id);
    else { on[id] = true; did.push(id); }
  }
  if (did.length) {
    try { files.save(file, Object.assign(settings, { enabledPlugins: on })); } catch (e) { failed.push('saving ' + file + ' (' + said(e) + ')'); did.length = 0; }
  }
  const parts: any[] = [];
  if (did.length) parts.push('turned on ' + did.join(', '));
  if (had.length) parts.push('already on ' + had.join(', '));
  if (off.length) parts.push('left off, as it is turned off in ' + file + ': ' + off.join(', '));
  if (failed.length) parts.push('failed ' + failed.join('; ') + ', so the next start tries again');
  return lines.concat('Skills: ' + parts.join('. ') + '.');
}

const trustedFolders = (home, env) => [path.join(home, 'building58'), worktreesModule.root(env)].concat(repoList(env.ROOM_REPOS).ok.map((r) => path.join(home, 'repos', r.name)));
async function main(env) {
  const home = os.homedir();
  const trusted = trustedFolders(home, env);
  try { claudeConfig(env, trusted); } catch (e) { console.log('Claude Code: could not write its settings: ' + said(e)); }
  console.log(claudeSignIn());
  console.log(env.GITHUB_APP_ID ? await gitHubApp(env) : gitHub(env));
  for (const line of repos(env, home)) console.log(line);
  try { for (const line of skills(env)) console.log(line); } catch (e) { console.log('Skills: could not check the plugins: ' + said(e)); }
}

if (import.meta.main) main(process.env).catch((e) => console.log('Setup: ' + said(e)));
export { claudeConfig, gitHubApp, repoList, skills, trustedFolders };
