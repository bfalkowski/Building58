// The Lobby look of the Metrics page (office/metrics.html): the dial maths, the zone limits and the floors.
// The tests (relay/test/metrics-dials.test.ts) run this file with a stand-in window, so the
// maths is checked without a browser.
//
// ZONES is the one table of dial limits. Each dial reads one number from GET /metrics and has a green,
// an amber and a red zone:
//   better 'low'  green under `green`, red over `red`, amber between (review pressure, change failure,
//                 lead time, restore).
//   better 'high' red under `red`, green over `green`, amber between (deploys a day, desks working, no help).
//   better 'cap'  green under `amber` of the cap, amber from `amber`, red from `red` (merges today, where
//                 the cap is the Merges a day setting).
// A limit is in the dial's own unit: percent, hours (lead time), minutes (restore), desks, or merges.
// The scale runs from `min` to `max`, drawn over a 270 degree sweep, from -135 degrees (bottom left) to
// +135 degrees (bottom right). A reading past either end of the scale pins the needle at that end. A
// reading that is missing (null) sits at the start and has the zone 'none', and the dial says so in words.
// LAYOUT lists the card ids each floor holds. Every card of the Plain page is in it, so the Lobby look
// drops nothing. dials() turns a GET /metrics answer into the 8 dial readings, each with its number as
// text, its zone as a word, and the arcs to draw.
// The cache dial is a ninth zone, kept apart from ORDER: the Tokens floor draws one for each role, read by
// cacheDials() from spend.roles as cacheRead / (input + cacheWrite + cacheRead). A role with no turns, or
// no input tokens at all, reads null, says 'no turns', and its needle rests at the start: never NaN. The
// dial guide lists it as one row, with its Good looks like line (CACHE_GOOD), which the card repeats.
(function (root) {
  'use strict';
  const START = -135, SWEEP = 270;
  const DEFAULT_CAP = 10;
  const ZONES = {
    merges: { title: 'Merges today', reads: "PRs Autopilot merged today (UTC), against the Merges a day setting. Merges by a person are not counted. Green under 75% of the cap, amber from 75%, red from 92%, where Autopilot stops for the day.", style: 'speedometer', better: 'cap', amber: 0.75, red: 0.92, min: 0, max: DEFAULT_CAP },
    deploys: { title: 'Deploys a day', reads: "Updates a day that brought new code into the room (DORA). Too few means changes pile up.", style: 'speedometer', better: 'high', red: 1, green: 3, min: 0, max: 6 },
    review: { title: 'Review pressure', reads: "The share of ticket time spent waiting for a review or in review, from Where the time went. Much time in review slows every ticket.", style: 'gauge', better: 'low', green: 40, red: 60, min: 0, max: 100 },
    failure: { title: 'Change failure', reads: "The share of Updates followed by a red main, a rollback or a revert PR (DORA).", style: 'gauge', better: 'low', green: 15, red: 22, min: 0, max: 40 },
    desks: { title: 'Desks working', reads: "The average number of desks working at once, from the desk samples. Idle desks under it show the share of staffed desks that were idle.", style: 'speedometer', better: 'high', red: 2, green: 5, min: 0, max: 9 },
    lead: { title: 'Lead time', reads: "The median time from a PR's first commit to the Update that brought it in (DORA).", style: 'speedometer', better: 'low', green: 8, red: 16, min: 0, max: 24 },
    restore: { title: 'Restore', reads: "The median time until main is green again after a failure (DORA).", style: 'gauge', better: 'low', green: 15, red: 30, min: 0, max: 60 },
    nohelp: { title: 'No help', reads: "The share of merged tickets that Autopilot took first try, with no review fix and no hand.", style: 'gauge', better: 'high', red: 30, green: 60, min: 0, max: 100 }
  };
  const CACHE_GOOD = 'most of what a turn reads comes from the cache: 85% or more for each role.';
  ZONES.cache = { title: 'Cache hit', reads: 'The share of the input a session read from the cache, not paid again: cache reads over input, cache writes and cache reads, for each role. Low means the context is written again and again.', style: 'gauge', better: 'high', red: 60, green: 85, min: 0, max: 100 };
  const ORDER = ['merges', 'deploys', 'review', 'failure', 'desks', 'lead', 'restore', 'nohelp'];
  const UNITS = { cache: '%', merges: '', deploys: ' a day', review: '%', failure: '%', desks: '', lead: ' h', restore: ' min', nohelp: '%' };
  const LAYOUT = {
    lobby: ['rounds', 'outcomes'],
    '1': ['zero', 'improving', 'moves', 'merged', 'new-tickets', 'proposals', 'per-ticket', 'where'],
    '2': ['stalls', 'relay-fixed', 'came-back', 'waits', 'findings', 'traces', 'refused', 'leftovers', 'github', 'head-to-head', 'shadow'],
    '3': ['desks', 'lead', 'undone', 'pm'],
    '4': ['wakes', 'usd-day', 'usd-roles', 'tokens-day', 'tokens-roles', 'tokens-cache', 'tokens-writes', 'tokens-role-day', 'tokens-biggest', 'tokens-none'],
    h: ['health-memory', 'health-events', 'health-processes', 'health-uptime', 'health-restarts', 'health-pauses', 'health-mutation'],
    b: ['cpu', 'delay', 'memory', 'dora', 'red-weeks']
  };
  const FLOORS = [
    { id: '1', name: 'Flow' },
    { id: '2', name: 'Trouble' },
    { id: '3', name: 'People' },
    { id: '4', name: 'Tokens' },
    { id: 'h', name: 'Health' },
    { id: 'b', name: 'Plant room' }
  ];

  const round1 = (n) => Math.round(n * 10) / 10;
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const has = (v) => typeof v === 'number' && Number.isFinite(v);
  function hoursText(h) { return h >= 1 ? round1(h) + ' h' : Math.round(h * 60) + ' min'; }
  function minutesText(m) { return has(m) ? hoursText(m / 60) : 'none'; }

  function scale(key, opts) {
    const z = ZONES[key], o = opts || {};
    if (z.better === 'cap') return { min: 0, max: Math.max(1, Math.floor(Number(o.cap)) || DEFAULT_CAP) };
    if (key === 'desks' && has(o.desks) && o.desks > z.max) return { min: z.min, max: Math.ceil(o.desks) };
    return { min: z.min, max: z.max };
  }
  function edges(key, opts) {
    const z = ZONES[key], s = scale(key, opts);
    if (z.better === 'cap') return { first: z.amber * s.max, second: z.red * s.max };
    return z.better === 'low' ? { first: z.green, second: z.red } : { first: z.red, second: z.green };
  }
  function zoneOf(key, value, opts) {
    if (!has(value)) return 'none';
    const z = ZONES[key], e = edges(key, opts);
    if (z.better === 'cap') return value >= e.second ? 'red' : value >= e.first ? 'amber' : 'green';
    if (z.better === 'low') return value < e.first ? 'green' : value > e.second ? 'red' : 'amber';
    return value < e.first ? 'red' : value > e.second ? 'green' : 'amber';
  }
  function fraction(key, value, opts) {
    const s = scale(key, opts);
    if (!has(value)) return 0;
    return Math.max(0, Math.min(1, (value - s.min) / (s.max - s.min)));
  }
  function angle(key, value, opts) { return START + SWEEP * fraction(key, value, opts); }
  function zoneArcs(key, opts) {
    const z = ZONES[key], e = edges(key, opts), a = fraction(key, e.first, opts), b = fraction(key, e.second, opts);
    const names = z.better === 'high' ? ['red', 'amber', 'green'] : ['green', 'amber', 'red'];
    return [{ zone: names[0], from: 0, to: a }, { zone: names[1], from: a, to: b }, { zone: names[2], from: b, to: 1 }];
  }
  function point(cx, cy, r, deg) {
    const t = (deg * Math.PI) / 180;
    return { x: cx + r * Math.sin(t), y: cy - r * Math.cos(t) };
  }
  function arcPath(cx, cy, r, from, to) {
    const a = START + SWEEP * from, b = START + SWEEP * to, p = point(cx, cy, r, a), q = point(cx, cy, r, b);
    return 'M' + round1(p.x) + ',' + round1(p.y) + ' A' + r + ',' + r + ' 0 ' + ((b - a) > 180 ? 1 : 0) + ' 1 ' + round1(q.x) + ',' + round1(q.y);
  }
  function limitsText(key, opts) {
    const z = ZONES[key], e = edges(key, opts), s = scale(key, opts), u = UNITS[key], n = (v) => String(round1(v)) + u;
    if (z.better === 'cap') return { green: 'under ' + n(e.first), amber: n(e.first) + ' to under ' + n(e.second), red: n(e.second) + ' or more' };
    if (z.better === 'low') return { green: 'under ' + n(e.first), amber: n(e.first) + ' to ' + n(e.second), red: 'over ' + n(e.second), scale: n(s.min) + ' to ' + n(s.max) };
    return { red: 'under ' + n(e.first), amber: n(e.first) + ' to ' + n(e.second), green: 'over ' + n(e.second), scale: n(s.min) + ' to ' + n(s.max) };
  }

  function readings(d, opts) {
    const o = opts || {}, cap = Math.max(1, Math.floor(Number(o.cap)) || DEFAULT_CAP);
    const days = (d.merged && d.merged.days) || [], today = days.length ? days[days.length - 1] : null;
    const dora = d.dora || {}, minutes = (d.where && d.where.minutes) || {}, all = sum(Object.keys(minutes).map((k) => Number(minutes[k]) || 0));
    const points = (d.desks && d.desks.points) || [], n = points.length;
    const avg = (k) => (n ? sum(points.map((p) => Number(p[k]) || 0)) / n : null);
    const staffed = n ? avg('working') + avg('idle') + avg('waiting') + avg('stuck') : 0;
    const total = n ? staffed + avg('free') : null;
    const enough = !!dora.enough;
    const failure = enough && dora.changeFailure ? dora.changeFailure.ratePercent : null;
    const restore = enough && dora.restore && dora.restore.count ? dora.restore.medianMinutes : null;
    const lead = enough && dora.leadTime && dora.leadTime.count && has(dora.leadTime.medianMinutes) ? dora.leadTime.medianMinutes / 60 : null;
    const noHelp = d.numbers ? d.numbers.noHelpShare : null;
    return {
      merges: { value: today ? today.autopilot : 0, text: String(today ? today.autopilot : 0), sub: 'of ' + cap + ' a day' },
      deploys: { value: enough ? dora.deployment.perDay : null, text: enough ? String(round1(dora.deployment.perDay)) : 'no data', sub: 'Updates a day' },
      review: { value: all ? ((Number(minutes.in_review) || 0) + (Number(minutes.waiting_review) || 0)) / all * 100 : null, sub: 'of ticket time in review' },
      failure: { value: has(failure) ? failure : null, sub: 'of Updates fail' },
      desks: { value: n ? avg('working') : null, sub: n && staffed ? 'idle ' + Math.round(avg('idle') / staffed * 100) + '% of staffed desks' : 'no desk samples' },
      lead: { value: lead, text: has(lead) ? hoursText(lead) : null, sub: 'median, first commit to Update' },
      restore: { value: restore, text: has(restore) ? minutesText(restore) : null, sub: enough && dora.restore && dora.restore.open ? 'still red' : 'median, to green again' },
      nohelp: { value: has(noHelp) ? noHelp : null, sub: 'merged first try' },
      desksTotal: total
    };
  }
  function dials(d, opts) {
    const r = readings(d, opts), scaleOpts = { cap: opts && opts.cap, desks: r.desksTotal };
    return ORDER.map((key) => {
      const z = ZONES[key], x = r[key], v = has(x.value) ? x.value : null;
      let text = x.text;
      if (text === undefined) text = v === null ? 'no data' : String(round1(v)) + (key === 'review' || key === 'failure' || key === 'nohelp' ? '%' : '');
      if (text === null) text = 'no data';
      return { key, title: z.title, reads: z.reads, style: z.style, value: v, text, sub: x.sub, zone: zoneOf(key, v, scaleOpts), angle: angle(key, v, scaleOpts), arcs: zoneArcs(key, scaleOpts), limits: limitsText(key, scaleOpts), scale: scale(key, scaleOpts) };
    });
  }
  const ROLE_NAMES = { dev: 'Dev', reviewer: 'Reviewer', lead: 'Lead', pm: 'PM', manager: 'Manager', coo: 'COO', security: 'Security' };
  function cacheRate(r) {
    const all = (Number(r.input) || 0) + (Number(r.cacheWrite) || 0) + (Number(r.cacheRead) || 0);
    return (Number(r.turns) || 0) > 0 && all > 0 ? (Number(r.cacheRead) || 0) / all * 100 : null;
  }
  function cacheDials(d) {
    const roles = (d.spend && d.spend.roles) || {};
    return Object.keys(roles).map((role) => {
      const v = cacheRate(roles[role]), z = ZONES.cache;
      return { key: 'cache-' + role, role, title: ROLE_NAMES[role] || role, reads: z.reads, style: z.style, value: v, text: v === null ? 'no turns' : String(round1(v)) + '%', sub: (Number(roles[role].turns) || 0) + ' turns', zone: zoneOf('cache', v), angle: angle('cache', v), arcs: zoneArcs('cache'), limits: limitsText('cache'), scale: scale('cache') };
    });
  }
  function flipText(text) { return Array.from(String(text)); }

  const api = { ZONES, ORDER, LAYOUT, FLOORS, START, SWEEP, scale, zoneOf, fraction, angle, zoneArcs, point, arcPath, limitsText, dials, cacheDials, cacheRate, CACHE_GOOD, ROLE_NAMES, flipText, hoursText, minutesText };
  root.MetricsDials = api;
})(window);
