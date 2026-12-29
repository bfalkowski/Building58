// Which relay workers fix jams, and whether each still does. A worker is one of the relay's own fixers: the
// relay mechanic, Autopilot, the flake rerun, the network rerun and the prompt closer. Each writes its jams by 'the relay' with its
// worker id (relay/jams.ts), so the Metrics page can count what the relay fixed by itself, by kind and worker,
// per day for the last 7 days (fixesOf, shown as Jams the relay fixed). brokenOf is the positive live control:
// a kind some worker covers that a person fixed by hand in the last 7 days while the relay fixed none of it is
// "this worker may be broken", one line on Needs you (relay/needs-you.ts). The kind may also be a worker that is
// switched off, such as the mechanic while Let the mechanic clear known jams is off, and the line says to check that.
// Both are plain functions of jams already sorted into those fixed by the relay and by hand, with the time handed
// in, so the tests run them with no relay. They hold no clock and read no file.
const DAY = 24 * 60 * 60 * 1000;
const DAYS = 7;
const WORKERS = {
  mechanic: { label: 'Relay mechanic', kinds: ['merged-not-done', 'no-first-review', 'waits-on-state', 'news-untold', 'silent-ended', 'pr-create-refused', 'review-post-refused', 'push-hold-red-ci', 'no-new-commit', 'dev-idle'] },
  autopilot: { label: 'Autopilot', kinds: ['dev-idle', 'handed-over', 'push-hold-red-ci', 'push-refused'] },
  flake: { label: 'Flake rerun', kinds: ['flake-blocks'] },
  network: { label: 'Network rerun', kinds: ['network-rerun'] },
  prompt: { label: 'Prompt closer', kinds: ['news-behind-menu'] }
};
const OTHER = 'other';
const workerOf = (j) => (Object.hasOwn(WORKERS, j && j.worker) ? j.worker : OTHER);
const labelOf = (worker) => (WORKERS[worker] ? WORKERS[worker].label : 'Other');
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
const daysOf = (now) => Array.from({ length: DAYS }, (_, i) => dayOf(now - (DAYS - 1 - i) * DAY));
const inWindow = (j, now) => { const at = Date.parse(j.at); return at > now - DAYS * DAY && at <= now; };

function fixesOf(relayJams, now, labels) {
  const days = daysOf(now), rows = new Map<string, any>();
  for (const j of relayJams) {
    if (!inWindow(j, now)) continue;
    const worker = workerOf(j), key = worker + ' ' + j.kind;
    if (!rows.has(key)) rows.set(key, { worker, workerLabel: labelOf(worker), kind: j.kind, label: (labels && labels[j.kind]) || j.kind, days: days.map(() => 0), total: 0 });
    const row = rows.get(key), i = days.indexOf(dayOf(Date.parse(j.at)));
    if (i >= 0) { row.days[i]++; row.total++; }
  }
  return { days, rows: [...rows.values()].sort((a, b) => b.total - a.total || (a.worker + a.kind < b.worker + b.kind ? -1 : 1)) };
}

function brokenOf(handJams, relayJams, now, labels) {
  const relayKinds = new Set(relayJams.filter((j) => inWindow(j, now)).map((j) => j.kind));
  const hand = new Map<string, number>(), last = new Map<string, string>();
  for (const j of handJams) if (inWindow(j, now)) { hand.set(j.kind, (hand.get(j.kind) || 0) + 1); last.set(j.kind, dayOf(Math.max(Date.parse(j.at), Date.parse(last.get(j.kind) || j.at)))); }
  const out = [];
  for (const [kind, count] of hand) {
    const workers = Object.keys(WORKERS).filter((w) => WORKERS[w].kinds.includes(kind));
    if (!workers.length || relayKinds.has(kind)) continue;
    const label = (labels && labels[kind]) || kind;
    out.push({ id: 'worker-broken|' + kind + '|' + last.get(kind), kind, workers, line: 'The ' + workers.map(labelOf).join(' or ') + ' may be broken: ' + count + (count === 1 ? ' jam' : ' jams') + ' of the kind "' + label + '" were fixed by hand in the last ' + DAYS + ' days and the relay fixed none. Check that the worker is on and read its log.' });
  }
  return out.sort((a, b) => (a.kind < b.kind ? -1 : 1));
}

export { fixesOf, brokenOf, workerOf, labelOf, WORKERS, DAYS };
