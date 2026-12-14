// The Claude Code settings the container writes before the relay starts (relay/container-setup.ts):
// the first run is marked done, so no text style question blocks a session, and the API key from .env
// is approved, so no question about it blocks one either. What the person set is kept.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { claudeConfig, repoList, skills, trustedFolders } from '../container-setup.ts';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'container-setup-'));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('a new Claude Code folder gets its first run marked done and a text style', () => {
  const d = dir();
  const config = read(claudeConfig({ CLAUDE_CONFIG_DIR: d }));
  assert.strictEqual(config.hasCompletedOnboarding, true);
  assert.strictEqual(config.theme, 'dark');
  assert.strictEqual(config.customApiKeyResponses, undefined, 'no key, so nothing to approve');
  fs.rmSync(d, { recursive: true });
});

test('what the person set is kept, and the key from .env is approved once', () => {
  const d = dir();
  const key = 'sk-ant-api03-' + 'x'.repeat(30) + 'ENDOFTHEKEY1234567890';
  const tail = key.slice(-20);
  fs.writeFileSync(path.join(d, '.claude.json'), JSON.stringify({ theme: 'light', projects: { '/a': {} }, customApiKeyResponses: { approved: ['other'], rejected: [tail] } }));
  claudeConfig({ CLAUDE_CONFIG_DIR: d, ANTHROPIC_API_KEY: key });
  const config = read(claudeConfig({ CLAUDE_CONFIG_DIR: d, ANTHROPIC_API_KEY: key }));
  assert.strictEqual(config.theme, 'light');
  assert.deepStrictEqual(config.projects, { '/a': {} });
  assert.deepStrictEqual(config.customApiKeyResponses, { approved: ['other', tail], rejected: [] });
  assert.ok(!JSON.stringify(config).includes(key), 'only the last 20 characters, as Claude Code keeps them');
  fs.rmSync(d, { recursive: true });
});

test('a file that is not JSON is set aside and kept, not a reason to stop', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, '.claude.json'), '{ not json');
  assert.strictEqual(read(claudeConfig({ CLAUDE_CONFIG_DIR: d })).hasCompletedOnboarding, true);
  const kept = fs.readdirSync(d).filter((f) => f.startsWith('.claude.json.unreadable-'));
  assert.strictEqual(kept.length, 1);
  assert.strictEqual(fs.readFileSync(path.join(d, kept[0]), 'utf8'), '{ not json');
  fs.rmSync(d, { recursive: true });
});

test('ROOM_REPOS is a list of owner/name, by spaces or commas, and anything else is left out', () => {
  const { ok, bad } = repoList('acme/app, acme/api.git\n  other/tool acme/app2 ../etc acme/.. -x/y" other/app');
  assert.deepStrictEqual(ok.map((r) => r.full), ['acme/app', 'acme/api', 'other/tool', 'acme/app2']);
  assert.deepStrictEqual(bad, ['../etc', 'acme/..', '-x/y"', 'other/app (a repo with that name is listed already)']);
  assert.deepStrictEqual(repoList(''), { ok: [], bad: [] });
});

test('the folders the room works in are trusted, so a new checkout under one asks no trust question', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, '.claude.json'), JSON.stringify({ projects: { '/home/node/repos/app': { allowedTools: ['Bash'] }, '/elsewhere': { hasTrustDialogAccepted: false } } }));
  const config = read(claudeConfig({ CLAUDE_CONFIG_DIR: d }, ['/home/node/building58', '/home/node/repos/app']));
  assert.deepStrictEqual(config.projects['/home/node/repos/app'], { allowedTools: ['Bash'], hasTrustDialogAccepted: true }, 'what was there is kept');
  assert.strictEqual(config.projects['/home/node/building58'].hasTrustDialogAccepted, true);
  assert.strictEqual(config.projects['/elsewhere'].hasTrustDialogAccepted, false, 'a folder not listed is left as it is');
  assert.strictEqual(read(claudeConfig({ CLAUDE_CONFIG_DIR: dir() })).projects, undefined, 'none listed, none added');
  fs.rmSync(d, { recursive: true });
});

// ROOM_PLUGINS: each plugin not installed is installed once into the claude volume, and the Skills line says so.
function fakeRun(dir, log, options?) {
  const o = options || {};
  const pins = require('../plugins.ts').list().plugins;
  return (cmd, args, ms?, cwd?) => {
    log.push(args.join(' ') + (cwd ? ' in ' + cwd : ''));
    if (cmd !== 'claude') throw new Error('only claude');
    if (args[1] === 'marketplace') {
      const known = path.join(dir, 'plugins', 'known_marketplaces.json');
      fs.mkdirSync(path.dirname(known), { recursive: true });
      const now = fs.existsSync(known) ? read(known) : {};
      const markets = require('../plugins.ts').list().marketplaces;
      now[Object.keys(markets).find((k) => markets[k] === args[3])] = {};
      fs.writeFileSync(known, JSON.stringify(now));
      return '';
    }
    const id = args[2];
    const file = path.join(dir, 'plugins', 'installed_plugins.json');
    if (args[1] === 'uninstall') {
      if (o.failUninstall) { const e: any = new Error('Command failed'); e.stderr = 'disk full\n'; throw e; }
      const all = read(file), scope = args[args.indexOf('--scope') + 1];
      const here = (x) => (x.scope || 'user') === scope && (scope === 'user' || x.projectPath === cwd);
      if (!(all.plugins[id] || []).some(here)) throw Object.assign(new Error('Command failed'), { stderr: 'not installed in ' + scope + ' scope\n' });
      all.plugins[id] = all.plugins[id].filter((x) => !here(x));
      if (!all.plugins[id].length) delete all.plugins[id];
      fs.writeFileSync(file, JSON.stringify(all));
      return '';
    }
    if (o.fail === id) { const e: any = new Error('Command failed'); e.stderr = 'network down\n'; throw e; }
    const pin = pins.find((p) => p.name + '@' + p.marketplace === id) || { version: '1.0.0', commit: 'd'.repeat(40) };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const all = fs.existsSync(file) ? read(file) : { version: 2, plugins: {} };
    all.plugins[id] = [{ installPath: path.join(dir, 'x'), version: o.version || pin.version, gitCommitSha: o.commit || pin.commit }];
    fs.writeFileSync(file, JSON.stringify(all));
    return '';
  };
}

test('ROOM_PLUGINS installs each listed plugin once, skips the ones installed, and prints the Skills line', () => {
  const d = dir(), log = [], env = { CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'mattpocock-skills@claude-plugins-official, pstack@cursor-plugins' };
  const first = skills(env, fakeRun(d, log));
  assert.deepStrictEqual(first, ['Skills: installed mattpocock-skills@claude-plugins-official, pstack@cursor-plugins.']);
  assert.deepStrictEqual(log, ['plugin install mattpocock-skills@claude-plugins-official', 'plugin marketplace add cursor/plugins', 'plugin install pstack@cursor-plugins'], 'the built-in marketplace needs no add');
  log.length = 0;
  assert.deepStrictEqual(skills(env, fakeRun(d, log)), ['Skills: already there mattpocock-skills@claude-plugins-official, pstack@cursor-plugins.']);
  assert.deepStrictEqual(log, [], 'a second start installs nothing');
  fs.rmSync(d, { recursive: true });
});

test('a failed install is named and does not stop the others or the start', () => {
  const d = dir(), log = [], env = { CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'pstack@cursor-plugins mattpocock-skills@claude-plugins-official' };
  const out = skills(env, fakeRun(d, log, { fail: 'pstack@cursor-plugins' }));
  assert.deepStrictEqual(out, ['Skills: installed mattpocock-skills@claude-plugins-official. failed pstack@cursor-plugins (network down), so the next start tries again.']);
  fs.rmSync(d, { recursive: true });
});

const installedIds = (d) => Object.keys(read(path.join(d, 'plugins', 'installed_plugins.json')).plugins);

test('a marketplace that serves another commit than the pin ends with the plugin not installed, and the line says why', () => {
  const d = dir(), log = [], env = { CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'pstack@cursor-plugins mattpocock-skills@claude-plugins-official' };
  const [line] = skills(env, fakeRun(d, log, { version: '9.9.9', commit: 'c'.repeat(40) }));
  assert.deepStrictEqual(installedIds(d), [], 'neither plugin stays installed, so no session runs either');
  assert.ok(log.includes('plugin uninstall pstack@cursor-plugins --keep-data --scope user'), log.join('; '));
  assert.match(line, /removed, so no session runs it: pstack@cursor-plugins \(it is 9\.9\.9 \(ccccccc\), and the pin is 0\.\d+\.\d+ \(41e4009\)\);/);
  assert.match(line, /a pull request that moves the pin brings it back\.$/);
  fs.rmSync(d, { recursive: true });
});

test('a plugin at its pin stays, one with no pin is removed, and one installed before at another commit is removed at the next start', () => {
  const d = dir(), env = { CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'pstack@cursor-plugins unpinned@cursor-plugins' };
  const [line] = skills(env, fakeRun(d, []));
  assert.deepStrictEqual(installedIds(d), ['pstack@cursor-plugins']);
  assert.match(line, /removed, so no session runs it: unpinned@cursor-plugins \(plugins\.json has no commit for it\)/);
  const file = path.join(d, 'plugins', 'installed_plugins.json'), all = read(file);
  all.plugins['pstack@cursor-plugins'][0].gitCommitSha = 'e'.repeat(40);
  fs.writeFileSync(file, JSON.stringify(all));
  const [again] = skills({ CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'pstack@cursor-plugins' }, fakeRun(d, []));
  assert.deepStrictEqual(installedIds(d), []);
  assert.match(again, /^Skills: already there pstack@cursor-plugins\. removed, so no session runs it: pstack@cursor-plugins \(it is 0\.\d+\.\d+ \(eeeeeee\)/);
  fs.rmSync(d, { recursive: true });
});

test('every install off the pin goes: the user one by Claude Code\'s command, and each project one from the list, with no repo file edited', () => {
  const d = dir(), log = [], here = fs.mkdtempSync(path.join(os.tmpdir(), 'office-project-')), gone = path.join(here, 'old-checkout');
  const file = path.join(d, 'plugins', 'installed_plugins.json'), at = (scope, projectPath?, commit?) => ({ scope, projectPath, installPath: path.join(d, 'x'), version: '0.15.51', gitCommitSha: commit || '0a7e681' + '0'.repeat(33) });
  const settings = path.join(here, '.claude', 'settings.json'), was = '{ "enabledPlugins": { "pstack@cursor-plugins": true } }\n';
  fs.mkdirSync(path.dirname(settings));
  fs.writeFileSync(settings, was);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: { 'pstack@cursor-plugins': [at('user'), at('project', here), at('project', gone)], 'mattpocock-skills@claude-plugins-official': [at('user', undefined, '49dd158d1076134a641b33efb035946536778336')] } }));
  const [line] = skills({ CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'pstack@cursor-plugins mattpocock-skills@claude-plugins-official' }, fakeRun(d, log));
  assert.deepStrictEqual(log, ['plugin uninstall pstack@cursor-plugins --keep-data --scope user'], 'no command runs in a project folder, so its .claude/settings.json is not edited');
  assert.deepStrictEqual(installedIds(d), ['mattpocock-skills@claude-plugins-official'], 'both project installs are taken out of the list');
  assert.strictEqual(fs.readFileSync(settings, 'utf8'), was, 'the repo\'s settings file is as it was');
  assert.match(line, /removed, so no session runs it: pstack@cursor-plugins \(it is 0\.15\.51 \(0a7e681\)/);
  fs.rmSync(d, { recursive: true }); fs.rmSync(here, { recursive: true });
});

test('a removal that fails is named, so the next start tries again', () => {
  const d = dir(), env = { CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'pstack@cursor-plugins' };
  const [line] = skills(env, fakeRun(d, [], { commit: 'c'.repeat(40), failUninstall: true }));
  assert.match(line, /failed removing pstack@cursor-plugins \(disk full\); removing pstack@cursor-plugins \(1 install is still there\), so the next start tries again\.$/);
  assert.doesNotMatch(line, /removed, so no session runs it/);
  fs.rmSync(d, { recursive: true });
});

test('no ROOM_PLUGINS, or none, installs nothing and says so; a bad item is left out', () => {
  const d = dir(), log = [];
  assert.match(skills({ CLAUDE_CONFIG_DIR: d }, fakeRun(d, log))[0], /^Skills: none in ROOM_PLUGINS/);
  assert.match(skills({ CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'none' }, fakeRun(d, log))[0], /^Skills: none in ROOM_PLUGINS/);
  const out = skills({ CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: 'a;b nope@x' }, fakeRun(d, log));
  assert.match(out[0], /^Skills: a;b is not plugin@marketplace or owner\/repo, so it is left out\./);
  assert.match(out[1], /failed nope@x \(no marketplace x in plugins\.json/);
  assert.deepStrictEqual(log, []);
  fs.rmSync(d, { recursive: true });
});

test('the auto mode environment prompt is marked dismissed, and a dismissal already there is kept', () => {
  const d = dir();
  const fresh = read(claudeConfig({ CLAUDE_CONFIG_DIR: d }));
  assert.strictEqual(fresh.autoModeEnvSetup.dismissed, true);
  fs.writeFileSync(path.join(d, '.claude.json'), JSON.stringify({ autoModeEnvSetup: { denials: 7, dismissed: true, dismissedAt: 5 } }));
  assert.deepStrictEqual(read(claudeConfig({ CLAUDE_CONFIG_DIR: d })).autoModeEnvSetup, { denials: 7, dismissed: true, dismissedAt: 5 });
  fs.rmSync(d, { recursive: true });
});

test('the room\'s checkout folder is trusted, beside the repos', () => {
  const got = trustedFolders('/home/node', { ROOM_REPOS: 'a/shop', RELAY_STATE_DIR: '/home/node/state' });
  assert.deepStrictEqual(got, ['/home/node/building58', '/home/node/state/worktrees', '/home/node/repos/shop']);
  assert.ok(trustedFolders('/home/node', { RELAY_WORKTREES: '/data/wt' }).includes('/data/wt'));
});
