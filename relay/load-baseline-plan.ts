// What is normal for each load value on this machine (989, part 2). The room sample (relay/metrics-plan.ts) keeps, as its last
// column, the id of the machine key it was taken on. The key is the host name, the CPU count, the memory limit in MB and whether the
// room runs in a container. When the key changes, the baseline starts again and the old one is kept apart, frozen as it stood.
//   baselineOf(rows, working, id)   the baseline of one key: { id, state, days, samples, median, top }. It counts only the samples of that
//                                   key taken while a desk was working (working is the set of sample times with one), so an idle week
//                                   teaches nothing. The values are memory share, CPU share, memory pressure and CPU pressure, each
//                                   with its median and its top tenth (the 90th percentile, nearest rank). days is the time from the
//                                   first to the last of those samples, in days to one place. Under NEEDS_DAYS the state is
//                                   "learning" and median and top are null; from NEEDS_DAYS it is "ready".
//   A host name that is only a container id (12 to 64 hex digits) is the same name for every container, so a redeploy is not a new machine.
//   follow(state, key, now, rows, working)   keeps the saved state { current, machines }. The first key it sees is only recorded. A different
//                                   key freezes the old baseline, makes the new key current and returns the one line for #office; the same
//                                   key returns null, so the line goes once. Going back to a key picks up its samples again.
//   view(state, rows, working)      { current, others } for the page and for low-load mode: the live baseline of the current key and the
//                                   frozen baseline of each other key.
//   workingAts(desks)               the times at which any channel had a desk working, from the desk samples.
import { oneLine } from './clean.ts';

const DAY = 24 * 60 * 60 * 1000;
const NEEDS_DAYS = 3;
const COLUMNS = { at: 0, memoryPressure: 9, cpuPressure: 10, memory: 12, cpu: 13, key: 14 };
const VALUES = ['memory', 'cpu', 'memoryPressure', 'cpuPressure'];

const round = (v, places = 4) => Math.round(v * 10 ** places) / 10 ** places;
function keyOf(m) {
  const named = oneLine(String(m && m.host || ''), 80).replaceAll('|', ' '), host = /^[0-9a-f]{12,64}$/.test(named) ? 'container-id' : named, cpus = Number(m && m.cpus) || 0, memoryMb = Math.round((Number(m && m.limit) || 0) / 1048576), container = !!(m && m.container);
  return { id: host + '|' + cpus + '|' + memoryMb + '|' + (container ? 'container' : 'host'), host, cpus, memoryMb, container };
}
function median(sorted) {
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}
const topTenth = (sorted) => sorted[Math.ceil(sorted.length * 0.9) - 1];
function workingAts(desks) {
  const out = new Set();
  for (const list of Object.values<any>(desks || {})) for (const row of list) if (row[1] > 0) out.add(row[0]);
  return out;
}
function baselineOf(rows, working, id) {
  const mine = rows.filter((r) => r[COLUMNS.key] === id && working.has(r[COLUMNS.at]));
  const times = mine.map((r) => r[COLUMNS.at]);
  const days = mine.length ? round((Math.max(...times) - Math.min(...times)) / DAY, 1) : 0;
  const out: Record<string, any> = { id, state: days >= NEEDS_DAYS ? 'ready' : 'learning', days, needsDays: NEEDS_DAYS, samples: mine.length, median: null, top: null };
  if (out.state === 'learning') return out;
  out.median = {};
  out.top = {};
  for (const name of VALUES) {
    const sorted = mine.map((r) => r[COLUMNS[name]]).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    out.median[name] = sorted.length ? round(median(sorted)) : null;
    out.top[name] = sorted.length ? round(topTenth(sorted)) : null;
  }
  return out;
}
const blank = () => ({ current: null, machines: {} });
function shape(x) {
  const s = x && typeof x === 'object' ? x : {};
  const machines = s.machines && typeof s.machines === 'object' && !Array.isArray(s.machines) ? s.machines : {};
  const known = typeof s.current === 'string' && machines[s.current] && typeof machines[s.current].key === 'object' && machines[s.current].key;
  return { current: known ? s.current : null, machines };
}
const differences = (was, now) => ['host', 'cpus', 'memoryMb', 'container']
  .filter((k) => was[k] !== now[k])
  .map((k) => ({ host: 'host name', cpus: 'CPUs', memoryMb: 'memory limit (MB)', container: 'container' }[k] + ' ' + was[k] + ' to ' + now[k]));
function follow(state, key, now, rows, working) {
  if (state.current === key.id) return null;
  const was = state.current ? state.machines[state.current] : null;
  if (was) {
    was.frozen = baselineOf(rows, working, state.current);
    was.endedAt = now;
  }
  const next = state.machines[key.id] || (state.machines[key.id] = { key, since: now });
  delete next.frozen;
  delete next.endedAt;
  state.current = key.id;
  if (!was) return null;
  return 'The machine key changed (' + differences(was.key, key).join(', ') + '). The load baseline starts again on the new key and still learns for ' + NEEDS_DAYS + ' days. The old baseline is kept apart.';
}
function view(state, rows, working) {
  const others = Object.entries<any>(state.machines).filter(([id, m]) => id !== state.current && m.frozen).map(([, m]) => ({ key: m.key, since: m.since, endedAt: m.endedAt, baseline: m.frozen }));
  return { current: state.current ? { key: state.machines[state.current].key, baseline: baselineOf(rows, working, state.current) } : null, others };
}

export { NEEDS_DAYS, COLUMNS, keyOf, baselineOf, follow, view, workingAts, blank, shape };
