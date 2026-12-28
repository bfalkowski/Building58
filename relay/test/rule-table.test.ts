// The rule table (relay/rule-table.ts), part 1 of ticket 1941: the mechanic's rows as data. Each row has a case it acts on and
// a case it refuses; the table gives the same answer as relay/mechanic-plan.ts on every combination of facts below, the jam kind of
// each row is one the jam log counts, and a task with no PR is handled by a row that does not need a PR.
import test from 'node:test';
import assert from 'node:assert';
import { nextMove, jamOf, ROWS } from '../rule-table.ts';
import * as old from '../mechanic-plan.ts';
import * as jams from '../jams.ts';
import * as config from '../config.ts';
import { LIMITS } from '../wait-ladder.ts';
import { fakeClock } from './fake-clock.ts';

const H = 'a'.repeat(40), T0 = 10_000_000, WAIT = 180000;
const base = (o?) => Object.assign({
  task: { id: 't1', state: 'in_review', handedReason: null },
  pr: { state: 'OPEN', headRefOid: H, mergeStateStatus: 'CLEAN' }, ci: 'green',
  verdict: { kind: 'merge', commit: H, posted: 'u' }, review: { owesFirst: false, running: false },
  dev: { state: 'idle', cause: null, toldAt: 0, turnAt: 0 }, hold: false, locked: [], devWait: null, done: {}, now: T0, wait: WAIT,
}, o);
const row = (f) => { const m = nextMove(f); return m ? [m.row, m.act] : null; };

test('a task with no PR: the no-pr row acts with no PR and refuses a task that has one or a Dev that runs', () => {
  const at = (o?) => ({ task: { id: 't9', state: 'waiting_on_you', handedReason: 'stalled' }, pr: null, dev: { state: 'gone' }, revivesLeft: true, boot: 'b', now: T0, wait: WAIT, ...o });
  assert.deepStrictEqual(row(at()), ['no-pr-gone', 'back-to-building']);
  assert.strictEqual(nextMove(at()).key, 'no-pr-gone t9');
  assert.strictEqual(row(at({ dev: { state: 'idle' } })), null);
  assert.strictEqual(row(at({ revivesLeft: false })), null);
  assert.strictEqual(row(at({ tried: { boot: 'b', at: T0 - 1000 } })), null);
  assert.deepStrictEqual(row(at({ tried: { boot: 'b', at: T0 - old.NO_PR_RETRY_MS } })), ['no-pr-gone', 'back-to-building']);
  assert.strictEqual(row(at({ pr: { state: 'OPEN', headRefOid: H } })), null);
});

test('every row names an owner, a rung and a jam kind the jam log counts, and only the no-PR rows need no PR', () => {
  const kinds = Object.keys(jams.KINDS);
  assert.ok(kinds.length > 0);
  for (const r of ROWS) {
    assert.strictEqual(r.owner, 'relay', r.id);
    assert.ok([1, 2].includes(r.step), r.id);
    assert.ok(['open', 'merged', 'none'].includes(r.pr), r.id);
    assert.ok(kinds.includes(r.jam), r.id + ' jam kind ' + r.jam);
    assert.strictEqual(jamOf(r.id), r.id === 'red-idle' ? 'dev-idle' : old.jamOf(r.id), r.id);
  }
  assert.deepStrictEqual(ROWS.filter((r) => r.pr === 'none').map((r) => r.id), ['no-pr-gone', 'pr-create-refused']);
  assert.strictEqual(jamOf('nothing'), 'other');
  assert.strictEqual(ROWS.find((r) => r.id === 'told-again').next, 4);
});

test('the table gives the same move as the older plan on each combination of facts', () => {
  const states = ['in_review', 'changes_requested', 'waiting_on_you', 'building', 'done'];
  const reasons = [null, 'news-untold', 'stalled', 'silent'];
  const prs = [{ state: 'OPEN', mergeStateStatus: 'CLEAN' }, { state: 'OPEN', mergeStateStatus: 'DIRTY' }, { state: 'MERGED' }, { state: 'CLOSED' }].map((p) => ({ ...p, headRefOid: H }));
  const devs = [null, { state: 'gone' }, { state: 'idle', toldAt: 0, turnAt: 0 }, { state: 'idle', toldAt: T0 - 400000, turnAt: 1 }, { state: 'idle', toldAt: T0 - 1000, turnAt: 1 },
    { state: 'stuck', cause: 'silent', toldAt: 0, turnAt: 0 }, { state: 'stuck', cause: 'told', toldAt: T0 - 400000, turnAt: 1 }, { state: 'waiting', toldAt: T0 - 400000, turnAt: 1 }];
  const verdicts = [null, { kind: 'merge', commit: H, posted: 'u' }, { kind: 'fix', commit: H, posted: 'u' }];
  const answers = [null, { head: H, reviewedAt: 1, answeredAt: 2 }, { head: H, reviewedAt: 1, answeredAt: 2, limit: true }];
  const dones = [{}, { ['told-again conflict ' + H]: new Date(T0 - 400000).toISOString() }, { ['told-again conflict ' + H]: new Date(T0 - 1000).toISOString() }];
  let n = 0;
  const acted = new Set<string>();
  for (const state of states) for (const handedReason of reasons) for (const pr of prs) for (const dev of devs) for (const verdict of verdicts) for (const answer of answers) for (const done of dones) for (const ci of ['green', 'red']) for (const owesFirst of [true, false]) {
    const f = base({ task: { id: 't1', state, handedReason }, pr, dev, verdict, answer, done, ci, review: { owesFirst, running: false }, restartsLeft: true, turnEnded: true, hold: ci === 'red', devWait: 'conflict', locked: owesFirst ? ['CLAUDE.md'] : [] });
    const a = old.nextFix(f), b = nextMove(f);
    assert.deepStrictEqual(b, a, JSON.stringify(f));
    if (b) acted.add(b.row + ' ' + b.act);
    n++;
  }
  assert.ok(n > 10000);
  for (const r of ROWS.filter((x) => x.pr !== 'none' && x.id !== 'red-idle')) assert.ok([...acted].some((x) => x.startsWith(r.id + ' ')), r.id + ' never acted in the sweep');
  assert.ok(acted.has('told-again tell-again') && acted.has('told-again hand-over') && acted.has('told-again list') && acted.has('waits-on-state list'));
});

test('the table gives the same move as the older plan for a task with no PR', () => {
  let n = 0, acted = 0;
  const devs = [null, { state: 'gone' }, { state: 'idle' }, { state: 'stuck' }];
  const tries = [undefined, { boot: 'b', at: T0 - 1000 }, { boot: 'b', at: T0 - old.NO_PR_RETRY_MS }, { boot: 'other', at: T0 - 1000 }];
  for (const state of ['waiting_on_you', 'building', 'in_review']) for (const handedReason of [null, 'stalled', 'silent']) for (const dev of devs) for (const tried of tries) for (const revivesLeft of [true, false]) for (const startsOver of [true, false]) {
    const f = { task: { id: 't9', state, handedReason }, dev, tried, boot: 'b', now: T0, wait: WAIT, revivesLeft, startsOver };
    const a = old.nextNoPr(f), b = nextMove({ ...f, pr: null });
    assert.deepStrictEqual(b, a, JSON.stringify(f));
    n++;
    if (b) acted++;
  }
  assert.ok(n > 500 && acted > 0 && acted < n);
});

test('a row that was done is not done again, and no later row is tried', () => {
  const f = base({ review: { owesFirst: true, running: false } });
  const m = nextMove(f);
  assert.deepStrictEqual([m.row, m.act], ['no-first-review', 'ask-review']);
  assert.strictEqual(nextMove({ ...f, done: { [m.key]: 'x' } }), null);
});

test('the setting that runs the table is on in a new room', () => {
  const s = config.SETTINGS.find((x) => x.name === 'ruleTable');
  assert.strictEqual(s.def, true);
});

test('pr-create-refused: a refused gh pr create with a Dev that ended and no PR opens the PR, any other denial or a running Dev does not', () => {
  const at = (o?) => ({ task: { id: 't8', state: 'building' }, pr: null, dev: { state: 'idle' }, denied: { command: 'gh pr create --title x', at: 5 }, done: {}, now: T0, wait: WAIT, ...o });
  assert.deepStrictEqual(row(at()), ['pr-create-refused', 'open-pr']);
  assert.deepStrictEqual(row(at({ dev: { state: 'gone' } })), ['pr-create-refused', 'open-pr']);
  assert.deepStrictEqual(row(at({ denied: { command: 'cd x && gh pr create', at: 5 } })), ['pr-create-refused', 'open-pr']);
  assert.strictEqual(row(at({ denied: { command: 'gh pr view 3', at: 5 } })), null);
  assert.strictEqual(row(at({ denied: { command: 'echo gh pr created', at: 5 } })), null);
  assert.strictEqual(row(at({ denied: null })), null);
  assert.strictEqual(row(at({ dev: { state: 'working' } })), null);
  assert.strictEqual(row(at({ pr: { state: 'OPEN', headRefOid: H } })) === null || row(at({ pr: { state: 'OPEN', headRefOid: H } }))[0] !== 'pr-create-refused', true);
  assert.strictEqual(jamOf('pr-create-refused'), 'pr-create-refused');
});

test('red-idle: a red newest commit with an idle Dev gets one hand-over at 30 minutes and not before; a working Dev or a green pipeline gets none', () => {
  const clock = fakeClock(T0);
  const red = (o?) => base({ ci: 'red', verdict: null, task: { id: 't1', state: 'changes_requested', handedReason: null }, redSince: T0, dev: { state: 'idle', cause: null, toldAt: 0, turnAt: 0, since: T0 }, ...o });
  assert.strictEqual(LIMITS.redIdleMs, 30 * 60 * 1000);
  clock.advance(LIMITS.redIdleMs - 1);
  assert.strictEqual(row(red({ now: clock.now() })), null, 'one millisecond before the limit');
  clock.advance(1);
  const m = nextMove(red({ now: clock.now() }));
  assert.deepStrictEqual([m.row, m.act, jamOf(m.row)], ['red-idle', 'red-idle', 'dev-idle']);
  assert.ok(m.key.endsWith(H) && m.why.includes('aaaaaaa'));
  assert.strictEqual(nextMove(red({ now: clock.now(), done: { [m.key]: 'x' } })), null, 'once for each PR and head');
  assert.strictEqual(row(red({ now: clock.now(), dev: { state: 'stuck', since: T0 } })), null, 'a working Dev');
  assert.strictEqual(row(red({ now: clock.now(), dev: { state: 'idle', toldAt: 0, turnAt: 0, since: clock.now() - 1000 } })), null, 'a Dev idle for a second');
  assert.strictEqual(row(red({ now: clock.now(), ci: 'green' })), null, 'a green pipeline');
  assert.strictEqual(row(red({ now: clock.now(), redSince: clock.now() - 1000 })), null, 'red for a second');
});
