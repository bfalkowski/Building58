// The numbers behind the Health floor of Metrics, from a sample every 30 seconds (relay/room-health.js) kept for 14 days.
// Plain functions with no side effects, so the tests run them on made-up samples.
//
// A point is [at, used, current, limit, oomKill, max, claude, chrome, node, nodeDone]:
//   used      memory the programs hold (anon in memory.stat), without the file cache the system frees when programs
//             need room. A cgroup that does not give it falls back to memory.current. The 85% rule reads this, since
//             the cache keeps current near the limit all the time and would say nothing.
//   current   memory.current, cache included
//   limit     memory.max, or the machine's memory when the cgroup has no limit
//   oomKill   memory.events oom_kill, a counter since the container started (null when the cgroup has none)
//   max       memory.events max, the times the container hit its limit, a counter (null when none)
//   claude, chrome, node, nodeDone  process counts (relay/room-procs.js)
// The store also keeps run and restarts, which relay/uptime-plan.js owns.
// A counter that goes down means the container restarted: the new value counts as new events.
//
// take(store, now, sample)   adds a point and drops points older than 14 days. Answers whether the store changed.
// highOf(store, now)         { since, percent } when memory has stayed at 85% of the limit or more for 5 minutes in a row, up
//                            to the latest sample, else null. A gap of more than 90 seconds between samples ends the run,
//                            and so does a latest sample older than 90 seconds, so an item clears when the sampler stops.
// killsOf(store, from)       the times oom_kill rose since from
// build(store, now, { days, bucket })  the answer's health object: memory and process points per bucket (memory is the
//                            mean, processes the highest count), the peak, events per hour, the top process groups of
//                            the latest sample, and highOf.
'use strict';

const SECOND = 1000, HOUR = 60 * 60 * SECOND, DAY = 24 * HOUR;
const EVERY_MS = 30 * SECOND;
const KEEP_DAYS = 14;
const HIGH_SHARE = 0.85;
const HIGH_MS = 5 * 60 * SECOND;
const GAP_MS = 3 * EVERY_MS;
const MB = 1048576;
const round1 = (n) => Math.round(n * 10) / 10;
const finite = (n) => Number.isFinite(n);
const iso = (ms) => new Date(ms).toISOString();

const blank = () => ({ points: [], groups: [], peak: null, run: null, restarts: [] });
function shape(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = blank();
  if (Array.isArray(s.points)) out.points = s.points.filter((p) => Array.isArray(p) && finite(p[0]));
  if (Array.isArray(s.groups)) out.groups = s.groups.filter((g) => g && typeof g.name === 'string' && finite(g.mb) && finite(g.count));
  out.peak = finite(s.peak) ? s.peak : null;
  const r = s.run;
  if (r && finite(r.boot) && Number.isInteger(r.starts) && r.starts > 0) out.run = { boot: r.boot, starts: r.starts, stopped: r.stopped === true };
  if (Array.isArray(s.restarts)) out.restarts = s.restarts.filter((x) => x && finite(x.at) && ['oom', 'restart', 'unknown'].includes(x.cause)).map((x) => ({ at: x.at, cause: x.cause }));
  return out;
}

function take(store, now, s) {
  if (!s || !finite(s.used) || !finite(s.limit)) return false;
  const num = (v) => (finite(v) ? v : null), cnt = (v) => (finite(v) ? v : 0);
  store.points.push([now, Math.round(s.used), Math.round(finite(s.current) ? s.current : s.used), Math.round(s.limit), num(s.oomKill), num(s.max), cnt(s.claude), cnt(s.chrome), cnt(s.node), cnt(s.nodeDone)]);
  store.groups = s.groups || [];
  store.peak = finite(s.peak) ? s.peak : Math.max(store.peak || 0, s.current || s.used);
  const from = now - KEEP_DAYS * DAY;
  let i = 0;
  while (i < store.points.length && store.points[i][0] < from) i++;
  if (i) store.points.splice(0, i);
  return true;
}

function highOf(store, now) {
  const pts = store.points, last = pts[pts.length - 1];
  if (!last || now - last[0] > GAP_MS) return null;
  const over = (p) => p[3] > 0 && p[1] / p[3] >= HIGH_SHARE;
  if (!over(last)) return null;
  let first = last;
  for (let i = pts.length - 2; i >= 0 && over(pts[i]) && first[0] - pts[i][0] <= GAP_MS; i--) first = pts[i];
  if (last[0] - first[0] < HIGH_MS) return null;
  return { since: first[0], percent: Math.round((last[1] / last[3]) * 100) };
}

function rises(pts, col) {
  const out = [];
  let was = null;
  for (const p of pts) {
    const v = p[col];
    if (finite(v)) {
      const d = was === null ? 0 : v >= was ? v - was : v;
      if (d > 0) out.push([p[0], d]);
      was = v;
    }
  }
  return out;
}
const killsOf = (store, from) => rises(store.points, 4).filter(([at]) => at >= from).map(([at]) => at);

function build(store, now, { days, bucket }) {
  const from = now - Math.min(days, KEEP_DAYS) * DAY, size = Math.max(EVERY_MS, bucket);
  const groups = new Map();
  for (const p of store.points) {
    if (p[0] < from) continue;
    const at = Math.floor(p[0] / size) * size, g = groups.get(at) || { n: 0, used: 0, current: 0, limit: 0, claude: 0, chrome: 0, node: 0, nodeDone: 0 };
    g.n++; g.used += p[1]; g.current += p[2]; g.limit += p[3];
    for (const [k, col] of [['claude', 6], ['chrome', 7], ['node', 8], ['nodeDone', 9]]) g[k] = Math.max(g[k], p[col]);
    groups.set(at, g);
  }
  const sorted = [...groups.entries()].sort((a, b) => a[0] - b[0]);
  const events = new Map();
  for (const p of store.points) if (p[0] >= from) events.set(Math.floor(p[0] / HOUR) * HOUR, { limitHits: 0, oomKills: 0 });
  for (const [at, d] of rises(store.points, 5)) if (at >= from) events.get(Math.floor(at / HOUR) * HOUR).limitHits += d;
  for (const [at, d] of rises(store.points, 4)) if (at >= from) events.get(Math.floor(at / HOUR) * HOUR).oomKills += d;
  const high = highOf(store, now);
  return {
    memory: {
      points: sorted.map(([at, g]) => ({ at: iso(at), usedMb: round1(g.used / g.n / MB), currentMb: round1(g.current / g.n / MB), limitMb: round1(g.limit / g.n / MB) })),
      peakMb: finite(store.peak) ? round1(store.peak / MB) : null,
      events: [...events.entries()].sort((a, b) => a[0] - b[0]).map(([at, e]) => ({ at: iso(at), ...e })),
    },
    processes: { points: sorted.map(([at, g]) => ({ at: iso(at), claude: g.claude, chrome: g.chrome, node: g.node, nodeDone: g.nodeDone })) },
    groups: store.groups.map((g) => ({ name: g.name, count: g.count, mb: g.mb })),
    high: high ? { since: iso(high.since), percent: high.percent } : null,
  };
}

module.exports = { blank, shape, take, highOf, killsOf, build, EVERY_MS, KEEP_DAYS, HIGH_SHARE, HIGH_MS, GAP_MS };
