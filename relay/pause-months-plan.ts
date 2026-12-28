// The Metrics card of the manager's pauses on the Health floor: how many pauses the manager made in each month, how many
// were judged needed, and how long the room was paused. Plain functions with no side effects, so the tests run them on made-up
// incidents (relay/test/pause-months.test.ts). The incidents are the ones relay/incidents.ts keeps for 90 days.
//
// monthsOf(rows) -> { months, total }
//   rows    [{ at, minutes, verdict }]  at is the pause's start (ISO), minutes how long the room was paused (null while it is
//           still paused), verdict the counted answer, yes, partly or no, or null: the person's, else the manager's retro
//   months  oldest first, one per month that had a pause: { month: 'YYYY-MM' (UTC), pauses, yes, partly, no, none, minutes }
//           none is a pause nobody has judged yet. A pause still on counts as a pause and as none, and adds no minutes.
//   total   the same numbers over all months, with month null
const VERDICTS = ['yes', 'partly', 'no'];
const blank = (month) => ({ month, pauses: 0, yes: 0, partly: 0, no: 0, none: 0, minutes: 0 });

function monthsOf(rows) {
  const byMonth = new Map();
  const total = blank(null);
  for (const r of rows || []) {
    const at = Date.parse(r && r.at);
    if (!Number.isFinite(at)) continue;
    const month = new Date(at).toISOString().slice(0, 7);
    if (!byMonth.has(month)) byMonth.set(month, blank(month));
    const minutes = Number.isFinite(r.minutes) && r.minutes > 0 ? r.minutes : 0;
    const key = VERDICTS.includes(r.verdict) ? r.verdict : 'none';
    for (const m of [byMonth.get(month), total]) { m.pauses += 1; m[key] += 1; m.minutes += minutes; }
  }
  return { months: [...byMonth.values()].sort((a, b) => (a.month < b.month ? -1 : 1)), total };
}

export { monthsOf };
