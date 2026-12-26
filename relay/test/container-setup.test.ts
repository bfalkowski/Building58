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

// ROOM_PLUGINS: the image holds the pinned plugins outside the claude volume (CLAUDE_CODE_PLUGIN_CACHE_DIR), and the
// start turns each listed one on in settings.json in Claude Code's folder. Nothing is installed.
const IDS = 'mattpocock-skills@claude-plugins-official pstack@cursor-plugins';
function image(options?) {
  const o = options || {}, store = dir(), pins = require('../plugins.ts').list().plugins;
  const held = {};
  for (const p of pins) {
    const id = p.name + '@' + p.marketplace;
    if (o.without === id) continue;
    held[id] = [{ scope: 'user', installPath: path.join(store, 'cache', id), version: o.version || p.version, gitCommitSha: o.commit || p.commit }];
  }
  fs.writeFileSync(path.join(store, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: held }));
  return store;
}
const enabled = (d) => read(path.join(d, 'settings.json')).enabledPlugins;

test('ROOM_PLUGINS turns on each listed plugin the image holds at its pin, once, and prints the Skills line', () => {
  const d = dir(), store = image(), env = { CLAUDE_CONFIG_DIR: d, CLAUDE_CODE_PLUGIN_CACHE_DIR: store, ROOM_PLUGINS: IDS };
  assert.deepStrictEqual(skills(env), ['Skills: turned on mattpocock-skills@claude-plugins-official, pstack@cursor-plugins.']);
  assert.deepStrictEqual(enabled(d), { 'mattpocock-skills@claude-plugins-official': true, 'pstack@cursor-plugins': true });
  assert.deepStrictEqual(skills(env), ['Skills: already on mattpocock-skills@claude-plugins-official, pstack@cursor-plugins.']);
  assert.deepStrictEqual(fs.readdirSync(d), ['settings.json'], 'nothing is installed in the claude volume');
  fs.rmSync(d, { recursive: true }); fs.rmSync(store, { recursive: true });
});

test('what else is in settings.json is kept, and a plugin the person turned off stays off', () => {
  const d = dir(), store = image(), env = { CLAUDE_CONFIG_DIR: d, CLAUDE_CODE_PLUGIN_CACHE_DIR: store, ROOM_PLUGINS: IDS };
  fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ model: 'opus', enabledPlugins: { 'pstack@cursor-plugins': false, 'other@x': true } }));
  const [line] = skills(env);
  assert.match(line, /^Skills: turned on mattpocock-skills@claude-plugins-official\. left off, as it is turned off in .*settings\.json: pstack@cursor-plugins\.$/);
  assert.deepStrictEqual(read(path.join(d, 'settings.json')), { model: 'opus', enabledPlugins: { 'pstack@cursor-plugins': false, 'other@x': true, 'mattpocock-skills@claude-plugins-official': true } });
  fs.rmSync(d, { recursive: true }); fs.rmSync(store, { recursive: true });
});

test('a listed plugin the image does not hold, or holds at another commit, is named and not turned on', () => {
  const d = dir(), missing = image({ without: 'pstack@cursor-plugins' }), moved = image({ commit: 'c'.repeat(40), version: '9.9.9' });
  const [a] = skills({ CLAUDE_CONFIG_DIR: d, CLAUDE_CODE_PLUGIN_CACHE_DIR: missing, ROOM_PLUGINS: IDS });
  assert.strictEqual(a, 'Skills: turned on mattpocock-skills@claude-plugins-official. failed pstack@cursor-plugins (not in the image), so the next start tries again.');
  assert.deepStrictEqual(enabled(d), { 'mattpocock-skills@claude-plugins-official': true });
  const e = dir();
  const [b] = skills({ CLAUDE_CONFIG_DIR: e, CLAUDE_CODE_PLUGIN_CACHE_DIR: moved, ROOM_PLUGINS: 'pstack@cursor-plugins' });
  assert.match(b, /^Skills: failed pstack@cursor-plugins \(it is 9\.9\.9 \(ccccccc\), and the pin is 0\.\d+\.\d+ \(41e4009\)\), so the next start tries again\.$/);
  assert.strictEqual(fs.existsSync(path.join(e, 'settings.json')), false, 'nothing to turn on, so nothing is written');
  for (const x of [d, e, missing, moved]) fs.rmSync(x, { recursive: true });
});

test('a settings.json that cannot be saved is named, and nothing is said to be turned on', () => {
  const store = image();
  const [line] = skills({ CLAUDE_CONFIG_DIR: '/proc/no-such-folder', CLAUDE_CODE_PLUGIN_CACHE_DIR: store, ROOM_PLUGINS: 'pstack@cursor-plugins' });
  assert.match(line, /^Skills: failed saving .*settings\.json \(.+\), so the next start tries again\.$/);
  assert.doesNotMatch(line, /turned on/);
  fs.rmSync(store, { recursive: true });
});

test('no ROOM_PLUGINS, or none, turns nothing on and says so; a bad item or a marketplace is left out; no image folder is said', () => {
  const d = dir(), store = image();
  assert.match(skills({ CLAUDE_CONFIG_DIR: d, CLAUDE_CODE_PLUGIN_CACHE_DIR: store })[0], /^Skills: none in ROOM_PLUGINS/);
  assert.match(skills({ CLAUDE_CONFIG_DIR: d, CLAUDE_CODE_PLUGIN_CACHE_DIR: store, ROOM_PLUGINS: 'none' })[0], /^Skills: none in ROOM_PLUGINS/);
  const out = skills({ CLAUDE_CONFIG_DIR: d, CLAUDE_CODE_PLUGIN_CACHE_DIR: store, ROOM_PLUGINS: 'a;b other/market pstack@cursor-plugins' });
  assert.match(out[0], /^Skills: a;b is not plugin@marketplace, so it is left out\.$/);
  assert.match(out[1], /^Skills: other\/market is a marketplace, and the image fixes the marketplaces in plugins\.json, so it is left out\.$/);
  assert.strictEqual(out[2], 'Skills: turned on pstack@cursor-plugins.');
  assert.match(skills({ CLAUDE_CONFIG_DIR: d, ROOM_PLUGINS: IDS })[0], /^Skills: CLAUDE_CODE_PLUGIN_CACHE_DIR is not set, so there is no folder of the image's plugins, and none is turned on\.$/);
  fs.rmSync(d, { recursive: true }); fs.rmSync(store, { recursive: true });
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
