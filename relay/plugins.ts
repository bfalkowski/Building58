// The one list of Claude Code plugins the room's briefs use: plugins.json at the top of the repo. It holds
// each marketplace's GitHub repo and each plugin's marketplace, version and git commit. The same plugins are
// in .claude/settings.json (so Claude Code offers them when someone trusts the folder) and in ROOM_PLUGINS in
// .env.example (so a container installs them), and relay/test/plugins-agree.test.ts fails when they differ.
// Moving to a newer version is a pull request that changes plugins.json (relay/plugin-updates.ts makes it).
//
//   list() -> { marketplaces: { name: 'owner/repo' }, plugins: [{ name, marketplace, version, commit }] }
//   ids(text) -> the name@marketplace items and owner/repo items in a ROOM_PLUGINS value, split by spaces or commas
//   installedIn(dir) -> Map of name@marketplace -> { version, commit } from Claude Code's installed_plugins.json
//   entriesIn(dir, id) -> each install of one plugin: [{ scope, projectPath, version, commit }]. Claude Code keeps one per
//                       scope, and one per project folder for project and local scope
//   differs(have) -> the pinned plugins installed at another version or commit: [{ id, want, have }]
//   commands(names, known, inContainer) -> the commands that install the plugins named, in Claude Code's own CLI
//   offPin(id, have) -> why an installed plugin may not run, or null: it has no pin with a commit in plugins.json, its
//                       installed commit is unknown, or it is another commit. The container uninstalls such a plugin
//                       (relay/container-setup.ts), since a plugin is code every session runs.
//   removedIn(dir) -> [{ id, why }], the plugins the container removed at its last start, from
//                       plugins/room-removed.json in Claude Code's folder, so Needs you does not say to install them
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

function ids(text) {
  const out = { plugins: [], sources: [], bad: [] };
  for (const item of String(text || '').split(/[\s,]+/).filter((x) => x && x !== 'none')) {
    if (ID.test(item)) { if (!out.plugins.includes(item)) out.plugins.push(item); } else if (SOURCE.test(item)) out.sources.push(item);
    else out.bad.push(item.slice(0, 80));
  }
  return out;
}

function installedIn(dir) {
  const all = (readJson(path.join(dir, 'plugins', 'installed_plugins.json')) || {}).plugins || {};
  const out = new Map();
  for (const [id, raw] of Object.entries(all)) {
    const at = [].concat(raw).find((x) => x && typeof x.installPath === 'string');
    if (at) out.set(id, { version: String(at.version || ''), commit: String(at.gitCommitSha || '') });
  }
  return out;
}

function entriesIn(dir, id) {
  const all = (readJson(path.join(dir, 'plugins', 'installed_plugins.json')) || {}).plugins || {};
  return [].concat(all[id] || []).filter((x) => x && typeof x.installPath === 'string')
    .map((x) => ({ scope: String(x.scope || 'user'), projectPath: typeof x.projectPath === 'string' ? x.projectPath : '', version: String(x.version || ''), commit: String(x.gitCommitSha || '') }));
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

const removedFile = (dir) => path.join(dir, 'plugins', 'room-removed.json');
const removedIn = (dir) => [].concat(readJson(removedFile(dir)) || []).filter((r) => r && typeof r.id === 'string' && ID.test(r.id)).map((r) => ({ id: r.id, why: String(r.why || '') }));

const knownMarkets = (dir) => Object.keys(readJson(path.join(dir, 'plugins', 'known_marketplaces.json')) || {});

export { list, ids, idOf, installedIn, entriesIn, differs, offPin, removedIn, removedFile, commands, knownMarkets, claudeDir, sameCommit, label, short, readJson, ID, SOURCE, BUILT_IN };
