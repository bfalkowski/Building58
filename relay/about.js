// About this room: what a running room is, read at the moment someone asks. The Settings tab "About this
// room" and the Metrics page's "This room" card show it, and scripts read it with GET /about, so nobody
// needs ssh and docker inspect to know which code, image and Claude Code a room runs.
//
//   GET /channels/{ch}/about   { ok, at, warnings, build, runtime, where, identity, uptime, safety }
//
//   build     the relay folder's commit, tag and branch; the image's own copy of the code (/opt/building58 in
//             the container) with its commit and tag; package.json's version, and whether it disagrees with
//             the tag; update: waiting or running while an Update is under way, else null
//   runtime   Bun and Node, Claude Code against its tested range, each plugin installed against its pin
//   where     container or computer, the processor, the container's memory and CPU limits, the repos
//   identity  who the room is on GitHub (gh's login, no token) and the kind of Claude sign-in, by name only
//   uptime    when the container, the relay and the session host started, and how often the relay started
//   safety    rollback, the trust level, the pause, Tickets at once, the WIP limit and Merges a day
//
// A start time comes from /proc: field 22 of a process's stat line is clock ticks after boot (100 a second),
// and btime in /proc/stat is the boot time, so it is null on a Mac. Each plugin shows once, with the versions
// installed (installed_plugins.json has one entry for each folder that uses it) and the version plugins.json pins.
// It holds names and versions only: never a key, a token or a value from .env. collect() takes its readers
// (io) and the relay's live views (live), so relay/test/about.test.js can give it made-up data.
// Only the person reads it: a session's token gets 401.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SEED = '/opt/building58';
const ROOT = path.join(__dirname, '..');
const GB = 1024 * 1024 * 1024;

const real = {
  git(dir, args) {
    try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() || null; } catch (e) { return null; }
  },
  read(file) { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } },
  list(dir) { try { return fs.readdirSync(dir); } catch (e) { return []; } },
  env: process.env,
  versions: process.versions,
  arch: process.arch,
  platform: process.platform,
  cpus: () => os.cpus().length,
  memory: () => os.totalmem(),
  home: () => os.homedir(),
  pid: process.pid,
  now: () => Date.now(),
  uptime: () => process.uptime()
};

const vOf = (tag) => (tag ? String(tag).replace(/^v/, '').replace(/-.*$/, '') : null);
const gb = (bytes) => Math.round((bytes / GB) * 10) / 10;

function codeAt(io, dir) {
  if (!io.git(dir, ['rev-parse', '--git-dir'])) return null;
  const line = io.git(dir, ['log', '-1', '--format=%H %cI']);
  const [commit, date] = line ? line.split(' ') : [null, null];
  return { dir, commit: commit ? commit.slice(0, 12) : null, date: date || null,
    tag: io.git(dir, ['describe', '--tags', '--always']), branch: io.git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) };
}

function packageVersion(io, dir) {
  try { return JSON.parse(io.read(path.join(dir, 'package.json'))).version || null; } catch (e) { return null; }
}

function startOf(io, pid) {
  const s = io.read('/proc/' + pid + '/stat'), b = io.read('/proc/stat');
  if (!s || !b) return null;
  const ticks = Number(s.slice(s.lastIndexOf(')') + 2).split(' ')[19]);
  const boot = Number((b.match(/^btime (\d+)/m) || [])[1]);
  return ticks && boot ? new Date((boot + ticks / 100) * 1000).toISOString() : null;
}

function hostPid(io) {
  for (const p of io.list('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    const cmd = io.read('/proc/' + p + '/cmdline');
    if (cmd && cmd.includes('relay/session-host.js')) return Number(p);
  }
  return null;
}

function limits(io) {
  const mem = (io.read('/sys/fs/cgroup/memory.max') || '').trim();
  const cpu = (io.read('/sys/fs/cgroup/cpu.max') || '').trim().split(/\s+/);
  return {
    memoryGb: /^\d+$/.test(mem) ? gb(Number(mem)) : null,
    cpus: /^\d+$/.test(cpu[0]) && Number(cpu[1]) > 0 ? Math.round((Number(cpu[0]) / Number(cpu[1])) * 100) / 100 : null
  };
}

function plugins(io, configDir, relayDir) {
  let installed = {}, pins = [];
  try { installed = JSON.parse(io.read(path.join(configDir, 'plugins', 'installed_plugins.json'))).plugins || {}; } catch (e) { installed = {}; }
  try { pins = JSON.parse(io.read(path.join(relayDir, 'plugins.json'))).plugins || []; } catch (e) { pins = []; }
  return Object.entries(installed).map(([id, list]) => {
    const name = id.split('@')[0], pin = pins.find((p) => p.name === name);
    const versions = [...new Set((Array.isArray(list) ? list : []).map((x) => x && x.version).filter(Boolean))];
    return { id, versions, pinned: pin ? pin.version : null, ok: !pin || (versions.length === 1 && versions[0] === pin.version) };
  });
}

function ghLogin(io, env, home) {
  const file = path.join(env.GH_CONFIG_DIR || path.join(home, '.config', 'gh'), 'hosts.yml');
  const m = (io.read(file) || '').match(/^\s*user:\s*(\S+)\s*$/m);
  return m ? m[1] : null;
}

const signIn = (env) => (env.CLAUDE_CODE_OAUTH_TOKEN ? 'oauth' : env.ANTHROPIC_API_KEY ? 'api-key' : 'claude-login');

function collect(io, live) {
  const env = io.env, home = io.home(), inContainer = env.RELAY_IN_CONTAINER === '1';
  const relayCode = codeAt(io, live.relayDir || ROOT);
  const image = inContainer ? codeAt(io, SEED) : null;
  const pkg = packageVersion(io, live.relayDir || ROOT);
  const tagVersion = relayCode && relayCode.tag && /^v\d/.test(relayCode.tag) ? vOf(relayCode.tag) : null;
  const claude = live.claude || null;
  const login = ghLogin(io, env, home);
  const pid = hostPid(io);
  const starts = Number(env.RELAY_STARTS) || 1;
  const out = {
    build: {
      relay: relayCode,
      image: image ? { commit: image.commit, tag: image.tag, date: image.date } : null,
      packageVersion: pkg,
      versionMismatch: !!(pkg && tagVersion && pkg !== tagVersion),
      update: live.update || null
    },
    runtime: {
      bun: io.versions.bun || null,
      node: io.versions.node || null,
      claudeCode: claude ? { version: claude.version, oldest: claude.oldest, newest: claude.newest, tested: claude.ok } : null,
      plugins: plugins(io, env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), live.relayDir || ROOT)
    },
    where: Object.assign({ container: inContainer, platform: io.platform, arch: io.arch, cpusSeen: io.cpus(), memorySeenGb: gb(io.memory()) },
      inContainer ? limits(io) : { memoryGb: null, cpus: null },
      { repos: (live.repos || []).map((r) => ({ name: r.full, dir: path.join(home, 'repos', r.name) })) }),
    identity: {
      github: login ? { login, kind: /\[bot\]$/.test(login) ? 'app' : 'person' } : null,
      claude: signIn(env)
    },
    uptime: {
      container: inContainer ? startOf(io, 1) : null,
      relay: new Date(io.now() - io.uptime() * 1000).toISOString(),
      sessionHost: pid ? startOf(io, pid) : null,
      relayStarts: starts,
      relayReloads: starts - 1
    },
    safety: Object.assign({ rollback: !!live.rollback, goodCommit: live.goodCommit ? String(live.goodCommit).slice(0, 12) : null }, live.safety || {})
  };
  out.warnings = [];
  if (out.build.versionMismatch) out.warnings.push('package.json says ' + pkg + ', but the code is at ' + relayCode.tag + '.');
  if (claude && !claude.ok) out.warnings.push('The sessions run Claude Code ' + claude.version + ', outside the tested range ' + claude.oldest + ' to ' + claude.newest + '.');
  if (image && relayCode && image.commit && relayCode.commit && image.commit !== relayCode.commit) out.warnings.push('The relay runs ' + relayCode.tag + ', not the image\'s own ' + image.tag + ': Update has moved it on since the image was built.');
  for (const p of out.runtime.plugins) if (!p.ok) out.warnings.push('The plugin ' + p.id + ' is at ' + p.versions.join(', ') + ', but plugins.json pins ' + p.pinned + '.');
  return out;
}

function liveViews(channel) {
  const config = require('./config.js');
  const trust = require('./trust-brake.js');
  const plan = require('./trust-brake-plan.js');
  const rollback = require('./rollback.js');
  const level = (() => { try { return trust.levelNow(channel); } catch (e) { return null; } })();
  return {
    relayDir: rollback.DIR(),
    claude: require('./claude-version.js').current(),
    update: (() => { const u = require('./update.js'); return u.waiting() ? 'waiting' : u.updating() ? 'running' : null; })(),
    repos: require('./container-setup.js').repoList(process.env.ROOM_REPOS).ok,
    rollback: rollback.ON(),
    goodCommit: rollback.ON() ? rollback.read().commit : null,
    safety: {
      trustLevel: level, trustName: level === null ? null : plan.NAMES[level],
      paused: require('./pause.js').view().paused,
      ticketsAtOnce: config.get('autopilotAtOnce'), wipLimit: config.get('wipLimit'), mergesADay: config.get('autopilotMerges')
    }
  };
}

async function handle(req, res, channel, rest, ctx) {
  if (rest !== '/about') return false;
  const deny = require('./terminal.js').localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (ctx.agent) { ctx.problem(res, 401, 'person_only', 'Only the person reads About this room.'); return true; }
  if (req.method !== 'GET') { ctx.problem(res, 405, 'method', 'GET reads About this room.'); return true; }
  ctx.send(res, 200, Object.assign({ ok: true, at: new Date().toISOString() }, collect(real, liveViews(channel))));
  return true;
}

module.exports = { handle, collect, startOf, real };
