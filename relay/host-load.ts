// The start check for the server's own strain (the rule is relay/host-load-plan.ts): gate() reads the free memory and the 5 minute load
// and gives { ok: true } or { ok: false, idle }. Free memory is MemAvailable in meminfo, else os.freemem(); load is the second
// number of loadavg, else os.loadavg(); cores are os.cpus(). RELAY_HOST_PROC_DIR names another /proc and RELAY_HOST_CORES another core count, for the tests.
// The limits are the settings Least free memory and Most load for each core (0 is off). A refusal that lasts 15 minutes shows as one
// Needs you item (needsOf, kind start-check). needsOf reads the machine itself, so the item goes as soon as the server recovers,
// whether or not Autopilot has a ticket to start.
import fs from 'fs';
import os from 'os';
import * as config from './config.ts';
import { refusalOf, itemOf } from './host-load-plan.ts';

const PROC = () => process.env.RELAY_HOST_PROC_DIR || '/proc';
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; } };
let since = 0;
let last = null;

function reading() {
  const avail = read(PROC() + '/meminfo').match(/^MemAvailable:\s+(\d+) kB/m);
  const load = read(PROC() + '/loadavg').trim().split(/\s+/)[1];
  return {
    freeMb: avail ? Number(avail[1]) / 1024 : os.freemem() / 1048576,
    load5: load !== undefined && load !== '' ? Number(load) : os.loadavg()[1],
    cores: Number(process.env.RELAY_HOST_CORES) || os.cpus().length
  };
}

function look(now) {
  const refusal = refusalOf({ ...reading(), minFreeMb: config.get('minFreeMemoryMb'), maxLoadPerCore: config.get('maxLoadPerCore') });
  if (!refusal) { since = 0; last = null; return null; }
  if (!last || last.check !== refusal.check) since = now;
  last = refusal;
  return refusal;
}

function gate(now = Date.now()) {
  const refusal = look(now);
  return refusal ? { ok: false, idle: refusal.idle } : { ok: true, idle: '' };
}

function needsOf(now = Date.now()) {
  const refusal = look(now);
  const i = itemOf(refusal, since, now);
  return i ? [i] : [];
}

export { gate, needsOf };
