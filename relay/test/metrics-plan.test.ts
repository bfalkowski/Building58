// The Metrics page's numbers (relay/metrics-plan.ts), from made-up run records, COO data, tasks and samples.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../metrics-plan.ts';
import * as runs from '../autopilot-runs.ts';

const NOW = Date.parse('2026-11-24T12:00:00.000Z');
const HOUR = 3600000, DAY = 24 * HOUR;
const ago = (hours) => NOW - hours * HOUR;
const iso = (at) => new Date(at).toISOString();
const PR = (n) => 'https://github.com/o/r/pull/' + n;
const moved = (at, to, by?, note?) => ({ at: iso(at), type: 'moved', to, by: by || 'Autopilot', note });

function run(id, ticket, startedAgo, extra?) {
  const r = runs.start({ task: id, ticket, kind: 'bug', at: ago(startedAgo) });
  return Object.assign(r, extra || {});
}
function task(id, ticket, startedAgo, history, extra?) {
  return Object.assign({ id, ticket, title: 'SECRET TITLE of ' + id, brief: 'SECRET BRIEF', state: 'done', pr: PR(Number(id.slice(-1))), createdAt: iso(ago(startedAgo)), history }, extra || {});
}

const A = {
  run: run('a1', 'T-1', 6, { prAt: iso(ago(5)), mergedAt: iso(ago(1)), mergedBy: 'Autopilot', verdicts: [{ kind: 'merge', commit: 'abc', at: iso(ago(2)) }] }),
  task: task('a1', 'T-1', 6, [
    { at: iso(ago(6)), type: 'created' }, { at: iso(ago(5)), type: 'pr', pr: PR(1) }, moved(ago(5), 'in_review'),
    moved(ago(3), 'changes_requested'), moved(ago(2.5), 'in_review'), { at: iso(ago(1)), type: 'merged', pr: PR(1) }, moved(ago(1), 'done')
  ])
};
const B = {
  run: run('b2', 'T-2', 30, { prAt: iso(ago(29)), handed: { reason: 'protected-file', at: iso(ago(28)) }, mergedAt: iso(ago(20)), mergedBy: 'person' }),
  task: task('b2', 'T-2', 30, [
    { at: iso(ago(30)), type: 'created' }, { at: iso(ago(29)), type: 'pr', pr: PR(2) }, moved(ago(29), 'in_review'),
    moved(ago(28), 'waiting_on_you'), { at: iso(ago(20)), type: 'merged', pr: PR(2) }, moved(ago(20), 'done', 'you')
  ])
};
const C = { run: run('c3', 'T-3', 3, { blocked: { reason: 'reviewer-not-started', at: iso(ago(2)) } }), task: task('c3', 'T-3', 3, [{ at: iso(ago(3)), type: 'created' }], { state: 'building', pr: null }) };
const D = { run: run('d4', 'T-4', 200, { mergedAt: iso(ago(190)), mergedBy: 'Autopilot' }), task: null };
const REVIEWS = [{ pr: PR(1), round: 1, at: ago(4.5) }, { pr: PR(1), round: 2, at: ago(2.2) }];
const SAMPLE = (minutesAgo, w, i, wt, s, f, red?) => [NOW - minutesAgo * 60000, w, i, wt, s, f, red || 0];
const INPUT = {
  now: NOW, range: '7d',
  runs: [A.run, B.run, C.run, D.run], tasks: [A.task, B.task, C.task],
  hands: [{ who: 'Dev', at: iso(ago(10)), endedAt: iso(ago(9.5)), how: 'answered' }],
  events: [{ kind: 'stall', who: 'Dev', at: iso(ago(8)), endedAt: iso(ago(6)), ended: 'went on' }, { kind: 'quiet', who: 'Dev', at: iso(ago(7)), endedAt: iso(ago(6.9)) }],
  reviews: REVIEWS,
  desks: [SAMPLE(180, 4, 2, 1, 0, 2), SAMPLE(175, 5, 2, 1, 1, 0, 1), SAMPLE(170, 5, 2, 1, 1, 0, 1), SAMPLE(165, 3, 3, 0, 0, 3)],
  room: [[ago(3), 50, 1048576 * 100, 1048576 * 1000, 20], [ago(2.9), 70, 1048576 * 300, 1048576 * 1000, 60], [ago(2.8), 70, 1048576 * 300, 1048576 * 1000]],
  pm: []
};

test('merged per day: Autopilot and the person apart, and a merge older than the range stays out', () => {
  const d = plan.build(INPUT);
  assert.strictEqual(d.merged.days.length, 8, 'the 7 days back from now touch 8 calendar days');
  const today = d.merged.days[7], yesterday = d.merged.days[6];
  assert.deepStrictEqual([today.autopilot, today.person], [1, 0]);
  assert.deepStrictEqual([yesterday.autopilot, yesterday.person], [0, 1]);
  assert.strictEqual(d.numbers.merged, 2, 'the run that merged 190 hours ago is outside 7 days');
  const wide = plan.build({ ...INPUT, range: '30d' });
  assert.strictEqual(wide.numbers.merged, 3);
  assert.strictEqual(wide.merged.days.length, 31);
  const day = plan.build({ ...INPUT, range: '1d' });
  assert.strictEqual(day.numbers.merged, 2, 'the person\'s merge 20 hours ago is inside 1 day');
  assert.strictEqual(day.merged.days.length, 2);
});

test('time per ticket splits building, waiting for a review, in review, fixing and waiting on you', () => {
  const d = plan.build(INPUT);
  const one = d.perTicket.tickets.find((t) => t.ticket === 'T-1'), two = d.perTicket.tickets.find((t) => t.ticket === 'T-2');
  assert.strictEqual(one.minutes, 300);
  assert.deepStrictEqual(one.parts, { building: 60, waiting_review: 48, in_review: 162, fixing: 30, waiting_you: 0 });
  assert.strictEqual(one.parts.fixing, 30, 'changes requested 3 hours ago until 2.5');
  assert.strictEqual(Object.values(one.parts).reduce((a, b) => a + b, 0), 300);
  assert.strictEqual(two.parts.waiting_you, 480);
  assert.strictEqual(d.perTicket.medianMinutes, 450);
  assert.strictEqual(d.where.minutes.waiting_you, 480);
  assert.strictEqual(d.where.minutes.building, 60 + 60);
});

test('a run with no task keeps its building and review time from the record', () => {
  const d = plan.build({ ...INPUT, range: '30d' });
  const four = d.perTicket.tickets.find((t) => t.ticket === 'T-4');
  assert.strictEqual(four.minutes, 600);
  assert.strictEqual(four.parts.building, 600);
});

test('outcomes count each result, with the top reasons', () => {
  const d = plan.build({ ...INPUT, range: '30d' });
  assert.deepStrictEqual(d.outcomes.counts, { success: 2, flawed: 0, blocked: 1, manual: 1, open: 0 });
  assert.deepStrictEqual(d.outcomes.reasons.blocked, [{ reason: 'reviewer-not-started', label: runs.REASONS['reviewer-not-started'], count: 1 }]);
  assert.deepStrictEqual(d.outcomes.reasons.manual.map((r) => r.reason), ['protected-file']);
});

test('stalls by kind, with the hours each cost', () => {
  const d = plan.build(INPUT), by = Object.fromEntries(d.stalls.kinds.map((k) => [k.kind, k]));
  assert.deepStrictEqual([by.silent.detected.count, by.silent.detected.hours], [1, 2], 'a quiet spell is not a stall');
  assert.deepStrictEqual([by['no-first-review'].detected.count, by['no-first-review'].detected.hours], [2, 2.5], 'a reviewer that did not start for 2 hours, and a first review that waited 30 minutes');
  assert.strictEqual(by['desks-full'].detected.count, 1);
  assert.strictEqual(by['desks-full'].detected.hours, round(10 / 60), 'two samples in a row with no free desk are one spell of 10 minutes');
  assert.strictEqual(by['main-red'].detected.count, 1);
  assert.strictEqual(by['main-red'].detected.hours, round(10 / 60));
  assert.strictEqual(d.numbers.stalledHours, round(d.stalls.kinds.reduce((a, k) => a + k.detected.hours, 0)));
  const cost = d.stalls.kinds.map((k) => k.detected.hours + k.hand.hours);
  assert.deepStrictEqual(cost, [...cost].sort((a, b) => b - a), 'the biggest cost first');
});
const round = (n) => Math.round(n * 10) / 10;

test('a jam by autopilot is not counted as fixed by hand', () => {
  const jams = [{ at: iso(ago(1)), kind: 'handed-over', since: iso(ago(3)), fix: 'x', by: 'autopilot' }, { at: iso(ago(1)), kind: 'handed-over', since: null, fix: 'x', by: 'you' }];
  const built = plan.build({ ...INPUT, jams, range: '7d' });
  assert.strictEqual(built.numbers.jamsFixedByHand, 1);
  assert.deepStrictEqual(built.stalls.kinds.find((k) => k.kind === 'handed-over').hand, { count: 1, hours: 0 });
});

test('a jam signed the relay is not counted as fixed by hand', () => {
  const jams = ['push-refused', 'flake-blocks', 'push-hold-red-ci'].map((kind) => ({ at: iso(ago(1)), kind, since: iso(ago(3)), fix: 'x', by: 'the relay' })).concat([{ at: iso(ago(1)), kind: 'push-refused', since: null, fix: 'x', by: 'you' }]);
  const built = plan.build({ ...INPUT, jams, range: '7d' });
  assert.strictEqual(built.numbers.jamsFixedByHand, 1);
  assert.deepStrictEqual(built.stalls.kinds.find((k) => k.kind === 'push-refused').hand, { count: 1, hours: 0 });
  assert.strictEqual(built.stalls.kinds.find((k) => k.kind === 'flake-blocks'), undefined);
});

test('Stalls by kind counts the jams fixed by hand next to the detected ones, per kind, with hours from since to when it was logged', () => {
  const jams = [
    { at: iso(ago(1)), kind: 'no-first-review', since: iso(ago(3)), fix: 'x', by: 'you' },
    { at: iso(ago(2)), kind: 'no-first-review', since: null, fix: 'x', by: 'you' },
    { at: iso(ago(4)), kind: 'tunnel-down', since: iso(ago(5)), fix: 'x', by: 'you' },
    { at: iso(ago(200)), kind: 'tunnel-down', since: iso(ago(201)), fix: 'x', by: 'you' },
    { at: iso(ago(1)), kind: 'not-a-kind', since: null, fix: 'x', by: 'you' }
  ];
  const by = (range) => Object.fromEntries(plan.build({ ...INPUT, jams, range }).stalls.kinds.map((k) => [k.kind, k]));
  const week = by('7d');
  assert.deepStrictEqual(week['no-first-review'].hand, { count: 2, hours: 2 });
  assert.deepStrictEqual(week['no-first-review'].detected, { count: 2, hours: 2.5 });
  assert.deepStrictEqual(week['tunnel-down'].hand, { count: 1, hours: 1 }, 'the jam from 200 hours ago is outside 7 days');
  assert.strictEqual(week['not-a-kind'], undefined);
  assert.strictEqual(plan.build({ ...INPUT, jams }).numbers.jamsFixedByHand, 3, 'the number counts the kinds the log knows, the old one excluded');
  assert.deepStrictEqual(by('30d')['tunnel-down'].hand, { count: 2, hours: 2 });
  assert.deepStrictEqual(by('1d')['no-first-review'].hand, { count: 2, hours: 2 });
});

test('waits on you: how many each day, how long, and why', () => {
  const d = plan.build(INPUT);
  const reasons = Object.fromEntries(d.waits.items.map((w) => [w.reason, w.minutes]));
  assert.deepStrictEqual(reasons, { question: 30, protected: 480 });
  assert.strictEqual(d.numbers.waitingOnYouHours, 8.5);
  assert.strictEqual(d.waits.days.reduce((a, x) => a + x.count, 0), 2);
  assert.strictEqual(d.waits.days.filter((x) => x.protected === 1).length, 1);
});

test('review rounds per PR: 1, 2, and 3 or more', () => {
  const d = plan.build(INPUT);
  assert.deepStrictEqual(d.rounds.prs, [{ rounds: '1', count: 1 }, { rounds: '2', count: 1 }, { rounds: '3 or more', count: 0 }]);
});

test('the share of tickets that merged with no help from the person', () => {
  assert.strictEqual(plan.build(INPUT).numbers.noHelpShare, 50);
  assert.strictEqual(plan.build({ ...INPUT, runs: [], tasks: [] }).numbers.noHelpShare, null);
});

test('clean first try and merged with no person differ: a review round or an Autopilot nudge is not a person', () => {
  const merged = (id, ticket, extra?) => run(id, ticket, 5, Object.assign({ mergedAt: iso(ago(1)), mergedBy: 'Autopilot' }, extra));
  const fix = [{ kind: 'fix', commit: 'abc', at: iso(ago(2)) }];
  const success = merged('s1', 'S-1'), flawed = merged('f2', 'F-2', { verdicts: fix });
  const blocked = merged('b3', 'B-3', { blocked: { reason: 'stalled', at: iso(ago(3)) } });
  const handed = merged('h4', 'H-4', { handed: { reason: 'protected-file', at: iso(ago(3)) } });
  const person = merged('p5', 'P-5', { mergedBy: 'person' });
  const byHand = merged('y6', 'Y-6'), byRoom = merged('r7', 'R-7');
  const all = [success, flawed, blocked, handed, person, byHand, byRoom];
  assert.deepStrictEqual(all.slice(0, 5).map((r) => runs.outcomeOf(r)), ['success', 'flawed', 'blocked', 'manual', 'manual']);
  const jams = [
    { at: iso(ago(2)), kind: 'no-first-review', ticket: 'Y-6', since: null, fix: 'x', by: 'you' },
    { at: iso(ago(2)), kind: 'no-first-review', ticket: 'R-7', since: null, fix: 'x', by: 'autopilot' }
  ];
  const n = plan.build({ ...INPUT, runs: all, tasks: [], jams }).numbers;
  assert.strictEqual(n.noHelpShare, round(300 / 7), 'success, and the two merges with no review fix: the jam log does not touch it');
  assert.strictEqual(n.noPersonShare, round(400 / 7), 'success, flawed, blocked and the jam the room fixed; not the hand-over, the person merge or the jam by hand');
  assert.strictEqual(plan.build({ ...INPUT, runs: [], tasks: [] }).numbers.noPersonShare, null);
});

test('desks and room load come in buckets of 5 minutes for a day, an hour for 7 days and 6 hours for 30', () => {
  const day = plan.build({ ...INPUT, range: '1d' }), week = plan.build(INPUT), month = plan.build({ ...INPUT, range: '30d' });
  assert.strictEqual(day.desks.points.length, 4);
  assert.deepStrictEqual(day.desks.points[0], { at: iso(ago(3)), working: 4, idle: 2, waiting: 1, stuck: 0, free: 2 });
  assert.strictEqual(week.desks.points.length, 1, 'the four samples are in one hour');
  assert.strictEqual(week.desks.points[0].working, 4.3);
  assert.ok(month.desks.points.length >= 1);
  assert.deepStrictEqual([day.bucketMinutes, week.bucketMinutes, month.bucketMinutes], [5, 60, 360]);
  assert.deepStrictEqual(week.load.points.map((p) => [p.cpu, p.memoryMb, p.limitMb]), [[63.3, 233.3, 1000]]);
  assert.deepStrictEqual(week.load.delay.points.map((p) => p.delayMs), [60], 'the highest sample of the hour, 20 and 60, not their mean 40; a sample with no delay is left out, not counted as zero');
  assert.deepStrictEqual(plan.build({ ...INPUT, room: [...INPUT.room, [ago(2.7), 1, 1, 2, null]] }).load.delay.points.map((p) => p.delayMs), [60], 'a null delay is left out');
});

test('PM verdicts show once they exist', () => {
  assert.strictEqual(plan.build(INPUT).pm.available, false);
  const d = plan.build({ ...INPUT, pm: [{ at: ago(1), checked: 3, held: 1, closed: 1, merged: 0, moved: 1 }] });
  assert.strictEqual(d.pm.available, true);
  assert.deepStrictEqual(d.pm.days[7], { day: iso(NOW).slice(0, 10), checked: 3, held: 1, closed: 1, merged: 0, moved: 1 });
});

test('an empty room answers zeros and no data, not an error', () => {
  const d = plan.build({ now: NOW, range: '7d' });
  assert.strictEqual(d.numbers.merged, 0);
  assert.strictEqual(d.numbers.medianMinutes, null);
  assert.deepStrictEqual(d.desks.points, []);
  assert.deepStrictEqual(d.stalls.kinds, []);
});

test('samples are taken every 5 minutes, and nothing older than 90 days is kept', () => {
  const store = plan.blank(), at = Date.parse('2026-01-01T00:00:00.000Z');
  const row = [1, 0, 0, 0, 8, 0], room = { cpu: 10, memory: 1, limit: 2, delayMs: 7 };
  assert.strictEqual(plan.take(store, at, { c: row }, room), true);
  assert.strictEqual(plan.take(store, at + 4 * 60000, { c: row }, room), false, 'four minutes later is too soon');
  assert.strictEqual(plan.take(store, at + 5 * 60000, { c: row }, room), true);
  assert.strictEqual(store.desks.c.length, 2);
  assert.strictEqual(store.room.length, 2);
  assert.strictEqual(store.room[0][4], 7);
  plan.noteReview(store, PR(1), 1, at);
  plan.noteReview(store, PR(1), 1, at + 1000);
  assert.strictEqual(store.reviews.length, 1, 'a review is noted once');
  const later = at + 91 * DAY;
  assert.strictEqual(plan.take(store, later, { c: row }, room), true);
  assert.deepStrictEqual(store.desks.c.map((r) => r[0]), [later], 'the samples from 91 days ago are gone');
  assert.deepStrictEqual(store.room.map((r) => r[0]), [later]);
  assert.deepStrictEqual(store.reviews, []);
  const edge = plan.blank();
  plan.take(edge, at, { c: row }, null);
  plan.take(edge, at + 90 * DAY, { c: row }, null);
  assert.strictEqual(edge.desks.c.length, 2, 'a sample exactly 90 days old stays');
  assert.strictEqual(edge.room.length, 0, 'no room sample when the files cannot be read');
});

test('no title, body, prompt or key is in the answer or the CSV', () => {
  const secret = { ...INPUT, tasks: INPUT.tasks.map((t) => ({ ...t, title: 'SECRET TITLE', brief: 'SECRET BRIEF', body: 'SECRET BODY', prompt: 'SECRET PROMPT', key: 'sk-ant-SECRET' })), hands: [{ who: 'SECRET NAME', at: iso(ago(10)), endedAt: iso(ago(9)), task: 'a1' }], events: [...INPUT.events, { kind: 'stall', who: 'SECRET NAME', detail: 'SECRET DETAIL', at: iso(ago(5)), endedAt: iso(ago(4)) }] };
  for (const range of Object.keys(plan.RANGES)) {
    const d = plan.build({ ...secret, range }), text = JSON.stringify(d) + plan.csv(d);
    assert.ok(!/SECRET|sk-ant/.test(text), range + ' leaks: ' + (text.match(/.{20}(SECRET|sk-ant).{20}/) || [])[0]);
  }
});

test('the CSV has one row for each number, with a header, and quotes what needs it', () => {
  const d = plan.build(INPUT), lines = plan.csv(d).trim().split('\n');
  assert.strictEqual(lines[0], 'chart,when,label,series,value');
  assert.ok(lines.includes('numbers,,,merged,2'));
  assert.ok(lines.some((l) => l.startsWith('time_per_ticket,') && l.includes(',T-1,')));
  assert.ok(lines.includes('review_rounds,,2,prs,1'));
  assert.ok(lines.includes('stalls,,silent,detected_hours,2'));
});

test('a range that is not 1d, 7d or 30d is not one', () => {
  assert.strictEqual(plan.rangeOf('7d'), '7d');
  assert.strictEqual(plan.rangeOf('2d'), null);
  assert.strictEqual(plan.rangeOf('__proto__'), null);
});

test('Metrics counts Skill calls by role from session logs, in the answer and the CSV', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const seatSteps = require('../seat-steps.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-log-'));
  const log = (name, calls, other) => {
    const lines = [];
    for (let i = 0; i < calls; i++) lines.push({ type: 'assistant', uuid: 'a' + i, message: { id: 'm' + i, role: 'assistant', content: [{ type: 'tool_use', id: 't' + i, name: 'Skill', input: { skill: 'pstack:recall' } }] } });
    for (let i = 0; i < other; i++) lines.push({ type: 'assistant', uuid: 'b' + i, message: { id: 'n' + i, role: 'assistant', content: [{ type: 'tool_use', id: 'u' + i, name: 'Bash', input: { command: 'ls' } }] } });
    const file = path.join(dir, name + '.jsonl');
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    return seatSteps.read(file, { steps: false }).skills;
  };
  const store = plan.blank();
  assert.strictEqual(plan.noteSkills(store, 'dev-1', 'dev', ago(2), log('dev-1', 1, 5)), true);
  assert.strictEqual(plan.noteSkills(store, 'rev-1', 'reviewer', ago(2), log('rev-1', 0, 3)), true);
  assert.strictEqual(plan.noteSkills(store, 'rev-2', 'reviewer', ago(2), log('rev-2', 0, 0)), true);
  assert.strictEqual(plan.noteSkills(store, 'lead-1', 'lead', ago(2), log('lead-1', 2, 1)), true);
  assert.strictEqual(plan.noteSkills(store, 'rev-1', 'reviewer', ago(2), 0), false, 'the same count is no change');
  assert.strictEqual(plan.noteSkills(store, 'dev-1', 'dev', ago(2), log('dev-1', 1, 5) + 1), true, 'a later call raises the count');
  assert.strictEqual(plan.noteSkills(store, 'x', 'janitor', ago(2), 4), false, 'an unknown role is not counted');
  fs.rmSync(dir, { recursive: true, force: true });

  const old = plan.blank();
  plan.noteSkills(old, 'dev-old', 'dev', ago(24 * 20), 9);
  const d = plan.build({ ...INPUT, skills: [...store.skills, ...old.skills] });
  assert.deepStrictEqual(d.skills.roles.dev, { sessions: 1, calls: 2 });
  assert.deepStrictEqual(d.skills.roles.reviewer, { sessions: 2, calls: 0 }, 'sessions that made no call still count');
  assert.deepStrictEqual(d.skills.roles.lead, { sessions: 1, calls: 2 });
  assert.deepStrictEqual(d.skills.roles.pm, { sessions: 0, calls: 0 });
  assert.strictEqual(d.skills.calls, 4, 'a session outside the 7 days is not in it');
  assert.strictEqual(plan.build({ ...INPUT, range: '30d', skills: [...store.skills, ...old.skills] }).skills.calls, 13);
  const csv = plan.csv(d).split('\n');
  assert.ok(csv.includes('skill_calls,,dev,calls,2') && csv.includes('skill_calls,,reviewer,sessions,2'), 'the CSV has a row for each role');
  assert.deepStrictEqual(plan.build({ now: NOW, range: '7d' }).skills.roles.dev, { sessions: 0, calls: 0 });
  assert.strictEqual(plan.shape({ skills: 'x' }).skills.length, 0);
});

test('a cleaned-up task still counts its wait on you and its fixing time, from its run record', () => {
  const t = task('e5', 'T-5', 10, [
    { at: iso(ago(10)), type: 'created' }, { at: iso(ago(9)), type: 'pr', pr: PR(5) }, moved(ago(9), 'in_review'),
    moved(ago(8), 'changes_requested'), moved(ago(7), 'in_review'), moved(ago(6), 'waiting_on_you', 'Autopilot'),
    { at: iso(ago(4)), type: 'merged', pr: PR(5) }, moved(ago(4), 'done', 'you')
  ]);
  const r = run('e5', 'T-5', 10, { pr: PR(5), prAt: iso(ago(9)), mergedAt: iso(ago(4)), mergedBy: 'person' });
  assert.strictEqual(runs.keepMoves(r, t), true);
  assert.deepStrictEqual(Object.keys(r.moves[0]).sort(), ['at', 'by', 'note', 'state']);
  const d = plan.build({ ...INPUT, runs: [r], tasks: [] });
  const one = d.perTicket.tickets.find((x) => x.ticket === 'T-5');
  assert.strictEqual(one.parts.fixing, 60);
  assert.strictEqual(one.parts.waiting_you, 120);
  assert.ok(d.where.minutes.fixing >= 60 && d.where.minutes.waiting_you >= 120);
});

test('a run record keeps at most 100 moves, and drops them after 30 days', () => {
  const r = run('f6', 'T-6', 1);
  const history = Array.from({ length: 150 }, (_, i) => moved(ago(1) + i, i % 2 ? 'in_review' : 'building'));
  runs.keepMoves(r, { history });
  assert.strictEqual(r.moves.length, 100);
  const old = Object.assign(runs.start({ task: 'g7', ticket: 'T-7', kind: 'bug', at: NOW - 40 * DAY }), { moves: r.moves });
  assert.strictEqual(runs.prune({ old }, NOW), true);
  assert.strictEqual(old.moves, null);
});

function stalled(id, ticket, history, extra?) {
  const at = iso(ago(10));
  return { run: run(id, ticket, 12, { blocked: { reason: 'stalled', at } }), task: task(id, ticket, 12, [{ at: iso(ago(12)), type: 'created' }, ...history], extra) };
}
const nothingMoved = (pair) => plan.build({ ...INPUT, runs: [pair.run], tasks: [pair.task], events: [] }).stalls.kinds.find((k) => k.kind === 'nothing-moved');

test('a stalled nudge that works counts only until the work moved again', () => {
  const k = nothingMoved(stalled('s1', 'T-5', [moved(ago(9.5), 'in_review'), { at: iso(ago(2)), type: 'merged', pr: PR(5) }]));
  assert.deepStrictEqual([k.label, k.detected.count, k.detected.hours], ['Nothing moved it', 1, 0.5]);
});

test('a stalled task done with no PR counts until done, not until now', () => {
  const k = nothingMoved(stalled('s2', 'T-6', [moved(ago(8), 'done', 'you')], { state: 'done', pr: null }));
  assert.strictEqual(k.detected.hours, 2);
});

test('a stall still open counts to now', () => {
  const k = nothingMoved(stalled('s3', 'T-7', []));
  assert.strictEqual(k.detected.hours, 10);
});

test('a done move from before the block does not end it, and a review note is not a move', () => {
  const k = nothingMoved(stalled('s4', 'T-8', [moved(ago(11), 'done', 'you'), { at: iso(ago(9)), type: 'review', pr: PR(8) }]));
  assert.strictEqual(k.detected.hours, 10);
});

test('a block that is not stalled ends at the next move too', () => {
  const pair = stalled('s5', 'T-9', [moved(ago(7), 'in_review')]);
  pair.run.blocked.reason = 'dev-gone';
  const k = plan.build({ ...INPUT, runs: [pair.run], tasks: [pair.task], events: [] }).stalls.kinds.find((x) => x.kind === 'dev-stopped');
  assert.strictEqual(k.detected.hours, 3);
});

test('processes the relay stopped in done tasks are counted per day', () => {
  const store = plan.blank();
  assert.strictEqual(plan.noteLeftovers(store, 0, NOW), false);
  assert.strictEqual(plan.noteLeftovers(store, 59, ago(30)), true);
  assert.strictEqual(plan.noteLeftovers(store, 37, ago(1)), true);
  const built = plan.leftoversOf(store.leftovers, NOW - 7 * DAY, NOW);
  assert.strictEqual(built.total, 96);
  assert.strictEqual(built.stops, 2);
  assert.strictEqual(built.days.reduce((a, d) => a + d.count, 0), 96);
  assert.strictEqual(plan.leftoversOf(store.leftovers, ago(2), NOW).total, 37);
  assert.deepStrictEqual(plan.shape({ leftovers: store.leftovers }).leftovers, store.leftovers);
});

test('a task with two PRs ships when its current PR merges, not when its first one did', () => {
  const history = (more) => [
    { at: iso(ago(10)), type: 'created' }, { at: iso(ago(9)), type: 'pr', pr: PR(1) }, { at: iso(ago(8)), type: 'merged', pr: PR(1) },
    { at: iso(ago(5)), type: 'pr', pr: PR(2) }, ...more
  ];
  const open = task('h8', 'T-8', 10, history([]), { state: 'in_review', pr: PR(2) });
  assert.deepStrictEqual(plan.shipped({ now: NOW, tasks: [open], runs: [] }, ago(20)), [], 'the first PR\'s merge is not the second\'s');
  const both = task('h8', 'T-8', 10, history([{ at: iso(ago(2)), type: 'merged', pr: PR(2) }]), { state: 'done', pr: PR(2) });
  const got = plan.shipped({ now: NOW, tasks: [both], runs: [] }, ago(20));
  assert.deepStrictEqual(got.map((x) => x.at), [NOW - 2 * 60 * 60000]);
});

test('Metrics counts sessions started with a typed-in skill apart from skills a session ran itself', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const seatSteps = require('../seat-steps.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typed-log-'));
  const user = (text) => ({ type: 'user', uuid: 'u' + text.length, message: { role: 'user', content: text } });
  const call = (id, skill) => ({ type: 'assistant', uuid: 'a' + id, message: { id: 'm' + id, role: 'assistant', content: [{ type: 'tool_use', id: 't' + id, name: 'Skill', input: { skill } }] } });
  const note = (store, id, role, lines) => {
    const file = path.join(dir, id + '.jsonl');
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const got = seatSteps.read(file, { steps: false });
    return plan.noteSkills(store, id, role, ago(2), got.skills, null, undefined, got.names, got.typed);
  };
  const store = plan.blank();
  const typed = '<command-message>implement</command-message>\n<command-name>/mattpocock-skills:implement</command-name>\n<command-args>do it</command-args>';
  assert.strictEqual(note(store, 'dev-typed', 'dev', [user(typed)]), true);
  assert.strictEqual(note(store, 'dev-both', 'dev', [user(typed), call(1, 'mattpocock-skills:code-review'), call(2, 'mattpocock-skills:implement')]), true);
  assert.strictEqual(note(store, 'dev-plain', 'dev', [user('Do the ticket'), call(3, 'mattpocock-skills:code-review')]), true);
  assert.strictEqual(note(store, 'rev-slash', 'reviewer', [user('/mattpocock-skills:code-review the PR')]), true);
  assert.strictEqual(note(store, 'rev-none', 'reviewer', [user('Review the PR')]), true);
  fs.rmSync(dir, { recursive: true, force: true });

  const { starts } = plan.build({ ...INPUT, skills: store.skills }).skills;
  assert.deepStrictEqual([starts.dev.sessions, starts.dev.started, starts.dev.ran], [3, 2, 2], 'a typed-in skill is not a skill the session ran itself');
  const row = (role, name) => starts[role].skills.find((x) => x.skill === name);
  assert.deepStrictEqual(row('dev', 'mattpocock-skills:implement'), { skill: 'mattpocock-skills:implement', step: 'For the whole build', started: 2, ran: 0 }, 'a call to the typed-in skill does not count twice');
  assert.deepStrictEqual(row('dev', 'mattpocock-skills:code-review'), { skill: 'mattpocock-skills:code-review', step: 'Before you open the PR', started: 0, ran: 2 });
  assert.deepStrictEqual(row('dev', 'mattpocock-skills:diagnosing-bugs'), { skill: 'mattpocock-skills:diagnosing-bugs', step: 'When a test fails and the cause is not clear', started: 0, ran: 0 }, 'a step never run shows zero');
  assert.deepStrictEqual([starts.reviewer.sessions, starts.reviewer.started, starts.reviewer.ran], [2, 1, 0]);
  assert.strictEqual(row('reviewer', 'mattpocock-skills:code-review').started, 1);
  assert.strictEqual(plan.noteSkills(store, 'rev-slash', 'reviewer', ago(2), 0, null, undefined, {}, 'mattpocock-skills:code-review'), false, 'the same record is no change');
  assert.deepStrictEqual(plan.build({ now: NOW, range: '7d' }).skills.starts.dev, { sessions: 0, started: 0, ran: 0, skills: starts.dev.skills.map((x) => ({ ...x, started: 0, ran: 0 })) });
});

test('New tickets per merged PR counts what sessions filed in the range, and a range with no merge has no ratio (ticket 1646)', () => {
  const store = plan.blank();
  assert.strictEqual(plan.noteFiled(store, 'dev', ago(2)), true);
  assert.strictEqual(plan.noteFiled(store, 'pm', ago(3)), true);
  assert.strictEqual(plan.noteFiled(store, 'dev', ago(24 * 20)), true, 'older than the range, kept but not counted');
  assert.strictEqual(plan.noteFiled(store, 'Bad Role', ago(1)), false, 'a role is a short lowercase word');
  assert.strictEqual(plan.noteFiled(store, 'lead', ago(1)), false, 'a Lead is not one of the four roles, so the role table sums to the total');
  assert.strictEqual(plan.noteFiled(store, 'dev', NaN), false);
  const built = plan.build({ ...INPUT, filed: store.filed, range: '7d' });
  assert.strictEqual(built.newTickets.total, 2);
  assert.deepStrictEqual(built.newTickets.byRole, [{ role: 'dev', count: 1 }, { role: 'reviewer', count: 0 }, { role: 'pm', count: 1 }, { role: 'manager', count: 0 }]);
  assert.strictEqual(built.newTickets.merged, built.merged.days.reduce((a, d) => a + d.autopilot + d.person, 0));
  assert.ok(built.newTickets.merged > 0);
  assert.strictEqual(built.newTickets.perMergedPr, Math.round((2 / built.newTickets.merged) * 10) / 10);
  assert.strictEqual(built.newTickets.days.reduce((a, d) => a + d.filed, 0), 2);
  const none = plan.build({ now: NOW, range: '7d', filed: store.filed });
  assert.strictEqual(none.newTickets.total, 2);
  assert.strictEqual(none.newTickets.perMergedPr, null, 'no merged PR, no ratio');
  assert.ok(plan.csv(built).includes('new_tickets'));
});

test('checks before a start count those the relay answered by code against those sent to the PM, by day and in all', () => {
  const none = plan.build(INPUT).pm;
  assert.deepStrictEqual([none.available, none.checks.byCode, none.checks.toPm, none.checks.unanswered], [false, 0, 0, 0]);
  const d = plan.build({ ...INPUT, pm: [{ at: ago(1), byCode: 1 }, { at: ago(1), byCode: 1 }, { at: ago(1), toPm: 1 }, { at: ago(1), unanswered: 1 }] }).pm;
  assert.strictEqual(d.available, true);
  assert.deepStrictEqual([d.checks.byCode, d.checks.toPm, d.checks.unanswered], [2, 1, 1]);
  assert.deepStrictEqual(d.checks.days[7], { day: iso(NOW).slice(0, 10), byCode: 2, toPm: 1, unanswered: 1 });
  assert.deepStrictEqual(d.days[7].checked, 0, 'the verdict counts are unchanged');
});

test('zero target: a quiet period of 40 minutes with work counts 40, one with no approved work counts 0', () => {
  const T = Date.parse('2026-11-24T10:00:00.000Z');
  const store = plan.blank();
  assert.strictEqual(plan.noteQuiet(store, 'c', T - 70 * 60000, T - 40 * 60000, T, true), true);
  assert.strictEqual(plan.noteQuiet(store, 'c', T - 200 * 60000, T - 170 * 60000, T - 100 * 60000, false), true);
  const built = plan.build({ ...INPUT, quiet: store.quiet });
  assert.strictEqual(built.numbers.quietMinutes, 40);
  assert.strictEqual(built.zero.target, 0);
  assert.strictEqual(built.zero.quietMinutes, 40);
  assert.strictEqual(built.zero.days.find((d) => d.day === '2026-11-24').quietMinutes, 40);
  assert.strictEqual(plan.build({ ...INPUT, quiet: store.quiet.filter((x) => !x.work) }).numbers.quietMinutes, 0, 'no approved work, no minutes');
  assert.ok(plan.csv(built).includes('zero_target,2026-11-24,,quiet_minutes,40'));
});

test('zero target: a period grows in place, splits at midnight and keeps one row after a second note', () => {
  const T = Date.parse('2026-11-24T00:20:00.000Z');
  const store = plan.blank();
  plan.noteQuiet(store, 'c', T - 90 * 60000, T - 60 * 60000, T - 30 * 60000, true);
  assert.strictEqual(plan.noteQuiet(store, 'c', T - 90 * 60000, T - 60 * 60000, T, true), true);
  assert.strictEqual(plan.noteQuiet(store, 'c', T - 90 * 60000, T - 60 * 60000, T, true), false, 'the same minute is not a change');
  assert.strictEqual(store.quiet.length, 1);
  assert.strictEqual(plan.noteQuiet(store, 'c', T, T + 1, T, true), false, 'a period cannot end before it starts');
  const z = plan.build({ now: T, range: '7d', quiet: store.quiet }).zero;
  assert.deepStrictEqual(z.days.slice(-2).map((d) => [d.day, d.quietMinutes]), [['2026-11-23', 40], ['2026-11-24', 20]]);
  assert.strictEqual(z.quietMinutes, 60);
});

test('zero target: the jams fixed by hand are counted by day, and the relay\'s own and the Lead\'s are not', () => {
  const jams = [{ at: iso(ago(1)), kind: 'push-refused', fix: 'x', by: 'you' }, { at: iso(ago(1)), kind: 'push-refused', fix: 'x', by: 'the relay' }, { at: iso(ago(1)), kind: 'push-refused', fix: 'x', by: 'Lead' }];
  const z = plan.build({ ...INPUT, jams }).zero;
  assert.strictEqual(z.jamsFixedByHand, 1);
  assert.strictEqual(z.days.reduce((a, d) => a + d.jamsFixedByHand, 0), 1);
  assert.strictEqual(plan.build({ ...INPUT, jams }).numbers.jamsFixedByHand, z.jamsFixedByHand);
});

test('briefs: the size of each Dev brief delivered in the range, its median and its largest, and one outside the range or with no size stays out', () => {
  const briefed = (at, bytes) => ({ at: iso(at), type: 'briefed', bytes });
  const tasks = [
    task('a1', 'T-1', 30, [briefed(ago(3), 4000), briefed(ago(2), 6000)]),
    task('b2', 'T-2', 30, [briefed(ago(1), 5000), { at: iso(ago(1)), type: 'note', note: 'The brief was not delivered in a day.' }, { at: iso(ago(1)), type: 'briefed' }]),
    task('c3', 'T-3', 400, [briefed(NOW - 40 * DAY, 99999)])
  ];
  const b = plan.build({ ...INPUT, tasks }).briefs;
  assert.deepStrictEqual(b, { count: 3, medianBytes: 5000, largestBytes: 6000, largestTicket: 'T-1' });
  assert.deepStrictEqual(plan.build({ ...INPUT, tasks: [] }).briefs, { count: 0, medianBytes: null, largestBytes: null, largestTicket: null });
});

test('Proposals by outcome and source counts each decision once, from made-up decisions (ticket 1651)', () => {
  const store = plan.blank();
  for (const [outcome, source, h] of [['filed-ready', 'dev', 2], ['filed-ready', 'dev', 3], ['filed-triage', 'reviewer', 4], ['noted', 'lead', 5], ['dropped', 'dev', 6], ['dropped', 'reviewer', 24 * 20]]) assert.strictEqual(plan.noteProposal(store, outcome, source, ago(h)), true);
  assert.strictEqual(plan.noteProposal(store, 'merged', 'dev', ago(1)), false, 'an outcome of the four');
  assert.strictEqual(plan.noteProposal(store, 'dropped', 'relay', ago(1)), false, 'the relay is not a source');
  assert.strictEqual(plan.noteProposal(store, 'dropped', 'dev', NaN), false);
  const built = plan.build({ now: NOW, range: '7d', proposals: store.proposals }).proposals;
  assert.strictEqual(built.total, 5, 'older than the range is not counted');
  assert.deepStrictEqual(built.outcomes.map((o) => [o.outcome, o.count]), [['filed-ready', 2], ['filed-triage', 1], ['noted', 1], ['dropped', 1]]);
  assert.deepStrictEqual(built.outcomes[0].bySource, [{ source: 'dev', count: 2 }, { source: 'reviewer', count: 0 }, { source: 'lead', count: 0 }]);
  assert.deepStrictEqual(built.sources, [{ source: 'dev', count: 3 }, { source: 'reviewer', count: 1 }, { source: 'lead', count: 1 }]);
  assert.strictEqual(plan.build({ now: NOW, range: '7d' }).proposals.total, 0);
  assert.ok(plan.csv(plan.build({ now: NOW, range: '7d', proposals: store.proposals })).includes('proposals'));
});

test('the Ready count is kept once a day for each channel and read back in order, with a null where a day has no sample (ticket 1550)', () => {
  const store = plan.blank();
  const day = (n) => NOW - n * 24 * HOUR;
  assert.strictEqual(plan.noteReady(store, 't', 5, day(3)), true);
  assert.strictEqual(plan.noteReady(store, 't', 9, day(3) + HOUR), false, 'a second sample on the same UTC day is refused');
  assert.strictEqual(plan.noteReady(store, 'other', 2, day(3)), true, 'another channel has its own sample');
  assert.strictEqual(plan.noteReady(store, 't', 8, day(1)), true);
  assert.strictEqual(plan.noteReady(store, 't', 7, day(2)), true, 'a sample out of order is kept');
  assert.strictEqual(plan.noteReady(store, 't', -1, NOW), false);
  assert.strictEqual(plan.noteReady(store, 't', 1.5, NOW), false);
  assert.strictEqual(plan.noteReady(store, 't', null, NOW), false, 'a store that is not ready gives no sample, so no false 0 is kept for the day');
  assert.strictEqual(plan.noteReady(store, 't', 1, NaN), false);
  assert.strictEqual(plan.noteReady(store, '', 1, NOW), false);
  const built = plan.build({ ...INPUT, ready: store.ready, channel: 't', range: '7d' });
  const got = built.ready.days.filter((d) => d.ready !== null);
  assert.deepStrictEqual(got.map((d) => d.ready), [5, 7, 8], 'in day order, this channel only');
  assert.ok(built.ready.days.some((d) => d.ready === null), 'a day with no sample has null');
  assert.deepStrictEqual(built.ready.days.map((d) => d.merged), built.merged.days.map((d) => d.autopilot + d.person), 'beside the merges of the same days');
  assert.strictEqual(plan.csv(built).split('\n').filter((l) => l.startsWith('ready_tickets,')).length, 3);
  const kept = plan.shape(JSON.parse(JSON.stringify(store)));
  assert.strictEqual(kept.ready.length, 4);
  assert.deepStrictEqual(plan.shape({}).ready, []);
  plan.prune(store, NOW + 100 * 24 * HOUR);
  assert.strictEqual(store.ready.length, 0, 'older than 90 days is dropped');
});

const OLD_AT = NOW - 91 * DAY, FRESH_AT = NOW - DAY;

test('prune drops each kind of row older than 90 days, keeps the newer ones, and says whether it changed anything', () => {
  const store = plan.blank();
  store.desks = { a: [[OLD_AT, 1]], b: [[OLD_AT, 1], [FRESH_AT, 2]] };
  store.room = [[OLD_AT], [FRESH_AT]];
  const keys = ['reviews', 'pm', 'skills', 'findings', 'spend', 'wakes', 'refused', 'filed', 'proposals', 'ready', 'leftovers', 'github', 'quiet', 'traces'];
  for (const k of keys) store[k] = [{ at: OLD_AT, id: 'old' }, { at: FRESH_AT, id: 'new' }];
  assert.strictEqual(plan.prune(store, NOW), true);
  assert.deepStrictEqual(Object.keys(store.desks), ['b']);
  assert.deepStrictEqual(store.desks.b, [[FRESH_AT, 2]]);
  assert.deepStrictEqual(store.room, [[FRESH_AT]]);
  for (const k of keys) assert.deepStrictEqual(store[k].map((x) => x.id), ['new'], k);
  assert.strictEqual(plan.prune(store, NOW), false, 'nothing left to drop');
  const edge = plan.blank();
  edge.room = [[NOW - plan.KEEP_DAYS * DAY]];
  edge.reviews = [{ at: NOW - plan.KEEP_DAYS * DAY }];
  assert.strictEqual(plan.prune(edge, NOW), false, 'a row exactly 90 days old stays');
  const onlyDesk = plan.blank();
  onlyDesk.desks = { a: [[OLD_AT, 1]] };
  assert.strictEqual(plan.prune(onlyDesk, NOW), true, 'a channel emptied is a change');
  const onlyList = plan.blank();
  onlyList.pm = [{ at: OLD_AT }];
  assert.strictEqual(plan.prune(onlyList, NOW), true);
});

test('take samples every five minutes, adds a room row, and the row has its parts, pressures and machine only when they are known', () => {
  const store = plan.blank();
  assert.strictEqual(plan.take(store, NOW, { a: [1, 2] }, { cpu: 1, memory: 2, limit: 3, delayMs: 4 }), true);
  assert.deepStrictEqual(store.desks.a, [[NOW, 1, 2]]);
  assert.deepStrictEqual(store.room, [[NOW, 1, 2, 3, 4]]);
  assert.strictEqual(store.at, NOW);
  assert.strictEqual(plan.take(store, NOW + plan.EVERY_MS - 1, { a: [3, 4] }, null), false);
  assert.strictEqual(store.desks.a.length, 1);
  assert.strictEqual(plan.take(store, NOW + plan.EVERY_MS, { a: [3, 4] }, null), true);
  assert.deepStrictEqual(store.desks.a[1], [NOW + plan.EVERY_MS, 3, 4]);
  assert.strictEqual(store.room.length, 1, 'no room sample, no room row');
  const parts = plan.blank();
  plan.take(parts, NOW, {}, { cpu: 1, memory: 2, limit: 3, delayMs: 4, parts: { anon: 5, file: 6, oomKill: 7, max: 8 } });
  assert.deepStrictEqual(parts.room[0], [NOW, 1, 2, 3, 4, 5, 6, 7, 8]);
  const full = plan.blank();
  plan.take(full, NOW, {}, { cpu: 1, memory: 2, limit: 3, delayMs: 4, cpus: 4, memoryPressure: 0.5, cpuPressure: NaN, memoryShare: 0.25, cpuShare: undefined });
  assert.deepStrictEqual(full.room[0], [NOW, 1, 2, 3, 4, null, null, null, null, 0.5, null, 4, 0.25, null]);
  const machine = plan.blank();
  plan.take(machine, NOW, {}, { cpu: 1, memory: 2, limit: 3, delayMs: 4, cpus: 2, memoryPressure: 0, cpuPressure: 0, memoryShare: 0, cpuShare: 0, parts: { anon: 5, file: 6, oomKill: 7, max: 8 }, machine: { id: 'box' } });
  assert.deepStrictEqual(machine.room[0], [NOW, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 2, 0, 0, 'box']);
  const noId = plan.blank();
  plan.take(noId, NOW, {}, { cpu: 1, memory: 2, limit: 3, delayMs: 4, cpus: 2, machine: { id: 7 } });
  assert.strictEqual(noId.room[0].length, 14);
});

test('shape reads a stored file: lists only when they are arrays, desks only when an object, and at as a number', () => {
  assert.deepStrictEqual(plan.shape(null), plan.blank());
  assert.deepStrictEqual(plan.shape('text'), plan.blank());
  const got = plan.shape({ desks: { a: [[1]] }, pm: [{ at: 1 }], reviews: 'no', traces: [1], at: '12' });
  assert.deepStrictEqual(got.desks, { a: [[1]] });
  assert.deepStrictEqual(got.pm, [{ at: 1 }]);
  assert.deepStrictEqual(got.reviews, []);
  assert.deepStrictEqual(got.traces, [1]);
  assert.strictEqual(got.at, 12);
  assert.strictEqual(plan.shape({ at: 'x' }).at, 0);
  assert.deepStrictEqual(plan.shape({ desks: 5 }).desks, {});
  assert.deepStrictEqual(plan.shape({ desks: null }).desks, {});
  assert.strictEqual(plan.rangeOf('7d'), '7d');
  assert.strictEqual(plan.rangeOf('toString'), null);
  assert.strictEqual(plan.rangeOf(undefined), null);
});

test('noteSkills keeps one row for a session, changes it only when something differs, and keeps steps and the ticket only for a Dev', () => {
  const store = plan.blank();
  const steps = { asked: ['a', 5, 'b'], ran: ['a'], pr: 1, review: 0, late: 0, owes: 1, verify: 1 };
  assert.strictEqual(plan.noteSkills(store, 's1', 'dev', NOW, 3.9, steps, 'T-1', { x: 2, 'bad name!': 1, z: 0 }, 'x'), true);
  assert.deepStrictEqual(store.skills[0], { id: 's1', at: NOW, role: 'dev', calls: 3, names: { x: 2 }, typed: 'x', steps: { asked: ['a', 'b'], ran: ['a'], pr: true, review: false, late: false, owes: true, verify: true }, ticket: 'T-1' });
  assert.strictEqual(plan.noteSkills(store, 's1', 'dev', NOW + 1, 3, steps, undefined, { x: 2 }, 'x'), false, 'the same again, the ticket kept');
  assert.strictEqual(plan.noteSkills(store, 's1', 'dev', NOW, 4, steps, 'T-1', { x: 2 }, 'x'), true);
  assert.strictEqual(store.skills[0].calls, 4);
  assert.strictEqual(plan.noteSkills(store, 's1', 'dev', NOW, 4, steps, 'T-1', { x: 3 }, 'x'), true, 'a name count changed');
  assert.strictEqual(store.skills[0].names.x, 3);
  assert.strictEqual(plan.noteSkills(store, 's1', 'dev', NOW, 4, steps, 'T-1', { x: 3 }, 'y'), true, 'the first typed name changed');
  assert.strictEqual(store.skills[0].typed, 'y');
  assert.strictEqual(plan.noteSkills(store, 's1', 'dev', NOW, 4, steps, 'T-2', { x: 3 }, 'y'), true, 'the ticket changed');
  assert.strictEqual(store.skills[0].ticket, 'T-2');
  assert.strictEqual(plan.noteSkills(store, 's1', 'dev', NOW, 4, null, 'T-2', { x: 3 }, 'y'), true, 'the steps went');
  assert.strictEqual(store.skills[0].steps, undefined);
  assert.strictEqual(plan.noteSkills(store, 's1', 'reviewer', NOW, 4, steps, 'T-2', { x: 3 }, 'y'), true, 'the role changed');
  assert.strictEqual(store.skills[0].role, 'reviewer');
  assert.strictEqual(store.skills[0].ticket, undefined, 'a reviewer keeps no ticket');
  const other = plan.blank();
  plan.noteSkills(other, 's2', 'lead', NOW, 1, steps, 'T-1', null, 5);
  assert.deepStrictEqual(other.skills[0], { id: 's2', at: NOW, role: 'lead', calls: 1, names: {}, typed: undefined, steps: undefined, ticket: undefined });
  plan.noteSkills(other, 's3', 'dev', NOW, 1, { asked: [], ran: [], owes: false, verify: true });
  assert.strictEqual(other.skills[1].steps.verify, false, 'verify needs owes');
  plan.noteSkills(other, 's4', 'dev', NOW, 1, { asked: [] });
  assert.strictEqual(other.skills[2].steps, undefined, 'steps need both lists');
  const many = Array.from({ length: 25 }, (_, i) => 'n' + i);
  plan.noteSkills(other, 's5', 'dev', NOW, 1, { asked: many, ran: many });
  assert.deepStrictEqual([other.skills[3].steps.asked.length, other.skills[3].steps.ran.length], [20, 20]);
  const names = {};
  for (let i = 0; i < 40; i++) names['k' + i] = 1;
  plan.noteSkills(other, 's6', 'pm', NOW, 1, null, null, names);
  assert.strictEqual(Object.keys(other.skills[4].names).length, 30);
  for (const bad of [[null, 'dev', NOW], ['s7', 'nobody', NOW], ['s7', 'dev', NaN], ['bad id!', 'dev', NOW]]) assert.strictEqual(plan.noteSkills(plan.blank(), ...(bad as [any, any, any]), 1), false);
  assert.strictEqual(plan.noteSkills(plan.blank(), 's7', 'dev', NOW, -4), true);
  const neg = plan.blank();
  plan.noteSkills(neg, 's7', 'dev', NOW, -4);
  assert.strictEqual(neg.skills[0].calls, 0);
  for (const role of plan.SKILL_ROLES) assert.strictEqual(plan.noteSkills(plan.blank(), 'x', role, NOW, 1), true, role);
});

const zeroTier = { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 };

test('noteSpend keeps one row for a session with clean tokens, turns and models, and changes it only when something differs', () => {
  const store = plan.blank();
  const tokens = { input: 10.9, cacheWrite: -5, cacheRead: 'x', output: 4 };
  const models = { 'claude-x': { std: { input: 3.5 }, long: { output: 2 } } };
  assert.strictEqual(plan.noteSpend(store, 's1', 'dev', 'T-1', NOW, tokens, 2.7, models), true);
  const row = store.spend[0];
  assert.deepStrictEqual([row.id, row.at, row.role, row.ticket, row.turns], ['s1', NOW, 'dev', 'T-1', 2]);
  assert.deepStrictEqual(row.tokens, { input: 10, cacheWrite: 0, cacheRead: 0, output: 4 });
  assert.strictEqual(row.models['claude-x'].std.input, 3);
  assert.strictEqual(row.models['claude-x'].long.output, 2);
  assert.strictEqual(row.models['claude-x'].long.input, 0);
  assert.strictEqual(plan.noteSpend(store, 's1', 'dev', null, NOW, tokens, 2, models), false, 'the same again, the ticket kept');
  assert.strictEqual(store.spend[0].ticket, 'T-1');
  assert.strictEqual(plan.noteSpend(store, 's1', 'dev', 'T-1', NOW, { ...tokens, output: 5 }, 2, models), true);
  assert.strictEqual(store.spend[0].tokens.output, 5);
  assert.strictEqual(plan.noteSpend(store, 's1', 'dev', 'T-1', NOW, { ...tokens, output: 5 }, 3, models), true);
  assert.strictEqual(store.spend[0].turns, 3);
  assert.strictEqual(plan.noteSpend(store, 's1', 'reviewer', 'T-1', NOW, { ...tokens, output: 5 }, 3, models), true);
  assert.strictEqual(store.spend[0].role, 'reviewer');
  assert.strictEqual(plan.noteSpend(store, 's1', 'reviewer', 'T-9', NOW, { ...tokens, output: 5 }, 3, models), true);
  assert.strictEqual(store.spend[0].ticket, 'T-9');
  assert.strictEqual(plan.noteSpend(store, 's1', 'reviewer', 'T-9', NOW, { ...tokens, output: 5 }, 3, {}), true, 'the models went');
  assert.deepStrictEqual(store.spend[0].models, {});
  assert.strictEqual(store.spend.length, 1);
  const more = plan.blank();
  assert.strictEqual(plan.noteSpend(more, 's2', 'ask', 'bad ticket!', NOW, null, 0, { 'bad model!': { std: {} }, none: null, [`m${'x'.repeat(100)}`]: {} }), true);
  assert.strictEqual(more.spend[0].ticket, null);
  assert.deepStrictEqual(more.spend[0].models, {});
  const nine = {};
  for (let i = 0; i < 10; i++) nine['m' + i] = {};
  plan.noteSpend(more, 's3', plan.CHECK_ROLE, 'T-1', NOW, {}, 0, nine);
  assert.strictEqual(Object.keys(more.spend[1].models).length, 8);
  assert.deepStrictEqual(more.spend[1].models.m0, { std: zeroTier, long: zeroTier });
  for (const bad of [[null, 'dev', NOW], ['s9', 'nobody', NOW], ['s9', 'dev', NaN]]) assert.strictEqual(plan.noteSpend(plan.blank(), bad[0], bad[1], null, bad[2], null, 0), false);
  assert.strictEqual(plan.noteSpend(plan.blank(), 's9', 'dev', null, NOW, null, 0), true);
});

test('spanOf is what grew between two readings, never below zero, and tokensOf and asksOf count a ticket', () => {
  const before = { tokens: { input: 5, output: 9 }, models: { m: { std: { input: 1, output: 4 } } } };
  const after = { tokens: { input: 8, cacheRead: 3, output: 2 }, models: { m: { std: { input: 4, output: 1 }, long: { output: 6 } }, n: { std: { input: 2 } } } };
  const got = plan.spanOf(before, after);
  assert.deepStrictEqual(got.tokens, { input: 3, cacheWrite: 0, cacheRead: 3, output: 0 });
  assert.strictEqual(got.models.m.std.input, 3);
  assert.strictEqual(got.models.m.std.output, 0);
  assert.strictEqual(got.models.m.long.output, 6);
  assert.strictEqual(got.models.n.std.input, 2);
  assert.deepStrictEqual(plan.spanOf(null, null), { tokens: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, models: {} });
  assert.strictEqual(plan.spanOf(null, after).tokens.input, 8);
  const store = plan.blank();
  plan.noteSpend(store, 'a', 'dev', 'T-1', NOW, { input: 1, output: 2 }, 1);
  plan.noteSpend(store, 'b', 'ask', 'T-1', NOW, { input: 10 }, 1);
  plan.noteSpend(store, 'c', 'ask', 'T-2', NOW, { input: 100 }, 1);
  assert.strictEqual(plan.tokensOf(store, 'T-1'), 13);
  assert.strictEqual(plan.asksOf(store, 'T-1'), 1);
  assert.strictEqual(plan.asksOf(store, 'T-2'), 1);
  assert.strictEqual(plan.tokensOf(store, 'T-3'), 0);
  assert.strictEqual(plan.noteAsk(store, 'T-3', 'd', NOW, { input: 1 }, undefined), true);
  assert.strictEqual(plan.asksOf(store, 'T-3'), 1);
});

const FROM = NOW - 2 * DAY;
const zeroDays = (key) => plan.leftoversOf([], FROM, NOW).days.map((d) => d[key]);

test('noteRefused and noteLeftovers keep a row only for a known limit or a positive count, and the totals count from the start of the range', () => {
  const store = plan.blank();
  assert.strictEqual(plan.noteRefused(store, 'triage_full', NOW), true);
  assert.strictEqual(plan.noteRefused(store, 'pr_tickets_full', NOW - DAY), true);
  assert.strictEqual(plan.noteRefused(store, 'nope', NOW), false);
  assert.strictEqual(plan.noteRefused(store, 'triage_full', NaN), false);
  assert.deepStrictEqual(store.refused, [{ at: NOW, limit: 'triage_full' }, { at: NOW - DAY, limit: 'pr_tickets_full' }]);
  assert.strictEqual(plan.noteLeftovers(store, 2.9, NOW), true);
  assert.strictEqual(plan.noteLeftovers(store, 0, NOW), false);
  assert.strictEqual(plan.noteLeftovers(store, -1, NOW), false);
  assert.strictEqual(plan.noteLeftovers(store, NaN, NOW), false);
  assert.strictEqual(plan.noteLeftovers(store, 3, Infinity), false);
  assert.deepStrictEqual(store.leftovers, [{ at: NOW, count: 2 }]);
  const old = [...store.leftovers, { at: FROM - 1, count: 50 }, { at: FROM, count: 4 }];
  const got = plan.leftoversOf(old, FROM, NOW);
  assert.deepStrictEqual([got.total, got.stops], [6, 2]);
  assert.strictEqual(got.days.reduce((a, d) => a + d.count, 0), 6);
  assert.deepStrictEqual(plan.leftoversOf(undefined, FROM, NOW).days.map((d) => d.count), zeroDays('count'));
});

test('noteGithub counts a call into the hour it fell in, and githubOf lists the hours that reach into the range, oldest first', () => {
  const store = plan.blank();
  const hour = Math.floor(NOW / HOUR) * HOUR;
  for (const sort of ['list', 'list', 'merge']) assert.strictEqual(plan.noteGithub(store, sort, NOW), true);
  assert.strictEqual(plan.noteGithub(store, 'other', NOW), false);
  assert.strictEqual(plan.noteGithub(store, 'read', NaN), false);
  assert.strictEqual(plan.noteGithub(store, 'read', hour - HOUR + 5), true);
  assert.strictEqual(store.github.length, 2);
  assert.deepStrictEqual(store.github[0], { at: hour, list: 2, comments: 0, read: 0, write: 0, merge: 1 });
  const got = plan.githubOf(store.github, hour);
  assert.deepStrictEqual(got.hours.map((h) => h.hour), [new Date(hour - HOUR).toISOString(), new Date(hour).toISOString()].slice(1));
  assert.deepStrictEqual([got.total, got.busiest, got.counts.list, got.counts.merge], [3, 3, 2, 1]);
  const wide = plan.githubOf([store.github[1], store.github[0]], hour - HOUR);
  assert.deepStrictEqual(wide.hours.map((h) => h.hour), [new Date(hour - HOUR).toISOString(), new Date(hour).toISOString()], 'oldest first');
  assert.deepStrictEqual([wide.total, wide.busiest], [4, 3]);
  assert.strictEqual(plan.githubOf([{ at: hour, list: -4, read: 'x' }], hour).total, 0, 'a bad count is zero');
  assert.deepStrictEqual(plan.githubOf(undefined, hour).hours, []);
  assert.deepStrictEqual(Object.keys(got.sorts), ['list', 'comments', 'read', 'write', 'merge']);
});

test('noteTrace keeps one row for a session and changes it only when a count or the ticket differs', () => {
  const store = plan.blank();
  assert.strictEqual(plan.noteTrace(store, 's1', 'T-1', 'task-1', NOW, { a: 1 }), true);
  const row = store.traces[0];
  assert.deepStrictEqual([row.id, row.at, row.ticket, row.task], ['s1', NOW, 'T-1', 'task-1']);
  assert.strictEqual(plan.noteTrace(store, 's1', null, null, NOW, { a: 1 }), false, 'the ticket and task are kept');
  assert.strictEqual(store.traces[0].ticket, 'T-1');
  assert.strictEqual(plan.noteTrace(store, 's1', 'T-2', 'task-1', NOW, {}), true);
  assert.strictEqual(store.traces[0].ticket, 'T-2');
  assert.strictEqual(plan.noteTrace(store, 's1', 'T-2', 'task-2', NOW, {}), true);
  assert.strictEqual(store.traces[0].task, 'task-2');
  for (const bad of [[null, NOW, {}], ['s2', NaN, {}], ['s2', NOW, null], ['bad id!', NOW, {}]]) assert.strictEqual(plan.noteTrace(plan.blank(), bad[0], null, null, bad[1], bad[2]), false);
  assert.strictEqual(plan.noteTrace(store, 's3', 'bad ticket!', null, NOW, {}), true);
  assert.strictEqual(store.traces[1].ticket, null);
  assert.strictEqual(store.traces.length, 2);
});

test('the share of tickets filed with all parts of the form is counted from made-up tickets, and is null with none (ticket 2432)', () => {
  const store = plan.blank();
  for (const [whole, hours] of [[true, 1], [true, 2], [false, 3], [false, 4], [true, 24 * 20]] as [boolean, number][]) assert.strictEqual(plan.noteForm(store, whole, ago(hours)), true);
  assert.strictEqual(plan.noteForm(store, 'yes' as any, ago(1)), false, 'only true or false is a ticket');
  assert.strictEqual(plan.noteForm(store, true, NaN), false);
  const built = plan.build({ ...INPUT, forms: store.forms, range: '7d' });
  assert.deepStrictEqual(built.form, { total: 4, whole: 2, needDetail: 2, share: 50 }, 'the ticket older than the range is not counted');
  assert.deepStrictEqual(plan.formsOf([{ at: ago(1), whole: true }, { at: ago(1), whole: true }, { at: ago(1), whole: false }], ago(24)), { total: 3, whole: 2, needDetail: 1, share: 66.7 });
  assert.deepStrictEqual(plan.build({ ...INPUT, range: '7d' }).form, { total: 0, whole: 0, needDetail: 0, share: null });
  assert.deepStrictEqual(plan.shape({ forms: 'bad' }).forms, []);
});
