// The one list of Claude Code plugins the room's briefs use: plugins.json at the top of the repo. It holds
// each marketplace's GitHub repo and each plugin's marketplace, version and git commit. The same plugins are
// in .claude/settings.json (so Claude Code offers them when someone trusts the folder) and in ROOM_PLUGINS in
// .env.example (so a container installs them), and relay/test/plugins-agree.test.ts fails when they differ.
// Moving to a newer version is a pull request that changes plugins.json (relay/plugin-updates.ts makes it).
//
//   list() -> { marketplaces: { name: 'owner/repo' }, plugins: [{ name, marketplace, version, commit }] }
//   ids(text) -> the name@marketplace items and owner/repo items in a ROOM_PLUGINS value, split by spaces or commas
//   pluginsDir(env) -> the folder Claude Code keeps its plugins in: CLAUDE_CODE_PLUGIN_CACHE_DIR, which the container's
//                       image sets to a folder outside the claude volume (Dockerfile), else plugins/ in Claude Code's folder
//   installedIn(dir) -> Map of name@marketplace -> { version, commit } from installed_plugins.json in a plugins folder
//   differs(have) -> the pinned plugins installed at another version or commit: [{ id, want, have }]
//   commands(names, known, inContainer) -> the commands that install the plugins named, in Claude Code's own CLI
//   offPin(id, have) -> why an installed plugin is not the pinned one, or null: it has no pin with a commit in plugins.json,
//                       its installed commit is unknown, or it is another commit. The image build fails on one
//                       (relay/install-plugins.ts), since a plugin is code every session runs.
//
// A commit matches when one is the start of the other, so a short commit is enough to compare.
import fs from 'fs';
import os from 'os';
import path from 'path';

const FILE = path.join(import.meta.dirname, '..', 'plugins.json');
const ID = /^[A-Za-z0-9][\w.-]{0,63}@[A-Za-z0-9][\w.-]{0,63}$/;
const SOURCE = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/;
const BUILT_IN = 'claude-plugins-official';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const list = () => readJson(FILE) || { marketplaces: {}, plugins: [] };
const idOf = (p) => p.name + '@' + p.marketplace;
const claudeDir = (env) => (env || process.env).CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const pluginsDir = (env) => (env || process.env).CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(claudeDir(env), 'plugins');

function ids(text) {
  const out = { plugins: [], sources: [], bad: [] };
  for (const item of String(text || '').split(/[\s,]+/).filter((x) => x && x !== 'none')) {
    if (ID.test(item)) { if (!out.plugins.includes(item)) out.plugins.push(item); } else if (SOURCE.test(item)) out.sources.push(item);
    else out.bad.push(item.slice(0, 80));
  }
  return out;
}

function installedIn(dir) {
  const all = (readJson(path.join(dir, 'installed_plugins.json')) || {}).plugins || {};
  const out = new Map();
  for (const [id, raw] of Object.entries(all)) {
    const at = [].concat(raw).find((x) => x && typeof x.installPath === 'string');
    if (at) out.set(id, { version: String(at.version || ''), commit: String(at.gitCommitSha || '') });
  }
  return out;
}

const sameCommit = (a, b) => !!a && !!b && a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
const short = (c) => String(c || '').slice(0, 7);
const label = (v) => (v.version || 'unknown version') + (v.commit ? ' (' + short(v.commit) + ')' : '');

function differs(have) {
  const out = [];
  for (const p of list().plugins) {
    const got = have.get(idOf(p));
    if (!got) continue;
    if ((p.version && got.version && got.version !== p.version) || (p.commit && got.commit && !sameCommit(p.commit, got.commit))) {
      out.push({ id: idOf(p), want: { version: p.version, commit: p.commit }, have: got });
    }
  }
  return out;
}

function commands(names, knownMarkets, inContainer) {
  const l = list(), marks = new Set(knownMarkets || []);
  const prefix = inContainer ? 'docker compose exec room ' : '';
  const out = [];
  for (const id of names) {
    const market = id.split('@')[1], repo = l.marketplaces[market];
    if (repo && market !== BUILT_IN && !marks.has(market)) { out.push(prefix + 'claude plugin marketplace add ' + repo); marks.add(market); }
    out.push(prefix + 'claude plugin install ' + id);
  }
  return out;
}

function offPin(id, have) {
  const pin = list().plugins.find((p) => idOf(p) === id);
  if (!pin || !pin.commit) return 'plugins.json has no commit for it';
  if (!have || !have.commit) return 'its installed commit is unknown, and the pin is ' + short(pin.commit);
  if (!sameCommit(pin.commit, have.commit)) return 'it is ' + label(have) + ', and the pin is ' + label({ version: pin.version, commit: pin.commit });
  return null;
}

const knownMarkets = (dir) => Object.keys(readJson(path.join(dir, 'known_marketplaces.json')) || {});

export { list, ids, idOf, installedIn, differs, offPin, commands, knownMarkets, claudeDir, pluginsDir, sameCommit, label, short, readJson, ID, SOURCE, BUILT_IN };
