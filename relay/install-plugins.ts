// Installs the plugins plugins.json pins into the image, at the Docker build (Dockerfile). Usage:
//   CLAUDE_CODE_PLUGIN_CACHE_DIR=/opt/claude-plugins bun relay/install-plugins.ts
//
// Claude Code keeps its plugins in CLAUDE_CODE_PLUGIN_CACHE_DIR when it is set, and loads them from there in
// every session, so the folder sits outside the claude volume and the image is what decides which plugin
// code runs. Claude Code's own settings go to a throwaway folder, which is removed, so the image holds only
// the plugins. A marketplace serves its newest release, so before each install its clone is put at the commit
// the pin names, when the marketplace repo holds that commit (a plugin the marketplace takes from another repo is at that repo's commit), and the build fails when what got installed is not that commit, or when nothing was installed
// for a pin (a commit the marketplace no longer holds, or a plugin that is not at that commit). Moving a pin is a pull request that
// changes plugins.json (relay/plugin-updates.ts), then a new image (RELEASING.md).
// The clone of a marketplace is the one step that needs GitHub, and one slow answer failed the build twice (it timed out after
// 121 seconds, and a rerun passed). So `marketplace add` alone is tried up to CLONE_ATTEMPTS times with a wait between tries,
// and its last error is thrown when every try fails. A pin mismatch or a failed install is never retried: it is not the network.
// CLAUDE_BIN names another claude, for the test (relay/test/install-plugins.test.ts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import * as plugins from './plugins.ts';

const CLONE_ATTEMPTS = 3, CLONE_WAIT_MS = 15000;

function wait(ms: number) { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function install(store: string, claude: string, tries = { attempts: CLONE_ATTEMPTS, waitMs: CLONE_WAIT_MS }): string[] {
  const pins = plugins.list(), ids = pins.plugins.map(plugins.idOf);
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-config-'));
  const env = Object.assign({}, process.env, { CLAUDE_CODE_PLUGIN_CACHE_DIR: store, CLAUDE_CONFIG_DIR: config });
  try {
    const run = (...args) => execFileSync(claude, args, { env, stdio: 'inherit' });
    const add = (repo: string) => {
      for (let n = 1; ; n++) {
        try { return run('plugin', 'marketplace', 'add', repo); } catch (e) {
          if (n >= tries.attempts) throw e;
          console.error('Adding ' + repo + ' failed (try ' + n + ' of ' + tries.attempts + '), trying again in ' + tries.waitMs / 1000 + ' seconds.');
          wait(tries.waitMs);
        }
      }
    };
    for (const repo of Object.values<string>(pins.marketplaces)) add(repo);
    for (const pin of pins.plugins) {
      const clone = path.join(store, 'marketplaces', pin.marketplace);
      const git = (...args) => spawnSync('git', ['-C', clone, ...args], { stdio: 'ignore' }).status === 0;
      if (git('fetch', '--quiet', 'origin', pin.commit) || git('cat-file', '-e', pin.commit + '^{commit}')) git('checkout', '--quiet', pin.commit);
      run('plugin', 'install', plugins.idOf(pin));
    }
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
  }
  const held = plugins.installedIn(store);
  return ids.map((id) => (held.has(id) ? plugins.offPin(id, held.get(id)) : 'it was not installed')).map((why, n) => (why ? ids[n] + ': ' + why : '')).filter(Boolean);
}

if (import.meta.main) {
  const store = process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  if (!store) { console.error('Set CLAUDE_CODE_PLUGIN_CACHE_DIR to the folder for the plugins.'); process.exit(1); }
  const bad = install(store, process.env.CLAUDE_BIN || 'claude');
  if (bad.length) { console.error('The plugins in the image are not the ones plugins.json pins:\n' + bad.join('\n')); process.exit(1); }
  console.log('Installed ' + plugins.list().plugins.map(plugins.idOf).join(', ') + ' into ' + store + '.');
}
export { install };
