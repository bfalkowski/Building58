// The Improving card's week-by-week numbers (relay/improving-plan.ts), from a small set of made-up merges,
// findings, jams and red spells, and the file that keeps them across a restart (relay/metrics.ts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as plan from '../improving-plan.ts';
import { relay, until } from './helpers.ts';

const DAY = 86400000;
const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const ago = (days) => NOW - days * DAY;
const iso = (at) => new Date(at).toISOString();
let n = 0;

function merged(daysAgo, minutes, fixes) {
  const id = 'm' + (++n), end = ago(daysAgo), start = end - minutes * 60000, pr = 'https://github.com/o/r/pull/' + n;
  const history: any[] = [{ at: iso(start), type: 'created' }];
  for (let i = 0; i < fixes; i++) history.push({ at: iso(start + (i + 1) * 1000), type: 'moved', to: 'changes_requested', by: 'Lead' });
  history.push({ at: iso(end), type: 'merged', pr });
  return { id, ticket: 'T-' + n, state: 'done', pr, createdAt: iso(start), history };
}
const finding = (daysAgo, label, weight, state?) => ({ at: ago(daysAgo), label, weight, state: state || 'open', pr: 'p', commit: 'c' });
const jam = (daysAgo, by) => ({ at: iso(ago(daysAgo)), kind: 'main-red', by });
const red = (daysAgo) => ({ since: iso(ago(daysAgo)), restoredAt: null });

const THIS = [merged(0.2, 60, 0), merged(1, 40, 0), merged(2, 80, 1)];
const BEFORE = [merged(8, 100, 2), merged(9, 120, 1), merged(10, 90, 0), merged(11, 110, 2)];
const INPUT = {
  now: NOW, range: '30d', runs: [], hands: [], events: [], reviews: [],
  tasks: THIS.concat(BEFORE),
  findings: [finding(1, 'test-weak', 'fix-now'), finding(2, 'test-weak', 'fix-now', 'false-alarm'), finding(9, 'test-weak', 'fix-now'), finding(9, 'test-weak', 'fix-now'), finding(10, 'test-weak', 'fix-now'), finding(10, 'test-weak', 'fix-now'), finding(10, 'test-weak', 'fix-now'), finding(13.5, 'test-weak', 'fix-now'), finding(2, 'test-weak', 'follow-up', 'unmeasured')],
  jams: [jam(1, 'person'), jam(9, 'person'), jam(9, 'person'), jam(9, 'person'), jam(3, 'autopilot')],
  reds: [red(10), red(9), red(1)]
};

test('week by week: this week, last week and the first week, each measure with its arrow and plain words', () => {
  const store = plan.blank();
  assert.strictEqual(plan.record(store, 't', INPUT, NOW), true);
  const v = plan.view(store, 't', NOW), by = (k) => v.measures.find((m) => m.key === k);
  assert.strictEqual(v.available, true);
  assert.strictEqual(v.since, '2026-11-20');
  assert.deepStrictEqual([by('merged').last, by('merged').now], [4, 3]);
  assert.deepStrictEqual([by('roundsPerPr').last, by('roundsPerPr').now], [2.3, 1.3]);
  assert.strictEqual(by('roundsPerPr').arrow, '↓');
  assert.strictEqual(by('roundsPerPr').verdict, 'better');
  assert.strictEqual(by('roundsPerPr').line, 'Review rounds per PR: 2.3 a week ago, 1.3 now, better.');
  assert.deepStrictEqual([by('medianMinutes').last, by('medianMinutes').now], [105, 60]);
  assert.deepStrictEqual([by('fixNowPerPr').last, by('fixNowPerPr').now], [1.5, 0.7]);
  assert.deepStrictEqual([by('firstTryShare').last, by('firstTryShare').now], [25, 67]);
  assert.strictEqual(by('firstTryShare').verdict, 'better', 'a higher share of first tries is better');
  assert.strictEqual(by('merged').verdict, 'worse', 'fewer tickets merged is worse');
  assert.deepStrictEqual([by('jamsByHand').countNow, by('mainRed').countNow], [1, 1], 'a jam the Autopilot fixed is not fixed by hand');
  assert.deepStrictEqual([by('jamsByHand').last, by('jamsByHand').now], [null, null], 'a week of fewer than 5 merges has no rate');
  assert.strictEqual(by('jamsByHand').line, 'Jams fixed by hand: not enough to compare, fewer than 5 merged tickets a week ago.');
  assert.strictEqual(by('jamsByHand').arrow, '');
  assert.deepStrictEqual(v.labels.map((l) => [l.label, l.fixNowPerPr, l.falseAlarms, l.unmeasured]), [['test-weak', 0.7, 1, 1]]);
});

test('the first week recorded stays the baseline, and a day that has closed does not change', () => {
  const store = plan.blank();
  plan.record(store, 't', INPUT, NOW);
  const first = plan.view(store, 't', NOW).measures.find((m) => m.key === 'roundsPerPr').first;
  assert.strictEqual(first, 2.3);
  const later = NOW + 20 * DAY, quiet = { ...INPUT, now: later, tasks: [], findings: [], jams: [], reds: [] };
  plan.record(store, 't', quiet, later);
  const v = plan.view(store, 't', later);
  assert.strictEqual(v.measures.find((m) => m.key === 'roundsPerPr').first, 2.3, 'the data is gone from the inputs, and the baseline stays');
  assert.strictEqual(v.since, '2026-11-20');
  assert.strictEqual(plan.record(store, 't', quiet, later), false, 'a second record with the same data changes nothing');
});

test('a week with no number says so in words, and a quiet room has no card yet', () => {
  const store = plan.blank();
  assert.strictEqual(plan.record(store, 't', { ...INPUT, tasks: [], findings: [], jams: [], reds: [] }, NOW), false);
  assert.strictEqual(plan.view(store, 't', NOW).available, false);
  plan.record(store, 't', { ...INPUT, tasks: THIS, jams: [], reds: [], findings: [] }, NOW);
  const m = plan.view(store, 't', NOW).measures.find((x) => x.key === 'roundsPerPr');
  assert.strictEqual(m.verdict, 'unknown');
  assert.match(m.line, /no number a week ago yet\.$/);
});

test('a number that did not move reads no change', () => {
  const same = [merged(8, 60, 0), merged(0.5, 60, 0)];
  const store = plan.blank();
  plan.record(store, 't', { ...INPUT, tasks: same, findings: [], jams: [], reds: [] }, NOW);
  const m = plan.view(store, 't', NOW).measures.find((x) => x.key === 'medianMinutes');
  assert.strictEqual(m.line, 'Median minutes from start to merge: 60 minutes a week ago, 60 minutes now, no change.');
  assert.strictEqual(m.arrow, '→');
});

test('shape drops what is not a day row', () => {
  const s = plan.shape({ days: { t: { '2026-12-01': { merged: 1 }, nope: { merged: 2 }, '2026-12-02': 5 }, u: 3 } });
  assert.deepStrictEqual(Object.keys(s.days.t), ['2026-12-01']);
  assert.deepStrictEqual(plan.shape(null), { days: {} });
});

test('the numbers file outlives a restart: the card on the new relay still has the first week', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-improving-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now(), at = (d) => iso(now - d * DAY);
  const task = { id: 'a1', ticket: 'T-1', title: 'x', state: 'done', pr: 'https://github.com/o/r/pull/1', createdAt: at(4.1), history: [{ at: at(4.1), type: 'created' }, { at: at(4), type: 'merged', pr: 'https://github.com/o/r/pull/1' }] };
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ t: [task] }));
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const first = await R.call('GET', '/metrics');
  assert.strictEqual(first.body.improving.available, true);
  const since = first.body.improving.since;
  const file = path.join(dir, 'improving.json');
  await until(() => fs.existsSync(file), 'the numbers file');
  await R.kill();
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ t: [] }));
  const R2 = await relay({}, home);
  t.after(async () => { await R2.kill(); });
  const again = await R2.call('GET', '/metrics');
  assert.strictEqual(again.body.improving.since, since);
  assert.strictEqual(again.body.improving.measures.find((m) => m.key === 'roundsPerPr').first, 1);
});

test('a count has no number for a week of fewer than 7 days, and the days of each window are said', () => {
  const young = NOW - 3 * DAY, store = plan.blank();
  plan.record(store, 't', { ...INPUT, tasks: [merged(2, 60, 0), merged(1, 60, 0)], findings: [], jams: [], reds: [] }, young + 3 * DAY - 1);
  const v = plan.view(store, 't', young + 3 * DAY - 1), by = (k) => v.measures.find((m) => m.key === k);
  assert.strictEqual(by('merged').now, null, 'three days are not a week');
  assert.strictEqual(by('merged').nowDays < 7, true);
  assert.strictEqual(by('medianMinutes').now, 60, 'a median is still read from a part week');
  assert.strictEqual(by('merged').firstDays, by('merged').nowDays);
  assert.match(by('merged').note, /^The first week recorded has only 3 days kept\. A count needs 7 days in a week: this week has 3, the week before has 0\.$/);
  assert.strictEqual(by('medianMinutes').note, 'The first week recorded has only 3 days kept.');
});

test('a merge 60 days old is backfilled on the first record', () => {
  const store = plan.blank();
  plan.record(store, 't', { ...INPUT, tasks: [merged(60, 50, 0), merged(0.5, 70, 0)], findings: [], jams: [], reds: [] }, NOW);
  assert.strictEqual(plan.view(store, 't', NOW).since, iso(ago(60)).slice(0, 10));
});

function timed(daysAgo, building, waiting, inReview) {
  const end = ago(daysAgo), start = end - (building + waiting + inReview) * 60000, id = 't' + (++n), pr = 'https://github.com/o/r/pull/' + n;
  const history: any[] = [{ at: iso(start), type: 'created' }, { at: iso(start + building * 60000), type: 'moved', to: 'in_review', by: 'Dev' }, { at: iso(end), type: 'merged', pr }];
  return { id, ticket: 'S-' + n, state: 'done', pr, createdAt: iso(start), history };
}

test('targets: each has its goal, whether this week meets it, and a Moves line', () => {
  const store = plan.blank(), tasks = [timed(0.5, 50, 0, 20), timed(1, 40, 0, 30), timed(2, 60, 0, 90), timed(3, 30, 0, 10)];
  plan.record(store, 't', Object.assign({}, INPUT, { tasks: tasks, findings: [], skills: [] }), NOW);
  const by = (k) => plan.view(store, 't', NOW).measures.find((m) => m.key === k);
  assert.deepStrictEqual([by('roundsPerPr').target.goal, by('roundsPerPr').target.met, by('roundsPerPr').target.moves], [1.3, true, 'Moves: Review rounds per PR']);
  assert.deepStrictEqual([by('firstTryShare').target.goal, by('firstTryShare').target.met], [60, true]);
  assert.strictEqual(by('buildMinutes').target, null);
  assert.deepStrictEqual([by('buildMinutes').now, by('reviewMinutes').now], [45, 25]);
  assert.deepStrictEqual([by('reviewMinutes').target.goal, by('reviewMinutes').target.met], [45, true]);
  assert.strictEqual(plan.view(store, 't', NOW).measures.find((m) => m.key === 'reviewMinutes').target.met, true);
});

test('targets: a share of exactly 60% and a number not yet known do not meet the target', () => {
  const store = plan.blank();
  plan.record(store, 't', Object.assign({}, INPUT, { tasks: [merged(0.2, 60, 0), merged(0.3, 60, 0), merged(0.4, 60, 0), merged(0.5, 60, 1), merged(0.6, 60, 1)], findings: [], skills: [] }), NOW);
  const by = (k) => plan.view(store, 't', NOW).measures.find((m) => m.key === k);
  assert.strictEqual(by('firstTryShare').now, 60);
  assert.strictEqual(by('firstTryShare').target.met, false, 'over 60 means more than 60');
  assert.strictEqual(plan.view(plan.blank(), 't', NOW).measures[0].target, null);
});

test('self-review: PRs with no self-review, and fix-now findings on tickets whose Dev did run it, by label', () => {
  const store = plan.blank(), cr = (id, ticket, review) => ({ id, at: ago(1), role: 'dev', ticket, steps: { asked: [], ran: [], pr: true, review } });
  const input = Object.assign({}, INPUT, {
    skills: [cr('a', 'A', true), cr('b', 'B', false), cr('c', 'C', true), { id: 'd', at: ago(1), role: 'dev', ticket: 'D', steps: { asked: [], ran: [], pr: false, review: false } }],
    runs: [{ task: 'x', ticket: 'C', handed: { reason: 'no-self-review' } }],
    findings: [Object.assign(finding(1, 'test-weak', 'fix-now'), { ticket: 'A' }), Object.assign(finding(1, 'test-weak', 'fix-now'), { ticket: 'B' }), Object.assign(finding(1, 'test-weak', 'fix-now'), { ticket: 'C' })]
  });
  plan.record(store, 't', input, NOW);
  const v = plan.view(store, 't', NOW), row = Object.values<any>(store.days.t).find((r) => r.selfPrs);
  assert.deepStrictEqual([row.selfPrs, row.selfMissed], [3, 2], 'a handed-over ticket counts as a miss, a session with no PR is not counted');
  assert.strictEqual(v.labels.find((l) => l.label === 'test-weak').missedBySelfReview, 1, 'only the finding on ticket A, whose self-review ran');
});

test('a ticket merged with no PR leaves the build and review minutes alone, and a ticket with a PR is counted', () => {
  const withPr = merged(0.2, 60, 0), noPr = Object.assign(merged(0.3, 30, 0), { pr: null });
  noPr.history = noPr.history.map((h) => (h.type === 'merged' ? { ...h, pr: null } : h));
  const day = (tasks) => Object.values(plan.rowsOf(Object.assign({}, INPUT, { tasks }), '2026-12-03', '2026-12-03'))[0] as any;
  const both = day([withPr, noPr]), only = day([withPr]);
  assert.strictEqual(both.merged, 2);
  assert.strictEqual(both.build.length, only.build.length, 'no build minutes for the ticket with no PR');
  assert.strictEqual(both.review.length, only.review.length);
  assert.strictEqual(only.build.length, 1, 'the ticket with a PR is counted');
});

function weeks(last, now) {
  const store = plan.blank(), rows: Record<string, any> = {};
  const fill = (agoFrom, w) => { for (let i = 0; i < 7; i++) rows[iso(ago(agoFrom + i)).slice(0, 10)] = { ...Object.fromEntries(Object.entries(w).map(([k, v]) => [k, i === 0 ? v : 0])), minutes: [], build: [], review: [], labels: {} }; };
  fill(7, last); fill(0, now);
  store.days.t = rows;
  return plan.view(store, 't', NOW).measures.reduce((o, m) => Object.assign(o, { [m.key]: m }), {} as Record<string, any>);
}

test('the self-review number is a share: more PRs with the same share is no change, a lower share is better', () => {
  const same = weeks({ selfPrs: 50, selfMissed: 40, merged: 10 }, { selfPrs: 100, selfMissed: 80, merged: 10 }).selfReviewMisses;
  assert.deepStrictEqual([same.last, same.now, same.verdict, same.arrow], [80, 80, 'same', '→']);
  assert.strictEqual(same.line, 'PRs with no self-review: 80% of Dev sessions that opened a PR a week ago, 80% of Dev sessions that opened a PR now, no change.');
  assert.strictEqual(same.raw, 'a week ago 40 of 50 Dev sessions that opened a PR, now 80 of 100 Dev sessions that opened a PR', 'the count is shown beside and not judged');
  const better = weeks({ selfPrs: 50, selfMissed: 40, merged: 10 }, { selfPrs: 100, selfMissed: 60, merged: 10 }).selfReviewMisses;
  assert.deepStrictEqual([better.now, better.verdict, better.arrow, better.countNow], [60, 'better', '↓', 60], 'the count went up and the share went down');
});

test('jams by hand and red runs on main are rates for each 10 merges, and a week with too few says not enough to compare', () => {
  const m = weeks({ merged: 10, jams: 2, reds: 1, selfPrs: 5 }, { merged: 20, jams: 4, reds: 4, selfPrs: 5 });
  assert.deepStrictEqual([m.jamsByHand.last, m.jamsByHand.now, m.jamsByHand.verdict], [2, 2, 'same']);
  assert.deepStrictEqual([m.mainRed.last, m.mainRed.now, m.mainRed.verdict], [1, 2, 'worse']);
  const few = weeks({ selfPrs: 2, selfMissed: 1, merged: 2, jams: 1 }, { selfPrs: 100, selfMissed: 80, merged: 20 });
  assert.deepStrictEqual([few.selfReviewMisses.verdict, few.selfReviewMisses.arrow, few.jamsByHand.arrow], ['unknown', '', '']);
  assert.strictEqual(few.selfReviewMisses.line, 'PRs with no self-review: not enough to compare, fewer than 5 Dev sessions that opened a PR a week ago.');
  assert.strictEqual(few.selfReviewMisses.sinceFirst, 'unknown');
});
