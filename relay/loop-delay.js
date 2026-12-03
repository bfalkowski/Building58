// The relay's own event-loop delay, in milliseconds, since the last reset: the 99th percentile and the longest.
// monitorEventLoopDelay records the whole gap between its timer fires, so the timer's own resolution is taken off,
// and an idle relay reads about 0. relay/metrics.js samples it every 5 minutes. See docs/manual/how-it-works.html#metrics.
'use strict';
const { monitorEventLoopDelay } = require('perf_hooks');

const RESOLUTION_MS = 10;
const loop = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
loop.enable();

const late = (ns) => Math.max(0, Math.round(ns / 1e4) / 100 - RESOLUTION_MS);
function loopDelay() {
  return { p99: loop.count ? late(loop.percentile(99)) : 0, max: loop.count ? late(loop.max) : 0 };
}
function resetLoopDelay() { loop.reset(); }

module.exports = { loopDelay, resetLoopDelay, late };
