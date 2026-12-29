// The image build installs the plugins plugins.json pins into CLAUDE_CODE_PLUGIN_CACHE_DIR (relay/install-plugins.ts),
// with Claude Code's own settings in a folder that is removed, and fails when what was installed is not the pin.
// A fake claude stands in for the real one, which needs the network: it writes installed_plugins.json as Claude
// Code does, at the commit it is told to serve (FAKE_COMMIT), and skips the plugin named in FAKE_SKIP. That the
// real claude and real marketplaces give the pinned commits was run by hand and is in the pull request.
import fs from 'fs';
import { spawnSync } from 'child_process';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { install } from '../../relay/install-plugins.ts';
import * as plugins from '../plugins.ts';

const pins = plugins.list();
function fake() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'install-plugins-')), bin = path.join(d, 'claude'), log = path.join(d, 'log');
  fs.writeFileSync(bin, `#!/bin/sh
echo "$CLAUDE_CONFIG_DIR $*" >> ${log}
[ "$2" = marketplace ] && [ -n "$FAKE_CLONE_FAILS" ] && [ "$(cat ${d}/tries 2>/dev/null || echo 0)" -lt "$FAKE_CLONE_FAILS" ] && { echo $(( $(cat ${d}/tries 2>/dev/null || echo 0) + 1 )) > ${d}/tries; echo "Cloning timed out" >&2; exit 1; }
[ "$2" = marketplace ] && { mkdir -p "$CLAUDE_CODE_PLUGIN_CACHE_DIR/marketplaces/$3"; exit 0; }
[ "$3" = "$FAKE_SKIP" ] && exit 0
bun -e '
const fs = require("fs"), p = require("path"), f = p.join(process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR, "installed_plugins.json");
const pins = ${JSON.stringify(pins.plugins)}, id = process.argv[1], pin = pins.find((x) => x.name + "@" + x.marketplace === id);
const all = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : { version: 2, plugins: {} };
all.plugins[id] = [{ scope: "user", installPath: "/x", version: pin.version, gitCommitSha: process.env.FAKE_COMMIT || pin.commit }];
fs.writeFileSync(f, JSON.stringify(all));
' "$3"
`, { mode: 0o755 });
  return { d, bin, log };
}
const ids = pins.plugins.map(plugins.idOf);

test('each pinned plugin is installed into the plugins folder, and the settings folder Claude Code used is removed', () => {
  const { d, bin, log } = fake(), store = path.join(d, 'store');
  assert.deepStrictEqual(install(store, bin), []);
  assert.deepStrictEqual([...plugins.installedIn(store).keys()].sort(), [...ids].sort());
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ').slice(1).join(' '));
  assert.deepStrictEqual(lines, [...Object.values<string>(pins.marketplaces).map((r) => 'plugin marketplace add ' + r), ...ids.map((id) => 'plugin install ' + id)]);
  const config = fs.readFileSync(log, 'utf8').split(' ')[0];
  assert.strictEqual(fs.existsSync(config), false, 'the throwaway settings folder is removed');
  assert.notStrictEqual(config, path.join(os.homedir(), '.claude'));
  fs.rmSync(d, { recursive: true });
});

test('a marketplace that serves another commit than the pin fails the build, naming the plugin', () => {
  process.env.FAKE_COMMIT = 'c'.repeat(40);
  const { d, bin } = fake();
  try {
    const bad = install(path.join(d, 'store'), bin);
    assert.strictEqual(bad.length, ids.length);
    assert.match(bad[0], new RegExp('^' + ids[0] + ': it is .* \\(ccccccc\\), and the pin is '));
  } finally { delete process.env.FAKE_COMMIT; fs.rmSync(d, { recursive: true }); }
});

test('a plugin that is not installed at all fails the build', () => {
  process.env.FAKE_SKIP = ids[1];
  const { d, bin } = fake();
  try { assert.deepStrictEqual(install(path.join(d, 'store'), bin), [ids[1] + ': it was not installed']); } finally { delete process.env.FAKE_SKIP; fs.rmSync(d, { recursive: true }); }
});

test('the script as the build runs it exits 1 and says why when the pin is not met, and needs the plugins folder', () => {
  const { d, bin } = fake(), script = path.join(import.meta.dirname, '..', 'install-plugins.ts');
  const none = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: d } });
  assert.strictEqual(none.status, 1);
  assert.match(none.stderr, /Set CLAUDE_CODE_PLUGIN_CACHE_DIR/);
  const off = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: d, CLAUDE_BIN: bin, CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(d, 'store'), FAKE_COMMIT: 'c'.repeat(40) } });
  assert.strictEqual(off.status, 1);
  assert.match(off.stderr, /not the ones plugins\.json pins/);
  const ok = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: d, CLAUDE_BIN: bin, CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(d, 'store2') } });
  assert.strictEqual(ok.status, 0, ok.stderr);
  fs.rmSync(d, { recursive: true });
});

test('a clone that fails once is tried again and the build passes, and one that always fails still fails the build', () => {
  const again = { attempts: 3, waitMs: 0 };
  process.env.FAKE_CLONE_FAILS = '1';
  const a = fake();
  try {
    assert.deepStrictEqual(install(path.join(a.d, 'store'), a.bin, again), []);
    assert.strictEqual(fs.readFileSync(path.join(a.d, 'tries'), 'utf8').trim(), '1');
  } finally { fs.rmSync(a.d, { recursive: true }); }
  process.env.FAKE_CLONE_FAILS = '99';
  const b = fake();
  try {
    assert.throws(() => install(path.join(b.d, 'store'), b.bin, again));
    assert.strictEqual(fs.readFileSync(path.join(b.d, 'tries'), 'utf8').trim(), String(again.attempts));
  } finally { delete process.env.FAKE_CLONE_FAILS; fs.rmSync(b.d, { recursive: true }); }
});
