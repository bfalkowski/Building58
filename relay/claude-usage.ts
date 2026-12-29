// How much of the person's Claude subscription is left, for the 5-hour limit and the weekly limit. Every session
// of the room uses the one subscription, so when a limit runs out every session stops.
// The source is the one Claude Code documents for a status line command: rate_limits.five_hour and
// rate_limits.seven_day, each with used_percentage (0 to 100) and resets_at (Unix epoch seconds), in the JSON it
// hands relay/status-line.ts (https://code.claude.com/docs/en/statusline). Claude Code adds them only for claude.ai
// Pro, Max and Ultra, only after a session's first API response, and drops a window once its reset time passes.
// The status line sends them to the relay with the session's own token (POST /terminals/context, field limits),
// the relay keeps them here in memory, and the room page reads them with GET /terminals/usage. The read costs no
// model tokens and no request of its own: it rides on the status line Claude Code already runs. The token is never
// kept here: only two numbers and a time for each window.
//
//   limitsOf(input) -> { five_hour: { used_percentage, resets_at }, seven_day: ... } from a status line input, or null
//   note(limits, now) -> keeps each window that is valid and not past its reset, at the time now; returns true if any was kept
//   holdProblem({ on, level, view }) -> why a new start is held, or null. Held only while on and a window that is known has used more than level percent;
//     a window that is not known never holds, so a missing reading starts work as before. Off by default (settings Hold new starts above a usage level and Hold new starts above this usage). It compares the rounded percent left, so a fraction of a point either way is not counted.
//   view(now) -> { readAt, fiveHour, sevenDay }; a window is { known: true, leftPercent, resetsAt, readAt } or { known: false }
//
// A window is "not known" when nothing was read, when the number is older than STALE_MS, or when its reset time has
// passed: then the percent it showed belongs to a window that is over. The relay never shows an old number as current
// and never makes one up. A restart forgets the numbers until a session reports again. readAt is the time of the
// newest number shown, or null.
const WINDOWS = { five_hour: 'fiveHour', seven_day: 'sevenDay' };
const STALE_MS = 15 * 60 * 1000;
const kept = new Map<string, { used: number, resetsAt: number, at: number }>();

function limitOf(w) {
  if (!w || typeof w !== 'object') return null;
  const used = w.used_percentage, resets = w.resets_at;
  if (typeof used !== 'number' || !isFinite(used) || typeof resets !== 'number' || !isFinite(resets) || resets <= 0) return null;
  return { used_percentage: Math.max(0, Math.min(100, used)), resets_at: resets };
}

function limitsOf(input) {
  const r = input && typeof input === 'object' ? input.rate_limits : null;
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const key of Object.keys(WINDOWS)) { const l = limitOf(r[key]); if (l) out[key] = l; }
  return Object.keys(out).length ? out : null;
}

function note(limits, now) {
  let any = false;
  const l = limits && typeof limits === 'object' ? limits : {};
  for (const key of Object.keys(WINDOWS)) {
    const w = limitOf(l[key]);
    if (!w || w.resets_at * 1000 <= now) continue;
    kept.set(key, { used: w.used_percentage, resetsAt: w.resets_at * 1000, at: now });
    any = true;
  }
  return any;
}

function windowOf(key, now) {
  const k = kept.get(key);
  if (!k || now - k.at > STALE_MS || k.resetsAt <= now) return { known: false };
  return { known: true, leftPercent: Math.round(100 - k.used), resetsAt: new Date(k.resetsAt).toISOString(), readAt: new Date(k.at).toISOString() };
}

function view(now) {
  const out: any = { fiveHour: windowOf('five_hour', now), sevenDay: windowOf('seven_day', now) };
  out.readAt = [out.fiveHour, out.sevenDay].filter((w) => w.known).map((w) => w.readAt).sort().pop() || null;
  return out;
}

const NAMES = { fiveHour: '5-hour', sevenDay: 'weekly' };
function holdProblem({ on, level, view: v }) {
  if (!on || !(level >= 0) || !v) return null;
  for (const key of Object.keys(NAMES)) {
    const w = v[key];
    if (!w || !w.known) continue;
    const used = 100 - w.leftPercent;
    if (used > level) return 'The ' + NAMES[key] + ' usage limit is ' + used + '% used, above the ' + level + '% set in Settings, so nothing new starts. It resets at ' + w.resetsAt + '.';
  }
  return null;
}

function forget() { kept.clear(); }

export { STALE_MS, limitsOf, note, view, holdProblem, forget };
