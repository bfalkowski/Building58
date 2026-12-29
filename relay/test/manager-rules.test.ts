// The manager's seven signs (relay/manager-rules.ts), each read from a fake board, and what each one does not catch.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import { findings, ROWS, jamOf } from '../manager-rules.ts';
import { JAM_KINDS } from '../metrics-plan.ts';

const MIN = 60000, NOW = 1e12;
const LIMITS = { buildingMs: 60 * MIN, checkFails: 3, briefMs: 10 * MIN, slotMs: 10 * MIN, handoffs: 3, skipMs: 30 * MIN, waitingMs: 60 * MIN, behindMs: 30 * MIN };
const task = (o?) => Object.assign({ id: 't1', ticket: 'T-1', title: 'Make it', repo: '/r', state: 'building', slot: true, terminal: 'a1', dev: 'live', movedAt: NOW - MIN, since: NOW - MIN, checks: [] }, o);
const board = (o?) => Object.assign({ now: NOW, limits: LIMITS, tasks: [], seats: [], runs: [], ready: [] }, o);
const kinds = (b) => findings(b).map((f) => f.kind);

test('a task in Building with nothing moving it for the limit is one finding, with its desk and the reason', () => {
  assert.deepStrictEqual(kinds(board({ tasks: [task()] })), []);
  const [f] = findings(board({ tasks: [task({ movedAt: NOW - 70 * MIN })] }));
  assert.strictEqual(f.kind, 'quiet');
  assert.strictEqual(f.key, 'quiet t1');
  assert.strictEqual(f.ticket, 'T-1');
  assert.strictEqual(f.terminal, 'a1');
  assert.match(f.reason, /T-1 is in Building, and no hook, push or PR change came for 70 minutes/);
  assert.match(f.say, /T-1 has not moved in 70 minutes/);
});

test('a Dev at a question is not quiet, and a task past Building is not either', () => {
  assert.deepStrictEqual(kinds(board({ tasks: [task({ movedAt: NOW - 90 * MIN, dev: 'waiting' })] })), []);
  assert.deepStrictEqual(kinds(board({ tasks: [task({ movedAt: NOW - 90 * MIN, state: 'in_review' })] })), []);
});

test('the same check failing on enough commits is a finding, and fewer is not', () => {
  assert.deepStrictEqual(kinds(board({ tasks: [task({ checks: [{ name: 'pipeline', heads: 2 }] })] })), []);
  const [f] = findings(board({ tasks: [task({ checks: [{ name: 'pipeline', heads: 3 }] })] }));
  assert.strictEqual(f.kind, 'check');
  assert.strictEqual(f.key, 'check t1 pipeline');
  assert.match(f.reason, /pipeline failed on 3 commits of the PR of T-1/);
});

test('a Dev with no brief and a reviewer with no first prompt are told apart, and a seat that got its words is not caught', () => {
  const seat = (o?) => Object.assign({ terminal: 'a1', role: 'Dev', task: 't1', ticket: 'T-1', repo: '/r', who: 'Mia', startedAt: NOW - 11 * MIN, briefed: false }, o);
  const [dev, rev] = findings(board({ seats: [seat(), seat({ terminal: 'b2', role: 'reviewer', who: 'Ravi' })] }));
  assert.strictEqual(dev.kind, 'brief');
  assert.match(dev.reason, /The Dev Mia of T-1 never got its brief, 11 minutes after it started/);
  assert.strictEqual(rev.kind, 'prompt');
  assert.match(rev.reason, /The reviewer Ravi of T-1 never got its first prompt/);
  assert.strictEqual(rev.terminal, 'b2');
  assert.deepStrictEqual(kinds(board({ seats: [seat({ briefed: true }), seat({ startedAt: NOW - 2 * MIN })] })), []);
});

test('a building slot with no Dev, whether its session is gone or was never there', () => {
  assert.deepStrictEqual(kinds(board({ tasks: [task({ dev: 'gone', terminal: null, since: NOW - 11 * MIN }), task({ id: 't2', dev: null, terminal: null, since: NOW - 11 * MIN })] })), ['slot', 'slot']);
  assert.deepStrictEqual(kinds(board({ tasks: [task({ dev: 'gone', terminal: null, since: NOW - 2 * MIN })] })), [], 'not yet');
  assert.deepStrictEqual(kinds(board({ tasks: [task({ dev: 'gone', terminal: null, since: NOW - 11 * MIN, slot: false })] })), [], 'a task that holds no slot');
});

test('a task that is quiet and holds a slot with no Dev is one finding, the slot', () => {
  const both = task({ dev: 'gone', terminal: null, movedAt: NOW - 90 * MIN, since: NOW - 90 * MIN });
  assert.deepStrictEqual(kinds(board({ tasks: [both] })), ['slot']);
  assert.deepStrictEqual(kinds(board({ tasks: [both, task({ id: 't2', movedAt: NOW - 90 * MIN })] })), ['quiet', 'slot'], 'another task is still its own finding');
});

test('Autopilot handing several tasks in a row to you is one finding, and a merge between them ends the row', () => {
  const run = (n, outcome) => ({ task: 't' + n, ticket: 'T-' + n, repo: '/r', outcome });
  const [f] = findings(board({ runs: [run(1, 'handed'), run(2, 'handed'), run(3, 'handed')] }));
  assert.strictEqual(f.kind, 'handoffs');
  assert.strictEqual(f.key, 'handoffs');
  assert.match(f.reason, /Autopilot handed 3 tasks in a row to Waiting on you: T-1, T-2, T-3/);
  assert.deepStrictEqual(kinds(board({ runs: [run(1, 'handed'), run(2, 'handed')] })), []);
  assert.deepStrictEqual(kinds(board({ runs: [run(1, 'handed'), run(2, 'handed'), run(3, 'merged'), run(4, 'handed')] })), []);
  assert.strictEqual(findings(board({ runs: [run(0, 'merged'), run(1, 'handed'), run(2, 'handed'), run(3, 'handed'), run(4, 'handed')] }))[0].reason.match(/handed (\d+)/)[1], '4');
});

test('a Ready ticket Autopilot skips for a rejected blocker, after the limit', () => {
  const ready = (o?) => Object.assign({ id: 'T-9', title: 'Later', repo: '/r', rejected: ['T-4'], since: NOW - 31 * MIN }, o);
  const [f] = findings(board({ ready: [ready()] }));
  assert.strictEqual(f.kind, 'skip');
  assert.strictEqual(f.ticket, 'T-9');
  assert.match(f.reason, /T-9 is in Ready, and Autopilot skips it because T-4 was rejected/);
  assert.deepStrictEqual(kinds(board({ ready: [ready({ since: NOW - 5 * MIN })] })), []);
  assert.match(findings(board({ ready: [ready({ rejected: ['T-4', 'T-5'] })] }))[0].reason, /T-4, T-5 were rejected/);
});

test('a quiet room has no findings, and a finding has the same key on the next look', () => {
  assert.deepStrictEqual(findings(board()), []);
  const b = board({ tasks: [task({ movedAt: NOW - 70 * MIN })] });
  assert.deepStrictEqual(findings(b).map((f) => f.key), findings(Object.assign({}, b, { now: NOW + 5 * MIN })).map((f) => f.key));
});

test('each finding records the tasks, tickets and PRs it is about', () => {
  const [f] = findings(board({ tasks: [task({ pr: 'https://github.com/a/b/pull/7', checks: [{ name: 'pipeline', heads: 3 }] })] }));
  assert.deepStrictEqual(f.about, { tasks: ['t1'], tickets: ['T-1'], prs: ['https://github.com/a/b/pull/7'] });
  const runs = ['t1', 't2', 't3'].map((id, i) => ({ task: id, ticket: 'T-' + (i + 1), repo: '/r', outcome: 'handed' }));
  const [h] = findings(board({ runs }));
  assert.deepStrictEqual(h.about.tasks, ['t1', 't2', 't3']);
  const [s] = findings(board({ ready: [{ id: 'T-5', title: 'x', repo: '/r', rejected: ['T-4'], since: NOW - 40 * MIN }] }));
  assert.deepStrictEqual(s.about, { tasks: [], tickets: ['T-5'], prs: [] });
});

test('a PR is green only when it has checks, none failed, and every one passed', () => {
  const { green } = require('../manager-rules.ts');
  const ok = { conclusion: 'SUCCESS' };
  assert.strictEqual(green([ok, { conclusion: 'SKIPPED' }, { state: 'NEUTRAL' }], 0, 'abc'), true);
  assert.strictEqual(green([], 0, 'abc'), false, 'no checks yet');
  assert.strictEqual(green([ok, { conclusion: '' }], 0, 'abc'), false, 'a check still pending');
  assert.strictEqual(green([ok, { conclusion: 'FAILURE' }], 1, 'abc'), false);
  assert.strictEqual(green([ok], 1, 'abc'), false, 'a failure still on record');
  assert.strictEqual(green([ok], 0, ''), false, 'no head');
});

test('a task that waits on the person past the limit is a finding for a reason the relay can check again, and not for one only the person can settle', () => {
  const waiting = (reason, o?) => task({ id: 'w-' + reason, state: 'waiting_on_you', slot: false, dev: 'gone', waiting: Object.assign({ reason, since: NOW - 90 * MIN, verdict: null }, o) });
  const [f] = findings(board({ tasks: [waiting('silent')] }));
  assert.strictEqual(f.kind, 'waiting-long');
  assert.strictEqual(f.key, 'waiting-long w-silent');
  assert.match(f.reason, /T-1 has waited on you for 90 minutes: handed over as silent/);
  for (const r of ['stalled', 'news-untold', 'rounds']) assert.deepStrictEqual(kinds(board({ tasks: [waiting(r)] })), ['waiting-long']);
  assert.deepStrictEqual(kinds(board({ tasks: [waiting('silent', { since: NOW - 30 * MIN })] })), [], 'not yet');
  assert.deepStrictEqual(kinds(board({ tasks: [waiting('protected-file')] })), [], 'a protected file is the person\'s by design');
  assert.deepStrictEqual(kinds(board({ tasks: [waiting('protected-file', { verdict: 'merge' }), Object.assign(waiting('protected-file', { verdict: 'merge' }), { ciGreen: true })] })), [], 'not even with a merge verdict and green CI');
  assert.deepStrictEqual(kinds(board({ tasks: [Object.assign(waiting('merged-by-person', { verdict: 'merge' }), { ciGreen: true })] })), []);
});

test('a merge verdict with green CI waits too long, and a fix verdict or red CI does not', () => {
  const waiting = (w, ciGreen) => task({ state: 'waiting_on_you', slot: false, ciGreen, waiting: Object.assign({ reason: null, since: NOW - 90 * MIN, verdict: 'merge' }, w) });
  assert.deepStrictEqual(kinds(board({ tasks: [waiting({}, true)] })), ['waiting-long']);
  assert.deepStrictEqual(kinds(board({ tasks: [waiting({}, false)] })), []);
  assert.deepStrictEqual(kinds(board({ tasks: [waiting({ verdict: 'fix' }, true)] })), []);
  assert.deepStrictEqual(kinds(board({ tasks: [Object.assign(waiting({}, true), { state: 'building' })] })), []);
});

test('each row names a jam kind the jam log counts, a limit the board has, and the manager as its owner with the person next', () => {
  const ids = ROWS.map((r) => r.id);
  assert.deepStrictEqual(ids, ['quiet', 'check', 'brief', 'slot', 'handoffs', 'skip', 'waiting-long', 'behind']);
  for (const r of ROWS) {
    assert.ok(Object.hasOwn(JAM_KINDS, r.jam), r.id + ' names a kind Metrics counts');
    assert.ok(Object.hasOwn(LIMITS, r.wait), r.id + ' waits on a limit of the board');
    assert.deepStrictEqual([r.owner, r.step, r.next], ['manager', 3, 4]);
  }
  assert.strictEqual(jamOf('quiet'), 'dev-idle');
  for (const r of ROWS) assert.ok(!['main-red', 'flake-blocks', 'check-blocks'].includes(r.jam), r.id + ' would be counted as a failure channel, which only relay/failures.ts logs');
  assert.strictEqual(jamOf('nothing'), 'other');
});

test('each row acts on its case and refuses the near miss, and every finding carries the row and jam kind', () => {
  const cases = {
    quiet: [board({ tasks: [task({ movedAt: NOW - 70 * MIN })] }), board({ tasks: [task({ movedAt: NOW - 50 * MIN })] })],
    check: [board({ tasks: [task({ checks: [{ name: 'p', heads: 3 }] })] }), board({ tasks: [task({ checks: [{ name: 'p', heads: 2 }] })] })],
    brief: [board({ seats: [{ terminal: 's1', role: 'Dev', who: 'Ann', startedAt: NOW - 11 * MIN, briefed: false }] }), board({ seats: [{ terminal: 's1', role: 'Dev', who: 'Ann', startedAt: NOW - 11 * MIN, briefed: true }] })],
    slot: [board({ tasks: [task({ dev: 'gone', since: NOW - 11 * MIN })] }), board({ tasks: [task({ dev: 'gone', since: NOW - 9 * MIN })] })],
    handoffs: [board({ runs: [1, 2, 3].map((n) => ({ task: 't' + n, outcome: 'handed' })) }), board({ runs: [1, 2].map((n) => ({ task: 't' + n, outcome: 'handed' })) })],
    skip: [board({ ready: [{ id: 'T-5', rejected: ['T-4'], since: NOW - 40 * MIN }] }), board({ ready: [{ id: 'T-5', rejected: ['T-4'], since: NOW - 20 * MIN }] })],
    'waiting-long': [board({ tasks: [task({ state: 'waiting_on_you', slot: false, waiting: { reason: 'silent', since: NOW - 90 * MIN, verdict: null } })] }), board({ tasks: [task({ state: 'waiting_on_you', slot: false, waiting: { reason: 'silent', since: NOW - 30 * MIN, verdict: null } })] })],
    behind: [board({ behind: { since: NOW - 40 * MIN, says: '3 merges behind main' } }), board({ behind: { since: NOW - 20 * MIN, says: '3 merges behind main' } })]
  };
  for (const row of ROWS) {
    const [allowed, refused] = cases[row.id];
    const hits = findings(allowed, [row]);
    assert.strictEqual(hits.length, 1, row.id + ' acts');
    assert.strictEqual(hits[0].row, row.id);
    assert.strictEqual(hits[0].jam, row.jam);
    assert.deepStrictEqual(findings(refused, [row]), [], row.id + ' refuses');
  }
});

test('a row that is not in the list does not run, so a new sign is a new row', () => {
  const b = board({ tasks: [task({ movedAt: NOW - 70 * MIN })] });
  assert.deepStrictEqual(findings(b, ROWS.filter((r) => r.id !== 'quiet')), []);
  assert.deepStrictEqual(findings(b).map((f) => f.row), ['quiet']);
});
