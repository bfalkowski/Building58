// Samples the container for the Health floor of Metrics, every 30 seconds, with plain file reads: the cgroup
// files (relay/room-memory.ts, plus memory.peak) and /proc (relay/room-procs.ts). The points, 14 days of them, are
// kept by relay/health-plan.ts in RELAY_HEALTH_FILE (health.json in the state folder), saved every 5 minutes, and at
// once when a sample sees the system kill a program, so a container that dies keeps its last minutes.
// One sampler serves the Memory and Processes cards and the Needs you item for memory (relay/needs-you-plan.ts).
// Memory used is the memory the programs hold, not the file cache (see relay/health-plan.ts). A machine without
// the cgroup memory files, such as a Mac, makes no sample, and the cards say there is no data.
// The same sample reads the session host and the container's start from /proc (relay/room-host.ts), and the restarts
// of the container are noted when the relay starts (relay/uptime-plan.ts): a restart is a new container start time.
// A relay told to stop (SIGTERM) saves that, so the next start reads the restart as a person's. The uptime and the
// session host row are read every 30 seconds too, and kept until the next sample; they show without a cgroup.
// RELAY_CGROUP_DIR and RELAY_PROC_DIR name other folders to read, for the tests.
// sampleOf(cgroupDir, procDir, checkouts, list) reads one sample from the folders it is given, so the tests run it on made-up
// files. list is the process list when the caller has read it already.
import fs from 'fs';
import os from 'os';
import * as state from './state.ts';
import { claim } from './lockfile.ts';
import * as plan from './health-plan.ts';
import * as roomMemory from './room-memory.ts';
import * as procs from './room-procs.ts';
import * as roomHost from './room-host.ts';
import * as uptime from './uptime-plan.ts';
import * as files from './store.ts';
import * as metricsPlan from './metrics-plan.ts';
import * as leftoversWatchModule from './leftovers-watch.ts';
import * as hostLinkModule from './host-link.ts';
import * as sessionsModule from './sessions.ts';

const FILE = state.file('health.json', 'RELAY_HEALTH_FILE');
const SAVE_MS = 5 * 60 * 1000;
const CGROUP = process.env.RELAY_CGROUP_DIR || '/sys/fs/cgroup';
const PROC = process.env.RELAY_PROC_DIR || '/proc';

const store = plan.shape(files.load(FILE, plan.blank(), (v) => !Array.isArray(v) && typeof v === 'object' && Array.isArray(v.points)));
const ownsFile = claim(FILE);
let savedAt = 0;
const RELAY_START = Date.now() - Math.round(process.uptime() * 1000);
let seen = null;

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
function save(now) {
  if (!ownsFile) return;
  savedAt = now;
  files.saveAsync(FILE, store, { compact: true }).catch((e) => {
    if (savedAt === now) savedAt = 0;
    console.error('Could not save the health samples to ' + FILE + ': ' + e.message);
  });
}

function sampleOf(cgroupDir, procDir, checkouts, list?) {
  const cg = roomMemory.readCgroup(cgroupDir);
  if (!cg.current) return null;
  const total = (read(procDir + '/meminfo') || '').match(/^MemTotal:\s+(\d+) kB/m);
  const limit = cg.limit || (total ? Number(total[1]) * 1024 : os.totalmem());
  const peak = Number((read(cgroupDir + '/memory.peak') || '').trim());
  return { used: cg.anon === null ? cg.current : cg.anon, current: cg.current, limit, oomKill: cg.oomKill, max: cg.max, peak: peak > 0 ? peak : null, ...procs.summarize(list || procs.readAll(procDir), checkouts) };
}

function checkouts() {
  const realOf = (p) => { try { return fs.realpathSync(p); } catch (e) { return p; } };
  return leftoversWatchModule.checkouts().map((c) => ({ ...c, folder: realOf(c.folder) }));
}

const hostLink = () => hostLinkModule;
const sessionsNow = () => sessionsModule;

function look(list) {
  const link = hostLink();
  seen = { host: roomHost.hostOf(PROC, list, process.env.RELAY_HOST_SOCKET, process.pid), relaySessions: link.held() };
}

function tick(now) {
  const list = procs.readAll(PROC);
  look(list);
  const sample = sampleOf(CGROUP, PROC, checkouts(), list);
  if (!sample || !plan.take(store, now, sample)) return false;
  const was = store.points[store.points.length - 2], last = store.points[store.points.length - 1];
  const killed = was && Number.isFinite(was[4]) && Number.isFinite(last[4]) && last[4] > was[4];
  if (killed || now - savedAt >= SAVE_MS) save(now);
  return true;
}

function start() {
  if (uptime.begin(store, roomHost.bootOf(PROC))) save(Date.now());
  tick(Date.now());
  setInterval(() => tick(Date.now()), plan.EVERY_MS).unref();
}

const view = (range, now) => plan.build(store, now, metricsPlan.RANGES[range] ? { days: metricsPlan.RANGES[range].days, bucket: metricsPlan.RANGES[range].bucket } : { days: 1, bucket: metricsPlan.EVERY_MS });
function viewUptime() {
  const link = hostLink(), restored = sessionsNow().restored;
  return uptime.view(store, {
    boot: roomHost.bootOf(PROC),
    relayStart: RELAY_START,
    host: seen && seen.host,
    versions: link.versions(),
    relaySessions: seen ? seen.relaySessions : 0,
    socketAnswers: link.isReady(),
    restore: { done: restored.done, saved: restored.saved, back: restored.back, failed: restored.failed.length },
  });
}
function stopping() { if (uptime.stopping(store)) save(Date.now()); }

function needsOf(now) {
  const high = plan.highOf(store, now);
  return { high, groups: store.groups, now };
}

export { start, tick, view, viewUptime, stopping, needsOf, sampleOf, FILE };
