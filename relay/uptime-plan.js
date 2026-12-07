// The uptime, session host and restart numbers behind the Health floor of Metrics, made from what relay/room-host.js
// read. Plain functions with no side effects, so the tests run them on made-up data.
//
// The store (relay/health-plan.js) keeps two more things, saved with the 30 second points:
//   run       { boot, starts, stopped }  when the container this relay lives in started, how many times a relay started
//             in it, and whether the relay was told to stop (SIGTERM, which is what Docker sends) and has not started since
//   restarts  [{ at, cause }]  each restart of the container, oldest first, the last 20
//
// begin(store, boot)   called when a relay starts. A boot time within 2 minutes of the kept one is the same container (the
//                      kernel's boot time moves a little when the clock is set), and counts a reload. Another one is a
//                      restart, with the cause read from the run before:
//                        restart  the relay was told to stop: a person's restart, or a new image
//                        oom      the system killed programs within 10 minutes of the last reading kept (oom_kill rose
//                                 in memory.events), or the programs held 95% of the limit or more at it
//                        unknown  anything else, or no reading from that run
//                      The last reading is the last point in the store, so it is at most 5 minutes old, and at once
//                      for a kill (relay/room-health.js). The first run on a computer is no restart.
// stopping(store)      marks the run as told to stop
// view(store, o)       { uptime, host, restarts } for the answer: o is { boot, relayStart, host (relay/room-host.js hostOf),
//                      versions: { relay, host }, relaySessions, socketAnswers, restore }. The warnings are in words.
'use strict';
const plan = require('./health-plan.js');

const MINUTE = 60 * 1000;
const SAME_BOOT_MS = 2 * MINUTE;
const OOM_WINDOW_MS = 10 * MINUTE;
const FULL_SHARE = 0.95;
const KEEP = 20;
const finite = (n) => Number.isFinite(n);
const round1 = (n) => Math.round(n * 10) / 10;
const iso = (ms) => (finite(ms) ? new Date(ms).toISOString() : null);
const KB = 1024;

function causeOf(store, run) {
  if (run.stopped) return 'restart';
  const last = store.points[store.points.length - 1];
  if (!last || last[0] < run.boot) return 'unknown';
  const killed = plan.killsOf(store, last[0] - OOM_WINDOW_MS).length > 0;
  return killed || (last[3] > 0 && last[1] / last[3] >= FULL_SHARE) ? 'oom' : 'unknown';
}

function begin(store, boot) {
  if (!finite(boot)) return false;
  const was = store.run;
  if (was && Math.abs(was.boot - boot) <= SAME_BOOT_MS) { store.run = { boot: was.boot, starts: was.starts + 1, stopped: false }; return true; }
  if (was) store.restarts = store.restarts.concat({ at: boot, cause: causeOf(store, was) }).slice(-KEEP);
  store.run = { boot, starts: 1, stopped: false };
  return true;
}

function stopping(store) {
  if (!store.run || store.run.stopped) return false;
  store.run = { ...store.run, stopped: true };
  return true;
}

function view(store, o) {
  const relay = o.versions.relay, host = o.versions.host;
  const differs = host !== null && host !== relay;
  const uptime = {
    containerSince: iso(o.boot),
    hostSince: o.host ? iso(o.host.startedAt) : null,
    relaySince: iso(o.relayStart),
    reloads: store.run ? Math.max(0, store.run.starts - 1) : 0,
    versions: { relay, host, differs },
    warning: differs ? 'The session host speaks version ' + host + ' of its messages and this relay speaks version ' + relay + '. Stop and start the office to use the new host.' : null,
  };
  let row = null;
  if (o.host) {
    const h = o.host, warnings = [];
    if (h.held !== o.relaySessions) warnings.push('The session host holds ' + h.held + ' sessions and the relay thinks it has ' + o.relaySessions + '.');
    if (!o.socketAnswers) warnings.push('The relay has no open link to the session host.');
    row = {
      memoryMb: round1(h.memoryKb / KB),
      peakMb: finite(h.peakKb) ? round1(h.peakKb / KB) : null,
      cpuSeconds: finite(h.cpuMs) ? Math.round(h.cpuMs / 1000) : null,
      held: h.held,
      relayHolds: o.relaySessions,
      zombies: h.zombies,
      openFiles: finite(h.openFiles) ? h.openFiles : null,
      socketAnswers: !!o.socketAnswers,
      restore: { done: !!o.restore.done, saved: o.restore.saved, back: o.restore.back, failed: o.restore.failed },
      warnings,
    };
  }
  return { uptime, host: row, restarts: store.restarts.slice().reverse().map((r) => ({ at: iso(r.at), cause: r.cause })) };
}

module.exports = { begin, stopping, view, causeOf, SAME_BOOT_MS, OOM_WINDOW_MS, FULL_SHARE, KEEP };
