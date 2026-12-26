// About this room: what a running room is, read at the moment someone asks. The Settings tab "About this
// room" and the Metrics page's "This room" card show it, and scripts read it with GET /about, so nobody
// needs ssh and docker inspect to know which code, image and Claude Code a room runs.
//
//   GET /channels/{ch}/about   { ok, at, warnings, build, runtime, where, identity, uptime, safety }
//
//   build     the relay folder's commit, tag and branch; the image's own copy of the code (/opt/building58 in
//             the container) with its commit and tag; package.json's version, and whether it disagrees with
//             the tag; update: waiting or running while an Update is under way, else null; behind: { merges, since, says }
//             ("behind by N merges since T") while the relay runs code behind main (relay/relay-behind.ts lineOf), else null
//   runtime   Bun and Node, Claude Code against its tested range, each plugin installed against its pin
//   where     container or computer, the host (ROOM_HOST in .env names it, since a container cannot see
//             its host; on a computer, its own name), the processor, the container's memory and CPU limits, the repos,
//             each with setupFile: the text of its room-setup.json (relay/repo-setup.ts shown), or null when it has none
//   identity  who the room is on GitHub (gh's login, no token) and the kind of Claude sign-in, by name only
//   uptime    when the container, the relay and the session host started, and how often the relay started
//   safety    rollback, the trust level, the pause, Tickets at once, the WIP limit and Merges a day
//
// A start time comes from /proc: field 22 of a process's stat line is clock ticks after boot (100 a second),
// and btime in /proc/stat is the boot time, so it is null on a Mac. Each plugin shows once, with the versions
// installed (installed_plugins.json has one entry for each folder that uses it) and the version plugins.json pins.
// It holds names and versions only: never a key, a token or a value from .env. collect() takes its readers
// (io) and the relay's live views (live), so relay/test/about.test.ts can give it made-up data. The relay's
// CommonJS modules load only when the route answers, through createRequire, so loading this file starts nothing.
// It is in a container when RELAY_IN_CONTAINER is 1 (compose.yaml) or the image's own copy of the code is in
// /opt/building58, since a server's compose.yaml can be older than the repo's. Only the person reads it: a
// session's token gets 401.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { localOnly } from './local-only.ts';
import * as configModule from './config.ts';
import * as trustBrakeModule from './trust-brake.ts';
import * as trustBrakePlanModule from './trust-brake-plan.ts';
import * as rollbackModule from './rollback.ts';
import * as updateModule from './update.ts';
import * as relayBehindModule from './relay-behind.ts';
import * as claudeVersionModule from './claude-version.ts';
import * as containerSetupModule from './container-setup.ts';
import * as repoSetupModule from './repo-setup.ts';
import * as pauseModule from './pause.ts';

type Claude = { version: string; oldest: string; newest: string; ok: boolean };
type Repo = { full: string; name: string };
export type Live = {
  relayDir?: string;
  claude?: Claude | null;
  update?: string | null;
  behind?: { merges: number; since: number; says: string } | null;
  repos?: Repo[];
  setupFile?: typeof repoSetupModule.shown;
  rollback?: boolean;
  goodCommit?: string | null;
  safety?: Record<string, unknown>;
};
type Code = { dir: string; commit: string | null; date: string | null; tag: string | null; branch: string | null };
type Plugin = { id: string; versions: string[]; pinned: string | null; ok: boolean };

const SEED = '/opt/building58';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GB = 1024 * 1024 * 1024;

const real = {
  git(dir: string, args: string[]): string | null {
    try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() || null; } catch (e) { return null; }
  },
  read(file: string): string | null { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } },
  list(dir: string): string[] { try { return fs.readdirSync(dir); } catch (e) { return []; } },
  env: process.env as Record<string, string | undefined>,
  versions: process.versions as Record<string, string | undefined>,
  arch: process.arch as string,
  platform: process.platform as string,
  cpus: () => os.cpus().length,
  memory: () => os.totalmem(),
  home: () => os.homedir(),
  hostname: () => os.hostname(),
  now: () => Date.now(),
  uptime: () => process.uptime()
};

export type Io = typeof real;

const vOf = (tag: string): string => tag.replace(/^v/, '').replace(/-.*$/, '');
const gb = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

function codeAt(io: Io, dir: string): Code | null {
  if (!io.git(dir, ['rev-parse', '--git-dir'])) return null;
  const line = io.git(dir, ['log', '-1', '--format=%H %cI']);
  const [commit, date] = line ? line.split(' ') : [null, null];
  return { dir, commit: commit ? commit.slice(0, 12) : null, date: date || null,
    tag: io.git(dir, ['describe', '--tags', '--always']), branch: io.git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) };
}

function packageVersion(io: Io, dir: string): string | null {
  try { return JSON.parse(io.read(path.join(dir, 'package.json')) || '{}').version || null; } catch (e) { return null; }
}

function startOf(io: Io, pid: number): string | null {
  const s = io.read('/proc/' + pid + '/stat'), b = io.read('/proc/stat');
  if (!s || !b) return null;
  const ticks = Number(s.slice(s.lastIndexOf(')') + 2).split(' ')[19]);
  const boot = Number((b.match(/^btime (\d+)/m) || [])[1]);
  return ticks && boot ? new Date((boot + ticks / 100) * 1000).toISOString() : null;
}

function hostPid(io: Io): number | null {
  for (const p of io.list('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    const cmd = io.read('/proc/' + p + '/cmdline');
    if (cmd && /relay\/session-host\.[jt]s/.test(cmd)) return Number(p);
  }
  return null;
}

function limits(io: Io): { memoryGb: number | null; cpus: number | null } {
  const mem = (io.read('/sys/fs/cgroup/memory.max') || '').trim();
  const cpu = (io.read('/sys/fs/cgroup/cpu.max') || '').trim().split(/\s+/);
  return {
    memoryGb: /^\d+$/.test(mem) ? gb(Number(mem)) : null,
    cpus: /^\d+$/.test(cpu[0]) && Number(cpu[1]) > 0 ? Math.round((Number(cpu[0]) / Number(cpu[1])) * 100) / 100 : null
  };
}

function plugins(io: Io, pluginsDir: string, relayDir: string): Plugin[] {
  let installed: Record<string, unknown> = {}, pins: { name: string; version: string }[] = [];
  try { installed = JSON.parse(io.read(path.join(pluginsDir, 'installed_plugins.json')) || '{}').plugins || {}; } catch (e) { installed = {}; }
  try { pins = JSON.parse(io.read(path.join(relayDir, 'plugins.json')) || '{}').plugins || []; } catch (e) { pins = []; }
  return Object.entries(installed).map(([id, list]) => {
    const name = id.split('@')[0], pin = pins.find((p) => p.name === name);
    const versions = [...new Set((Array.isArray(list) ? list : []).map((x) => x && x.version).filter(Boolean))] as string[];
    return { id, versions, pinned: pin ? pin.version : null, ok: !pin || (versions.length === 1 && versions[0] === pin.version) };
  });
}

function ghLogin(io: Io, home: string): string | null {
  const file = path.join(io.env.GH_CONFIG_DIR || path.join(home, '.config', 'gh'), 'hosts.yml');
  const m = (io.read(file) || '').match(/^\s*user:\s*(\S+)\s*$/m);
  return m ? m[1] : null;
}

const signIn = (env: Io['env']): string => (env.CLAUDE_CODE_OAUTH_TOKEN ? 'oauth' : env.ANTHROPIC_API_KEY ? 'api' : 'claude-login');

function collect(io: Io, live: Live) {
  const env = io.env, home = io.home(), inContainer = env.RELAY_IN_CONTAINER === '1' || io.read(path.join(SEED, 'package.json')) !== null, dir = live.relayDir || ROOT;
  const relayCode = codeAt(io, dir);
  const image = inContainer ? codeAt(io, SEED) : null;
  const pkg = packageVersion(io, dir);
  const tagVersion = relayCode && relayCode.tag && /^v\d/.test(relayCode.tag) ? vOf(relayCode.tag) : null;
  const claude = live.claude || null;
  const login = ghLogin(io, home);
  const pid = hostPid(io);
  const starts = Number(env.RELAY_STARTS) || 1;
  const installed = plugins(io, env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'plugins'), dir);
  const warnings: string[] = [];
  if (pkg && tagVersion && pkg !== tagVersion) warnings.push('package.json says ' + pkg + ', but the code is at ' + relayCode?.tag + '.');
  if (claude && !claude.ok) warnings.push('The sessions run Claude Code ' + claude.version + ', outside the tested range ' + claude.oldest + ' to ' + claude.newest + '.');
  if (image && relayCode && image.commit && relayCode.commit && image.commit !== relayCode.commit) warnings.push('The relay runs ' + relayCode.tag + ', not the image\'s own ' + image.tag + ': Update has moved it on since the image was built.');
  for (const p of installed) if (!p.ok) warnings.push('The plugin ' + p.id + ' is at ' + p.versions.join(', ') + ', but plugins.json pins ' + p.pinned + '.');
  return {
    build: {
      relay: relayCode,
      image: image ? { commit: image.commit, tag: image.tag, date: image.date } : null,
      packageVersion: pkg,
      versionMismatch: !!(pkg && tagVersion && pkg !== tagVersion),
      update: live.update || null,
      behind: live.behind || null
    },
    runtime: {
      bun: io.versions.bun || null,
      node: io.versions.node || null,
      claudeCode: claude ? { version: claude.version, oldest: claude.oldest, newest: claude.newest, tested: claude.ok } : null,
      plugins: installed
    },
    where: Object.assign({ container: inContainer, host: env.ROOM_HOST || (inContainer ? null : io.hostname()), platform: io.platform, arch: io.arch, cpusSeen: io.cpus(), memorySeenGb: gb(io.memory()) },
      inContainer ? limits(io) : { memoryGb: null, cpus: null },
      { repos: (live.repos || []).map((r) => ({ name: r.full, dir: path.join(home, 'repos', r.name), setupFile: live.setupFile ? live.setupFile(path.join(home, 'repos', r.name)) : null })) }),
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
    safety: Object.assign({ rollback: !!live.rollback, goodCommit: live.goodCommit ? String(live.goodCommit).slice(0, 12) : null }, live.safety || {}),
    warnings
  };
}

function liveViews(channel: string): Live {
  const config = configModule;
  const trust = trustBrakeModule;
  const plan = trustBrakePlanModule;
  const rollback = rollbackModule;
  const update = updateModule;
  let level: number | null = null;
  try { level = trust.levelNow(channel); } catch (e) { level = null; }
  return {
    relayDir: rollback.DIR(),
    claude: claudeVersionModule.current(),
    update: update.waiting() ? 'waiting' : update.updating() ? 'running' : null,
    behind: relayBehindModule.lineOf(),
    repos: containerSetupModule.repoList(process.env.ROOM_REPOS).ok,
    setupFile: (dir) => repoSetupModule.shown(dir),
    rollback: rollback.ON(),
    goodCommit: rollback.ON() ? rollback.read().commit : null,
    safety: {
      trustLevel: level, trustName: level === null ? null : plan.NAMES[level],
      paused: pauseModule.view().paused,
      ticketsAtOnce: config.get('autopilotAtOnce'), wipLimit: config.get('wipLimit'), mergesADay: config.get('autopilotMerges')
    }
  };
}

async function handle(req: any, res: any, channel: string, rest: string, ctx: any): Promise<boolean> {
  if (rest !== '/about') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (ctx.agent) { ctx.problem(res, 401, 'person_only', 'Only the person reads About this room.'); return true; }
  if (req.method !== 'GET') { ctx.problem(res, 405, 'method', 'GET reads About this room.'); return true; }
  ctx.send(res, 200, Object.assign({ ok: true, at: new Date().toISOString() }, collect(real, liveViews(channel))));
  return true;
}

export { handle, collect, startOf, real };
