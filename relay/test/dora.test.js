// The four DORA measures (relay/dora.js), from made-up Update records and main's red and green times.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const dora = require('../dora.js');

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const DAY = 24 * 3600000;
const at = (text) => Date.parse(text);
const iso = (ms) => new Date(ms).toISOString();
const pr = (n, sha, mergedAt, firstCommitAt, extra) => Object.assign({ pr: n, sha, mergedAt, firstCommitAt, revert: null }, extra || {});
const update = (endedAt, prs, extra) => Object.assign({ startedAt: iso(at(endedAt) - 60000), endedAt, from: 'a', to: 'b', waitedMs: 60000, result: 'done', commits: prs.map((p) => p.sha), prs }, extra || {});
const input = (updates, reds, tickets) => ({ now: NOW, from: NOW - 7 * DAY, days: 7, updates, reds: reds || [], tickets: tickets || [] });

const P696 = pr(696, 'sha696', '2026-11-29T14:20:40.000Z', '2026-11-29T09:00:00.000Z');
const P710 = pr(710, 'sha710', '2026-11-29T15:04:48.000Z', '2026-11-29T14:30:00.000Z');
const P700 = pr(700, 'sha700', '2026-11-30T10:00:00.000Z', '2026-11-30T08:00:00.000Z');
const P701 = pr(701, 'sha701', '2026-12-01T10:00:00.000Z', '2026-12-01T09:00:00.000Z');
const UPDATES = [
  update('2026-11-29T15:10:00.000Z', [P696, P710]),
  update('2026-11-30T11:00:00.000Z', [P700]),
  update('2026-12-01T12:00:00.000Z', [P701])
];
const RED = { repo: '/r', branch: 'main', sha: 'sha696', since: '2026-11-29T14:20:41.000Z', restoredAt: '2026-11-29T15:04:49.000Z' };

test('the 2026-11-29 example is one failure with a time to restore of 44 minutes', () => {
  const d = dora.build(input(UPDATES, [RED]));
  assert.strictEqual(d.enough, true);
  assert.strictEqual(d.changeFailure.failures, 1);
  assert.strictEqual(d.changeFailure.updates, 3);
  assert.strictEqual(d.changeFailure.failed, 1, 'the Update that brought #696 in is the one followed by a failure');
  assert.strictEqual(d.changeFailure.ratePercent, 33.3);
  assert.deepStrictEqual(d.changeFailure.kinds, { redMain: 1, rollback: 0, revert: 0 });
  assert.strictEqual(d.restore.count, 1);
  assert.strictEqual(d.restore.medianMinutes, 44);
  assert.strictEqual(d.restore.longestMinutes, 44);
});

test('deployment frequency counts only Updates that brought code in, within the range', () => {
  const rolled = update('2026-12-01T13:00:00.000Z', [], { result: 'rolled_back', to: 'c' });
  const refused = update('2026-12-01T14:00:00.000Z', [], { result: 'refused' });
  const old = update('2026-11-01T12:00:00.000Z', [P700]);
  const d = dora.build(input(UPDATES.concat([rolled, refused, old])));
  assert.strictEqual(d.deployment.count, 3);
  assert.strictEqual(d.deployment.perDay, 0.4);
  assert.strictEqual(d.changeFailure.updates, 4, 'a rolled back Update is counted, a refused one is not');
});

test('lead time runs from a PR\'s first commit to the Update that brought it in, with the median and the slowest three', () => {
  const d = dora.build(input(UPDATES));
  assert.strictEqual(d.leadTime.count, 4);
  assert.deepStrictEqual(d.leadTime.slowest.map((x) => x.pr), [696, 700, 701]);
  assert.strictEqual(d.leadTime.slowest.length, 3);
  assert.strictEqual(d.leadTime.slowest[0].minutes, 370, '09:00 to 15:10');
  assert.strictEqual(d.leadTime.medianMinutes, 180, 'the median of 40, 180, 180 and 370 minutes');
});

test('ticket to merge comes from the tickets the room already has', () => {
  const d = dora.build(input(UPDATES, [], [{ ticket: 'T-1', minutes: 60 }, { ticket: 'T-2', minutes: 300 }, { ticket: 'T-3', minutes: 120 }, { ticket: 'T-4', minutes: 30 }]));
  assert.strictEqual(d.leadTime.ticketToMerge.count, 4);
  assert.strictEqual(d.leadTime.ticketToMerge.medianMinutes, 90);
  assert.deepStrictEqual(d.leadTime.ticketToMerge.slowest.map((x) => x.ticket), ['T-2', 'T-3', 'T-1']);
});

test('a rollback is a failure, restored when the rollback is done', () => {
  const rolled = update('2026-12-01T13:30:00.000Z', [], { result: 'rolled_back', startedAt: '2026-12-01T13:00:00.000Z' });
  const d = dora.build(input(UPDATES.concat([rolled])));
  assert.deepStrictEqual(d.changeFailure.kinds, { redMain: 0, rollback: 1, revert: 0 });
  assert.strictEqual(d.changeFailure.failed, 1);
  assert.strictEqual(d.restore.medianMinutes, 30);
});

test('a revert PR is a failure, restored at its merge, and not counted twice when it fixed a red main already counted', () => {
  const revert = pr(702, 'sha702', '2026-12-01T16:00:00.000Z', '2026-12-01T15:50:00.000Z', { revert: 701 });
  const withRevert = UPDATES.concat([update('2026-12-01T16:30:00.000Z', [revert])]);
  let d = dora.build(input(withRevert));
  assert.deepStrictEqual(d.changeFailure.kinds, { redMain: 0, rollback: 0, revert: 1 });
  assert.strictEqual(d.restore.medianMinutes, 360, 'from #701 merging at 10:00 to the revert at 16:00');
  assert.strictEqual(d.changeFailure.failed, 1, 'the Update that brought #701 in');
  const red = { repo: '/r', branch: 'main', sha: 'sha701', since: '2026-12-01T10:00:05.000Z', restoredAt: '2026-12-01T16:00:05.000Z' };
  d = dora.build(input(withRevert, [red]));
  assert.deepStrictEqual(d.changeFailure.kinds, { redMain: 1, rollback: 0, revert: 0 });
  assert.strictEqual(d.changeFailure.failures, 1);
});

test('a main that is still red is a failure with no time to restore yet', () => {
  const d = dora.build(input(UPDATES, [Object.assign({}, RED, { restoredAt: null })]));
  assert.strictEqual(d.changeFailure.failures, 1);
  assert.strictEqual(d.restore.count, 0);
  assert.strictEqual(d.restore.open, 1);
  assert.strictEqual(d.restore.medianMinutes, null);
});

test('with fewer than three Updates in the record, the measures say there is not enough data', () => {
  const d = dora.build(input(UPDATES.slice(0, 2), [RED]));
  assert.strictEqual(d.enough, false);
  assert.strictEqual(d.minUpdates, 3);
  for (const k of ['deployment', 'leadTime', 'changeFailure', 'restore']) assert.strictEqual(d[k].available, false, k);
  assert.strictEqual(dora.build(input([])).enough, false);
});

test('the record says since when it counts, so a short record is not read as a quiet month', () => {
  assert.strictEqual(dora.build(input(UPDATES)).recordSince, '2026-11-29T15:10:00.000Z');
  assert.strictEqual(dora.build(input([])).recordSince, null);
});

test('main\'s red and green times: a red opens a failure and the next green closes it', () => {
  const run = (sha, createdAt) => ({ sha, createdAt });
  let log = [];
  log = dora.noteMain(log, { repo: '/r', branch: 'main', state: 'red', run: run('s1', '2026-11-29T14:20:41Z') });
  log = dora.noteMain(log, { repo: '/r', branch: 'main', state: 'red', run: run('s1', '2026-11-29T14:20:41Z') });
  assert.strictEqual(log.length, 1, 'the same red seen again is not a second failure');
  log = dora.noteMain(log, { repo: '/r', branch: 'main', state: 'green', at: '2026-11-29T15:04:49Z' });
  assert.deepStrictEqual(log, [{ repo: '/r', branch: 'main', sha: 's1', since: '2026-11-29T14:20:41.000Z', restoredAt: '2026-11-29T15:04:49.000Z' }]);
  log = dora.noteMain(log, { repo: '/r', branch: 'main', state: 'unknown' });
  assert.strictEqual(log.length, 1);
});

test('the merge log of git becomes PRs with their first commit, and spots a revert', () => {
  const out = [
    ['m1', 'p1 q1', '2026-11-29T14:20:40+00:00', 'Merge pull request #696 from o/task/x', 'Baked look test'].join('\t'),
    ['m2', 'p2 q2', '2026-11-29T15:04:48+00:00', 'Merge pull request #710 from o/revert-696-task-x', 'Revert "Baked look test"'].join('\t'),
    ['c3', 'p3', '2026-11-29T16:00:00+00:00', 'Fix a thing (#711)', ''].join('\t')
  ].join('\n');
  const prs = dora.prsOf(out, (p, q) => ({ q1: '2026-11-29T09:00:00+00:00', q2: '2026-11-29T14:30:00+00:00' }[q] || null));
  assert.deepStrictEqual(prs.map((p) => [p.pr, p.firstCommitAt, p.revert]), [
    [696, '2026-11-29T09:00:00.000Z', null],
    [710, '2026-11-29T14:30:00.000Z', 696],
    [711, '2026-11-29T16:00:00.000Z', null]
  ]);
  assert.strictEqual(prs[0].mergedAt, '2026-11-29T14:20:40.000Z');
});
