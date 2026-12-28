// The relay mechanic's plan (relay/mechanic-plan.ts), one row at a time: each has a case it acts on and a case it leaves alone.
// Time is a number the test hands in, never a timer.
import test from 'node:test';
import assert from 'node:assert';
import { nextFix, jamOf, ROWS, answeredAt } from '../mechanic-plan.ts';

const H = 'a'.repeat(40), OLD = 'b'.repeat(40);
const T0 = 1000000, WAIT = 180000;
const facts = (o?) => Object.assign({
  task: { state: 'in_review', handedReason: null },
  pr: { state: 'OPEN', headRefOid: H, mergeStateStatus: 'CLEAN' }, ci: 'green',
  verdict: { kind: 'merge', commit: H, posted: 'https://x' }, review: { owesFirst: false, running: false },
  dev: { state: 'idle', cause: null, toldAt: 0, turnAt: 0 }, hold: false, locked: [], devWait: null, done: {}, now: T0, wait: WAIT,
}, o);
const row = (f) => { const m = nextFix(f); return m ? [m.row, m.act] : null; };

test('merged-not-done: a merged PR in review marks the task done, an open one or a task past review does not', () => {
  assert.deepStrictEqual(row(facts({ pr: { state: 'MERGED', headRefOid: H } })), ['merged-not-done', 'mark-done']);
  assert.strictEqual(row(facts({ pr: { state: 'OPEN', headRefOid: H, mergeStateStatus: 'CLEAN' } })), null);
  assert.strictEqual(row(facts({ pr: { state: 'MERGED', headRefOid: H }, task: { state: 'waiting_on_you' } })), null);
  assert.strictEqual(row(facts({ pr: { state: 'CLOSED', headRefOid: H } })), null);
});

test('no-first-review: asks when none read it and none runs, leaves it when one runs or the task is not in review', () => {
  assert.deepStrictEqual(row(facts({ review: { owesFirst: true, running: false } })), ['no-first-review', 'ask-review']);
  assert.strictEqual(row(facts({ review: { owesFirst: true, running: true } })), null);
  assert.strictEqual(row(facts({ review: { owesFirst: false, running: false } })), null);
  assert.strictEqual(row(facts({ review: { owesFirst: true, running: false }, task: { state: 'building' } })), null);
});

test('waits-on-state: a green merge review at changes_requested moves to in_review; each refusal leaves it', () => {
  const at = (o?) => facts(Object.assign({ task: { state: 'changes_requested', handedReason: null } }, o));
  assert.deepStrictEqual(row(at()), ['waits-on-state', 'to-in-review']);
  assert.strictEqual(row(at({ verdict: { kind: 'fix', commit: H, posted: 'u' } })), null);
  assert.strictEqual(row(at({ verdict: { kind: 'merge', commit: OLD, posted: 'u' } })), null);
  assert.strictEqual(row(at({ verdict: { kind: 'merge', commit: H, posted: null } })), null);
  assert.strictEqual(row(at({ ci: 'red' })), null);
  assert.strictEqual(row(at({ pr: { state: 'OPEN', headRefOid: H, mergeStateStatus: 'DIRTY' } })), null);
});

test('waits-on-state: a protected file only lists the item', () => {
  const m = nextFix(facts({ task: { state: 'changes_requested' }, locked: ['CLAUDE.md'] }));
  assert.deepStrictEqual([m.row, m.act], ['waits-on-state', 'list']);
  assert.match(m.why, /CLAUDE\.md/);
});

test('news-untold: a gone Dev is brought back, a running Dev or another hand-over reason is not', () => {
  const at = (o?) => facts(Object.assign({ task: { state: 'waiting_on_you', handedReason: 'news-untold' }, dev: { state: 'gone' } }, o));
  assert.deepStrictEqual(row(at()), ['news-untold', 'bring-back']);
  assert.deepStrictEqual(row(at({ dev: null })), ['news-untold', 'bring-back']);
  assert.strictEqual(row(at({ dev: { state: 'idle', toldAt: 0, turnAt: 0 } })), null);
  assert.strictEqual(row(at({ task: { state: 'waiting_on_you', handedReason: 'conflict-dropped' } })), null);
  assert.strictEqual(row(at({ task: { state: 'in_review', handedReason: 'news-untold' } })), null);
});

test('stalled-gone: a gone Dev with restarts left is brought back; a running Dev, no restarts left or another reason is left to the person', () => {
  const at = (o?) => facts(Object.assign({ task: { state: 'waiting_on_you', handedReason: 'stalled' }, dev: { state: 'gone' }, restartsLeft: true }, o));
  assert.deepStrictEqual(row(at()), ['stalled-gone', 'restart-dev']);
  assert.deepStrictEqual(row(at({ dev: null })), ['stalled-gone', 'restart-dev']);
  assert.strictEqual(jamOf('stalled-gone'), 'dev-idle');
  assert.strictEqual(row(at({ restartsLeft: false })), null);
  assert.strictEqual(row(at({ dev: { state: 'idle', toldAt: 0, turnAt: 0 } })), null);
  assert.strictEqual(row(at({ task: { state: 'waiting_on_you', handedReason: 'silent' } })), null);
  assert.strictEqual(row(at({ task: { state: 'in_review', handedReason: 'stalled' } })), null);
  assert.strictEqual(row(at({ done: { ['stalled-gone stalled ' + H]: 'x' } })), null);
});

test('red-hold: an idle Dev under a push hold with red CI is released; green CI, a working Dev or no hold is not', () => {
  const at = (o?) => facts(Object.assign({ hold: true, ci: 'red' }, o));
  assert.deepStrictEqual(row(at()), ['red-hold', 'lift-hold']);
  assert.strictEqual(row(at({ ci: 'green' })), null);
  assert.strictEqual(row(at({ ci: 'pending' })), null);
  assert.strictEqual(row(at({ hold: false })), null);
  assert.strictEqual(row(at({ dev: { state: 'working', toldAt: 0, turnAt: 0 } })), null);
});

test('told-again: told once with no turn after, it tells again, then hands over; a turn after, or too soon, leaves it', () => {
  const told = (o?) => facts(Object.assign({ verdict: null, devWait: 'fix', dev: { state: 'idle', cause: null, toldAt: T0 - WAIT - 1, turnAt: 0 } }, o));
  const first = nextFix(told());
  assert.deepStrictEqual([first.row, first.act], ['told-again', 'tell-again']);
  const keptAt = (ago) => new Date(T0 - ago).toISOString();
  assert.deepStrictEqual(row(told({ done: { [first.key]: keptAt(WAIT + 1) } })), ['told-again', 'hand-over']);
  assert.strictEqual(row(told({ done: { [first.key]: keptAt(10) } })), null, 'the second tell was just kept: not handed over yet')
  assert.strictEqual(row(told({ dev: { state: 'idle', toldAt: T0 - WAIT - 1, turnAt: T0 - 5 } })), null);
  assert.strictEqual(row(told({ dev: { state: 'idle', toldAt: T0 - 10, turnAt: 0 } })), null);
  assert.strictEqual(row(told({ devWait: null })), null);
  assert.strictEqual(row(told({ devWait: 'push' })), null);
  assert.strictEqual(row(told({ dev: { state: 'working', toldAt: T0 - WAIT - 1, turnAt: 0 } })), null);
});

test('told-again: a session stuck on the note is handed over without another tell; a question on screen only lists', () => {
  const told = (dev) => facts({ verdict: null, devWait: 'conflict', dev: Object.assign({ toldAt: T0 - WAIT - 1, turnAt: 0 }, dev) });
  assert.deepStrictEqual(row(told({ state: 'stuck', cause: 'told' })), ['told-again', 'hand-over']);
  assert.strictEqual(row(told({ state: 'stuck', cause: 'silent' })), null);
  assert.deepStrictEqual(row(told({ state: 'waiting' })), ['told-again', 'list']);
});

test('an action the mechanic kept for this PR, head and cause is not done twice, and a new head starts again', () => {
  const f = facts({ pr: { state: 'MERGED', headRefOid: H } });
  const m = nextFix(f);
  assert.strictEqual(nextFix(Object.assign({}, f, { done: { [m.key]: 'x' } })), null);
  assert.deepStrictEqual(row(Object.assign({}, f, { pr: { state: 'MERGED', headRefOid: OLD }, done: { [m.key]: 'x' } })), ['merged-not-done', 'mark-done']);
});

test('each row logs a counted jam kind', () => {
  for (const r of ROWS) assert.notStrictEqual(jamOf(r), 'other');
  assert.strictEqual(jamOf('red-hold'), 'push-hold-red-ci');
});

test('no-new-commit: an answer after a fix review of the same head asks for a same-commit review; each refusal leaves it', () => {
  const ans = (o?) => Object.assign({ head: H, reviewedAt: 100, limit: false, answeredAt: 200 }, o);
  const at = (o?) => facts(Object.assign({ verdict: { kind: 'fix', commit: H, posted: 'u' }, answer: ans() }, o));
  const m = nextFix(at());
  assert.deepStrictEqual([m.row, m.act, m.key], ['no-new-commit', 'ask-same-review', 'no-new-commit answer 200 ' + H]);
  assert.strictEqual(jamOf('no-new-commit'), 'no-new-commit');
  assert.ok(ROWS.includes('no-new-commit'));
  assert.strictEqual(row(at({ answer: ans({ head: OLD }) })), null, 'a new commit: the normal follow-up starts');
  assert.strictEqual(row(at({ verdict: { kind: 'fix', commit: OLD, posted: 'u' } })), null);
  assert.strictEqual(row(at({ answer: ans({ answeredAt: 50 }) })), null, 'nothing changed since the review');
  assert.strictEqual(row(at({ answer: ans({ limit: true }) })), null, 'the review limit is reached');
  assert.strictEqual(row(at({ answer: null })), null);
  assert.strictEqual(row(at({ dev: { state: 'working', toldAt: 0, turnAt: 0 } })), null);
  assert.strictEqual(row(at({ review: { owesFirst: false, running: true } })), null);
  assert.strictEqual(row(at({ done: { ['no-new-commit answer 200 ' + H]: 'x' } })), null, 'once for each head and answer');
  assert.deepStrictEqual(row(at({ answer: ans({ answeredAt: 300 }), done: { ['no-new-commit answer 200 ' + H]: 'x' } })), ['no-new-commit', 'ask-same-review']);
});

test('silent-ended: a silent Dev whose turn ended is marked idle; a turn still going, another reason or a gone session is left', () => {
  const at = (o?) => facts(Object.assign({ task: { state: 'waiting_on_you', handedReason: 'silent' }, dev: { state: 'stuck', cause: 'silent', toldAt: 0, turnAt: 0 }, turnEnded: true }, o));
  const m = nextFix(at());
  assert.deepStrictEqual([m.row, m.act], ['silent-ended', 'mark-idle']);
  assert.strictEqual(jamOf('silent-ended'), 'silent-ended');
  assert.ok(ROWS.includes('silent-ended'));
  assert.strictEqual(row(at({ turnEnded: false })), null, 'still in a turn');
  assert.strictEqual(row(at({ task: { state: 'waiting_on_you', handedReason: 'question' } })), null);
  assert.strictEqual(row(at({ task: { state: 'in_review', handedReason: 'silent' } })), null);
  assert.strictEqual(row(at({ dev: { state: 'gone' } })), null);
  assert.strictEqual(row(at({ dev: { state: 'stuck', cause: 'told', toldAt: 0, turnAt: 0 } })), null);
  assert.strictEqual(row(at({ done: { [m.key]: 'x' } })), null, 'once for each head');
});

test('no-pr-gone: a no-PR task handed over as stalled goes back when its Dev is gone and revives or an empty checkout allow it, each refusal leaves it', async () => {
  const { nextNoPr, NO_PR_RETRY_MS } = await import('../mechanic-plan.ts');
  const at = (o?) => Object.assign({ task: { state: 'waiting_on_you', handedReason: 'stalled' }, dev: null, revivesLeft: true, startsOver: false, tried: null, boot: 'b1', now: T0 }, o);
  const act = (f) => { const m = nextNoPr(f); return m ? [m.row, m.act] : null; };
  assert.deepStrictEqual(act(at()), ['no-pr-gone', 'back-to-building']);
  assert.deepStrictEqual(act(at({ dev: { state: 'gone' } })), ['no-pr-gone', 'back-to-building']);
  assert.deepStrictEqual(act(at({ revivesLeft: false, startsOver: true })), ['no-pr-gone', 'back-to-building']);
  assert.strictEqual(act(at({ dev: { state: 'idle' } })), null, 'its Dev runs');
  assert.strictEqual(act(at({ revivesLeft: false, startsOver: false })), null, 'no revives left and work in the checkout');
  assert.strictEqual(act(at({ task: { state: 'building', handedReason: 'stalled' } })), null);
  assert.strictEqual(act(at({ task: { state: 'waiting_on_you', handedReason: 'question' } })), null);
  const tried = { at: T0, boot: 'b1' };
  assert.strictEqual(act(at({ tried, now: T0 + NO_PR_RETRY_MS - 1 })), null, 'tried less than 6 hours ago');
  assert.deepStrictEqual(act(at({ tried, now: T0 + NO_PR_RETRY_MS })), ['no-pr-gone', 'back-to-building']);
  assert.deepStrictEqual(act(at({ tried, boot: 'b2' })), ['no-pr-gone', 'back-to-building'], 'after a relay restart');
  assert.strictEqual(jamOf('no-pr-gone'), 'dev-idle');
});

test('answeredAt: the later of the description edit and the Dev\'s marked replies; a reply of someone else or with no mark counts for nothing', () => {
  const MARK = '<!-- office:dev -->';
  const mine = (at, body = MARK + '\nDone.') => ({ self: true, body, at });
  assert.strictEqual(answeredAt(0, [], MARK), 0, 'no edit and no reply');
  assert.strictEqual(answeredAt(100, [], MARK), 100, 'a description edit alone');
  assert.strictEqual(answeredAt(100, [mine(300)], MARK), 300, 'a later reply wins');
  assert.strictEqual(answeredAt(500, [mine(300)], MARK), 500, 'an earlier reply does not');
  assert.strictEqual(answeredAt(100, [{ self: false, body: MARK, at: 900 }, mine(900, 'no mark')], MARK), 100, 'not the room\'s, or not marked');
  assert.strictEqual(answeredAt(undefined, undefined, MARK), 0);
});
