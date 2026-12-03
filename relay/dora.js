// The four DORA measures of the Metrics page, as plain functions of the Update record and main's red and
// green times (relay/updates.js keeps both), so the tests can run them on made-up data. build() makes the
// "dora" part of the answer of GET /metrics. What each number counts is in docs/manual/how-it-works.html#metrics-dora.
//   deployment frequency  the Updates in the range that brought new code in (result done)
//   lead time             for each PR merged in the range, its first commit to the Update that brought it in
//   change failure rate   the share of the Updates in the range (done or rolled back) followed by a failure:
//                         a red main, a rollback, or a revert PR
//   time to restore       for each failure, until main is green again, the rollback is done, or the revert merged
// Until the record has MIN_UPDATES Updates, every measure says it is not available, not a wrong number.
'use strict';

const MIN_UPDATES = 3;
const SLOWEST = 3;
const DAY = 24 * 60 * 60 * 1000;
const ms = (text) => Date.parse(text);
const iso = (at) => new Date(at).toISOString();
const round1 = (n) => Math.round(n * 10) / 10;
const minutes = (from, to) => Math.round(Math.max(0, to - from) / 60000);
function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : round1((s[m - 1] + s[m]) / 2);
}
const slowest = (list, key) => list.slice().sort((a, b) => b.minutes - a.minutes || (a[key] < b[key] ? -1 : 1)).slice(0, SLOWEST);
const isRevert = (p) => p.revert !== null && p.revert !== undefined && p.revert !== false;

function prsOf(out, firstOf) {
  const list = [];
  for (const line of String(out || '').split('\n').filter(Boolean)) {
    const [sha, parents, date, subject, body] = line.split('\t');
    const at = ms(date);
    if (!sha || !Number.isFinite(at)) continue;
    const ps = (parents || '').split(' ').filter(Boolean);
    const merge = /^Merge pull request #(\d+) from [^/\s]+\/(\S+)/.exec(subject || '');
    if (ps.length > 1 && merge) {
      const first = firstOf(ps[0], ps[1]), firstAt = first ? ms(first) : NaN;
      const reverts = /^revert-(\d+)\b/i.exec(merge[2]);
      list.push({ pr: Number(merge[1]), sha, mergedAt: iso(at), firstCommitAt: Number.isFinite(firstAt) ? iso(firstAt) : null, revert: reverts ? Number(reverts[1]) : /^Revert "/.test(body || '') ? true : null });
      continue;
    }
    const squash = ps.length === 1 && /\(#(\d+)\)$/.exec(subject || '');
    if (squash) list.push({ pr: Number(squash[1]), sha, mergedAt: iso(at), firstCommitAt: iso(at), revert: /^Revert "/.test(subject) ? true : null });
  }
  return list;
}

function noteMain(log, e) {
  const same = (r) => r.repo === e.repo && r.branch === e.branch;
  const open = log.find((r) => same(r) && !r.restoredAt);
  if (e.state === 'red' && !open && e.run) {
    const since = ms(e.run.createdAt);
    return log.concat({ repo: e.repo, branch: e.branch, sha: e.run.sha, since: iso(Number.isFinite(since) ? since : Date.now()), restoredAt: null });
  }
  if (e.state === 'green' && open) {
    const at = ms(e.at);
    return log.map((r) => (r === open ? Object.assign({}, r, { restoredAt: iso(Number.isFinite(at) ? at : Date.now()) }) : r));
  }
  return log;
}

function failuresOf({ counted, done, reds, from }) {
  const byPr = (n) => done.find((u) => u.prs.some((p) => p.pr === n));
  const byCommit = (sha) => done.find((u) => u.commits.includes(sha));
  const out = [];
  for (const r of reds) if (ms(r.since) >= from) out.push({ kind: 'redMain', start: ms(r.since), restored: r.restoredAt ? ms(r.restoredAt) : null, update: byCommit(r.sha) });
  for (const u of counted) if (u.result === 'rolled_back' && ms(u.endedAt) >= from) out.push({ kind: 'rollback', start: ms(u.startedAt), restored: ms(u.endedAt), update: u });
  const seen = new Set();
  for (const u of done) for (const p of u.prs) {
    if (!isRevert(p) || seen.has(p.pr) || ms(p.mergedAt) < from) continue;
    seen.add(p.pr);
    const target = typeof p.revert === 'number' ? byPr(p.revert) : null, broke = target && target.prs.find((x) => x.pr === p.revert);
    if (broke && reds.some((r) => r.sha === broke.sha)) continue;
    out.push({ kind: 'revert', start: broke ? ms(broke.mergedAt) : null, restored: ms(p.mergedAt), update: target || null });
  }
  return out;
}

function build({ now, from, days, updates, reds, tickets }) {
  const all = (updates || []).filter((u) => Number.isFinite(ms(u.endedAt))).sort((a, b) => ms(a.endedAt) - ms(b.endedAt));
  const counted = all.filter((u) => u.result === 'done' || u.result === 'rolled_back');
  const done = counted.filter((u) => u.result === 'done');
  const inRange = counted.filter((u) => ms(u.endedAt) >= from), brought = inRange.filter((u) => u.result === 'done');
  const enough = counted.length >= MIN_UPDATES;
  const failures = failuresOf({ counted, done, reds: reds || [], from });
  const failed = new Set(failures.map((f) => f.update).filter((u) => u && inRange.includes(u)));
  const kinds = { redMain: 0, rollback: 0, revert: 0 };
  for (const f of failures) kinds[f.kind]++;

  const merged = new Map();
  for (const u of brought) for (const p of u.prs) if (!merged.has(p.pr) && p.firstCommitAt && ms(p.mergedAt) >= from) merged.set(p.pr, { pr: p.pr, minutes: minutes(ms(p.firstCommitAt), ms(u.endedAt)) });
  const leads = [...merged.values()];
  const restored = failures.filter((f) => f.restored !== null && f.start !== null).map((f) => ({ kind: f.kind, minutes: minutes(f.start, f.restored) }));
  const shipped = (tickets || []).filter((t) => t.ticket && Number.isFinite(t.minutes));

  return {
    enough, minUpdates: MIN_UPDATES, recordSince: all.length ? all[0].endedAt : null, updatesKept: counted.length,
    deployment: { available: enough, count: brought.length, perDay: round1(brought.length / (days || (now - from) / DAY || 1)) },
    leadTime: {
      available: enough, count: leads.length, medianMinutes: median(leads.map((x) => x.minutes)), slowest: slowest(leads, 'pr'),
      ticketToMerge: { count: shipped.length, medianMinutes: median(shipped.map((t) => t.minutes)), slowest: slowest(shipped, 'ticket').map((t) => ({ ticket: t.ticket, minutes: t.minutes })) }
    },
    changeFailure: { available: enough, updates: inRange.length, failed: failed.size, failures: failures.length, kinds, ratePercent: inRange.length ? round1((failed.size / inRange.length) * 100) : null },
    restore: { available: enough, count: restored.length, open: failures.filter((f) => f.restored === null).length, medianMinutes: median(restored.map((x) => x.minutes)), longestMinutes: restored.length ? Math.max(...restored.map((x) => x.minutes)) : null }
  };
}

module.exports = { MIN_UPDATES, build, noteMain, prsOf };
