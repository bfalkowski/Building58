// The relay's own event-loop delay, in milliseconds, since the last reset: the 99th percentile and the longest.
// monitorEventLoopDelay records the whole gap between its timer fires, so the timer's own resolution is taken off,
// and an idle relay reads about 0. Right after a reset nothing is recorded, and both numbers are null, not 0, so an
// empty histogram never looks like a quiet relay. relay/metrics.ts samples it every 5 minutes.
import { monitorEventLoopDelay } from 'perf_hooks';

const RESOLUTION_MS = 10;
const loop = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
loop.enable();

const late = (ns) => Math.max(0, Math.round(ns / 1e4) / 100 - RESOLUTION_MS);
function loopDelay() {
  return loop.count ? { p99: late(loop.percentile(99)), max: late(loop.max) } : { p99: null, max: null };
}
function resetLoopDelay() { loop.reset(); }

export { loopDelay, resetLoopDelay, late };
