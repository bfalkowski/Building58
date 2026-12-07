// Samples the container for the Health floor of Metrics, every 30 seconds, with plain file reads: the cgroup
// files (relay/room-memory.js, plus memory.peak) and /proc (relay/room-procs.js). The points, 14 days of them, are
// kept by relay/health-plan.js in RELAY_HEALTH_FILE (health.json in the state folder), saved every 5 minutes, and at
// once when a sample sees the system kill a program, so a container that dies keeps its last minutes.
// One sampler serves the Memory and Processes cards and the Needs you item for memory (relay/needs-you-plan.js).
// Memory used is the memory the programs hold, not the file cache (see relay/health-plan.js). A machine without
// the cgroup memory files, such as a Mac, makes no sample, and the cards say there is no data.
// RELAY_CGROUP_DIR and RELAY_PROC_DIR name other folders to read, for the tests.
// sampleOf(cgroupDir, procDir, checkouts) reads one sample from the folders it is given, so the tests run it on made-up files.
'use strict';
const fs = require('fs');
const os = require('os');
const state = require('./state.js');
const files = require('./store.js');
const { claim } = require('./lockfile.js');
const plan = require('./health-plan.js');
const metricsPlan = require('./metrics-plan.js');
const roomMemory = require('./room-memory.js');
const procs = require('./room-procs.js');

const FILE = state.file('health.json', 'RELAY_HEALTH_FILE');
const SAVE_MS = 5 * 60 * 1000;
const CGROUP = process.env.RELAY_CGROUP_DIR || '/sys/fs/cgroup';
const PROC = process.env.RELAY_PROC_DIR || '/proc';

const store = plan.shape(files.load(FILE, plan.blank(), (v) => !Array.isArray(v) && typeof v === 'object' && Array.isArray(v.points)));
const ownsFile = claim(FILE);
let savedAt = 0;

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
function save(now) {
  if (!ownsFile) return;
  try {
    files.save(FILE, store, { compact: true });
    savedAt = now;
  } catch (e) { console.error('Could not save the health samples to ' + FILE + ': ' + e.message); }
}

function sampleOf(cgroupDir, procDir, checkouts) {
  const cg = roomMemory.readCgroup(cgroupDir);
  if (!cg.current) return null;
  const total = (read(procDir + '/meminfo') || '').match(/^MemTotal:\s+(\d+) kB/m);
  const limit = cg.limit || (total ? Number(total[1]) * 1024 : os.totalmem());
  const peak = Number((read(cgroupDir + '/memory.peak') || '').trim());
  return { used: cg.anon === null ? cg.current : cg.anon, current: cg.current, limit, oomKill: cg.oomKill, max: cg.max, peak: peak > 0 ? peak : null, ...procs.summarize(procs.readAll(procDir), checkouts) };
}

function checkouts() {
  const realOf = (p) => { try { return fs.realpathSync(p); } catch (e) { return p; } };
  return require('./leftovers-watch.js').checkouts().map((c) => ({ ...c, folder: realOf(c.folder) }));
}

function tick(now) {
  const sample = sampleOf(CGROUP, PROC, checkouts());
  if (!sample || !plan.take(store, now, sample)) return false;
  const was = store.points[store.points.length - 2], last = store.points[store.points.length - 1];
  const killed = was && Number.isFinite(was[4]) && Number.isFinite(last[4]) && last[4] > was[4];
  if (killed || now - savedAt >= SAVE_MS) save(now);
  return true;
}

function start() {
  tick(Date.now());
  setInterval(() => tick(Date.now()), plan.EVERY_MS).unref();
}

const view = (range, now) => plan.build(store, now, metricsPlan.RANGES[range] ? { days: metricsPlan.RANGES[range].days, bucket: metricsPlan.RANGES[range].bucket } : { days: 1, bucket: metricsPlan.EVERY_MS });
function needsOf(now) {
  const high = plan.highOf(store, now);
  return { high, groups: store.groups, now };
}

module.exports = { start, tick, view, needsOf, sampleOf, FILE };
