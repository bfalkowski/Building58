// Who owes the next move on an open task PR (relay/pr-watch-plan.ts), one row at a time.
import test from 'node:test';
import assert from 'node:assert';
import { nextMove, lateness, lineOf, track, keyOf, lateKeyOf, kept, ciKept, byBranch } from '../pr-watch-plan.ts';

const H = 'a'.repeat(40), OLD = 'b'.repeat(40);
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const RUNNING = [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '' }];
// An open PR at H, green and clean, its Dev idle, reviewed at H with a posted merge verdict.
const base = (o?) => Object.assign({
  pr: { state: 'OPEN', headRefOid: H, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN },
  task: { state: 'in_review', autopilot: false }, dev: { state: 'idle' }, unpushed: null,
  review: { head: H, running: false }, verdict: { kind: 'merge', commit: H, posted: 'https://x' }, files: ['a.txt'], leadMerges: true,
}, o);
const pr = (o) => Object.assign({}, base().pr, o);
const pick = (m) => [m.owner, m.cause, m.act];

test('no review of the current head: it asks for one', () => {
  assert.deepStrictEqual(pick(nextMove(base({ review: { head: OLD, running: false }, verdict: { kind: 'fix', commit: OLD, posted: 'u' } }))), ['reviewer', 'review', 'review']);
});

test('a PR the relay has no review record of still gets one', () => {
  assert.deepStrictEqual(pick(nextMove(base({ review: null, verdict: null }))), ['reviewer', 'review', 'review']);
});

test('past the review limit, off, failed or already waiting, it asks for none', () => {
  const at = (review) => pick(nextMove(base({ review, verdict: null })));
  assert.deepStrictEqual(at({ head: OLD, waits: true }), ['you', 'review', null]);
  assert.deepStrictEqual(at({ head: OLD, failed: true }), ['you', 'review', null]);
  assert.deepStrictEqual(at({ head: null, off: true }), ['you', 'review', null]);
  assert.deepStrictEqual(at({ head: OLD, held: true }), ['reviewer', 'review', null]);
  assert.deepStrictEqual(at({ head: OLD, running: true }), ['reviewer', 'reviewing', null]);
});

test('blocking findings, a conflict and a failed check go to the Dev', () => {
  assert.deepStrictEqual(pick(nextMove(base({ verdict: { kind: 'fix', commit: H, posted: 'u' } }))), ['Dev', 'fix', 'tell-dev']);
  assert.deepStrictEqual(pick(nextMove(base({ pr: pr({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }) }))), ['Dev', 'conflict', 'tell-dev']);
  assert.deepStrictEqual(pick(nextMove(base({ pr: pr({ statusCheckRollup: RED }) }))), ['Dev', 'red', 'tell-dev']);
});

test('with its Dev gone, nobody can be told, so it is the person\'s', () => {
  assert.deepStrictEqual(pick(nextMove(base({ dev: null, verdict: { kind: 'fix', commit: H, posted: 'u' } }))), ['you', 'fix', null]);
});

test('a Dev at work, at a question or stuck is not told again', () => {
  const fix = { kind: 'fix', commit: H, posted: 'u' };
  assert.deepStrictEqual(pick(nextMove(base({ verdict: fix, dev: { state: 'working' } }))), ['Dev', 'working', null]);
  assert.deepStrictEqual(pick(nextMove(base({ verdict: fix, dev: { state: 'waiting' } }))), ['you', 'question', null]);
  assert.deepStrictEqual(pick(nextMove(base({ verdict: fix, dev: { state: 'stuck', cause: 'told' } }))), ['you', 'stuck', null]);
});

test('commits the PR does not have, with the Dev idle: it tells the Dev to push, before any review', () => {
  assert.deepStrictEqual(pick(nextMove(base({ unpushed: 2, review: null, verdict: null }))), ['Dev', 'push', 'tell-dev']);
  assert.deepStrictEqual(pick(nextMove(base({ unpushed: 2, dev: { state: 'working' } }))), ['Dev', 'working', null], 'a Dev at work may still push');
  assert.deepStrictEqual(pick(nextMove(base({ unpushed: 1, dev: null }))), ['you', 'push', null]);
});

test('a red PR that changes the PM brief is the Dev\'s to fix like any other', () => {
  const red = (files) => pick(nextMove(base({ pr: pr({ statusCheckRollup: RED }), files })));
  assert.deepStrictEqual(red(['relay/pm-brief.ts']), ['Dev', 'red', 'tell-dev']);
});

test('reviewed at the head, green and clean: it tells the Lead', () => {
  assert.deepStrictEqual(pick(nextMove(base())), ['Lead', 'ready', 'tell-lead']);
  assert.deepStrictEqual(pick(nextMove(base({ leadMerges: false }))), ['you', 'ready', 'tell-lead'], 'with no Lead that may merge, it waits on you, and a Lead is still told');
  assert.deepStrictEqual(pick(nextMove(base({ pr: pr({ mergeStateStatus: 'BEHIND' }) }))), ['Lead', 'ready', 'tell-lead'], 'behind main still merges');
});

test('one in the relay\'s own repo that changes the room\'s setup waits on you, not the Lead (relay/setup-files.ts)', () => {
  const m = nextMove(base({ files: ['package.json'], own: true }));
  assert.deepStrictEqual(pick(m), ['you', 'protected', null]);
  assert.match(m.why, /package\.json, which only you merge/);
  assert.deepStrictEqual(pick(nextMove(base({ files: ['package.json'], own: false }))), ['Lead', 'ready', 'tell-lead'], 'in another repo the Lead may merge it');
  assert.deepStrictEqual(pick(nextMove(base({ files: ['office/app.js'], own: true }))), ['Lead', 'ready', 'tell-lead'], 'the rest of the relay\'s code the Lead may merge');
});

test('one that changes the constitution or CLAUDE.md waits on you', () => {
  const m = nextMove(base({ files: ['a.txt', 'docs/constitution.md'] }));
  assert.deepStrictEqual(pick(m), ['you', 'protected', null]);
  assert.match(m.why, /docs\/constitution\.md/);
  assert.deepStrictEqual(pick(nextMove(base({ files: ['eslint.config.js'] }))), ['you', 'protected', null], 'and so does one that changes the lint rules');
});

test('CI running, a verdict not posted, a review with no verdict', () => {
  assert.deepStrictEqual(pick(nextMove(base({ pr: pr({ statusCheckRollup: RUNNING }) }))), ['CI', 'ci', null]);
  assert.deepStrictEqual(pick(nextMove(base({ verdict: { kind: 'merge', commit: H, posted: null } }))), ['reviewer', 'verdict', null]);
  assert.deepStrictEqual(pick(nextMove(base({ verdict: null }))), ['you', 'verdict', null]);
});

test('Waiting on you and Autopilot\'s own tasks are left alone', () => {
  assert.deepStrictEqual(pick(nextMove(base({ task: { state: 'waiting_on_you' }, review: null }))), ['you', 'waiting', null]);
  assert.deepStrictEqual(pick(nextMove(base({ task: { state: 'in_review', autopilot: true }, review: null }))), ['Autopilot', 'autopilot', null]);
});

test('an Autopilot task whose idle Dev holds unpushed commits still tells the Dev to push', () => {
  const auto = { state: 'in_review', autopilot: true };
  assert.deepStrictEqual(pick(nextMove(base({ task: auto, unpushed: 3, verdict: null, review: null }))), ['Dev', 'push', 'tell-dev']);
  assert.deepStrictEqual(pick(nextMove(base({ task: auto, unpushed: 3, dev: { state: 'gone' } }))), ['Autopilot', 'autopilot', null], 'a gone Dev is Autopilot\'s to bring back');
  assert.deepStrictEqual(pick(nextMove(base({ task: auto, unpushed: 3, dev: { state: 'working' } }))), ['Autopilot', 'autopilot', null]);
});

test('an Autopilot task with a red check and no verdict at the head tells its idle Dev', () => {
  const auto = { state: 'in_review', autopilot: true };
  const red = (o) => pick(nextMove(base(Object.assign({ task: auto, pr: pr({ statusCheckRollup: RED }), verdict: null, review: null }, o))));
  assert.deepStrictEqual(red({}), ['Dev', 'red', 'tell-dev']);
  assert.deepStrictEqual(red({ verdict: { kind: 'fix', commit: OLD, posted: 'u' } }), ['Dev', 'red', 'tell-dev'], 'a verdict on an older head is no verdict at this one');
  assert.deepStrictEqual(red({ verdict: { kind: 'merge', commit: H, posted: 'u' } }), ['Autopilot', 'autopilot', null], 'with a verdict at the head it stays with Autopilot');
  assert.deepStrictEqual(red({ dev: { state: 'gone' } }), ['Autopilot', 'autopilot', null]);
  assert.deepStrictEqual(red({ pr: pr({ statusCheckRollup: RED, mergeStateStatus: 'DIRTY' }) }), ['Autopilot', 'autopilot', null], 'Autopilot asks for the conflict itself');
});

test('a wait that Autopilot owns turns late after the set time, like any other', () => {
  const move = nextMove(base({ task: { state: 'in_review', autopilot: true }, review: null }));
  const hour = 60 * 60 * 1000;
  assert.strictEqual(lateness(move, 0, hour - 1, hour), null);
  const late = lateness(move, 0, 561 * 60 * 1000, hour);
  assert.strictEqual(late.owner, 'you');
  assert.match(late.why, /^Autopilot has owed the next move for 561 min\. Autopilot moves it\.$/);
});

test('waiting past the set time goes to the person, and the line says who and how long', () => {
  const move = nextMove(base({ verdict: { kind: 'fix', commit: H, posted: 'u' } }));
  const hour = 60 * 60 * 1000;
  assert.strictEqual(lateness(move, 0, hour - 1, hour), null);
  const late = lateness(move, 0, hour, hour);
  assert.strictEqual(late.owner, 'you');
  assert.match(late.why, /^the Dev has owed the next move for 60 min\. The review/);
  assert.strictEqual(lateness(nextMove(base({ task: { state: 'waiting_on_you' } })), 0, 10 * hour, hour), null, 'the person\'s own wait is not late');
  const line = lineOf({ owner: 'Dev', why: 'It conflicts with main.', since: 0 }, 5 * 60000);
  assert.deepStrictEqual([line.owner, line.minutes, line.words], ['Dev', 5, 'waits on the Dev for 5 min: It conflicts with main.']);
});

const EVERY = 120000;
const moveOf = (o?) => Object.assign({ owner: 'Dev', cause: 'fix', why: 'w' }, o);

test('track: a look of the same wait keeps its start, and a new head, owner or cause, or a gap of more than three looks, starts it again', () => {
  const first = track({}, moveOf(), H, 1000, EVERY);
  assert.deepStrictEqual([first.since, first.late, first.seenAt], [1000, null, 1000], 'the first look starts the wait');
  const again = track(Object.assign({}, first, { late: 'x' }), moveOf({ why: 'new words' }), H, 1000 + EVERY, EVERY);
  assert.deepStrictEqual([again.since, again.late, again.why], [1000, 'x', 'new words'], 'the same wait keeps its start and its late mark');
  const at = (move, head, now) => track(first, move, head, now, EVERY).since;
  assert.strictEqual(at(moveOf({ owner: 'CI' }), H, 2000), 2000, 'a new owner');
  assert.strictEqual(at(moveOf({ cause: 'red' }), H, 2000), 2000, 'a new cause');
  assert.strictEqual(at(moveOf(), OLD, 2000), 2000, 'a new head');
  assert.strictEqual(at(moveOf(), H, 1000 + 3 * EVERY + 60000), 1000, 'three looks and a minute is still the same wait');
  assert.strictEqual(at(moveOf(), H, 1000 + 3 * EVERY + 60001), 1000 + 3 * EVERY + 60001, 'a longer gap means the watch was off or the relay was down');
});

test('keyOf: the push key holds the commit the checkout is at, so a second push is told again; other causes key by head', () => {
  assert.strictEqual(keyOf({ cause: 'fix' }, H, { at: 'c1' }), H + ' fix');
  assert.strictEqual(keyOf({ cause: 'push' }, H, { at: 'c1' }), H + ' push c1');
  assert.notStrictEqual(keyOf({ cause: 'push' }, H, { at: 'c1' }), keyOf({ cause: 'push' }, H, { at: 'c2' }));
  assert.strictEqual(keyOf({ cause: 'push' }, H, null), H + ' push');
  assert.strictEqual(lateKeyOf({ cause: 'ci' }, H), H + ' late ci');
});

test('kept: the keys of the current head stay, those of an older head go', () => {
  const done = { [H + ' fix']: 't', [OLD + ' fix']: 't', [H + ' late fix']: 't' };
  assert.deepStrictEqual(Object.keys(kept(done, H)), [H + ' fix', H + ' late fix']);
  assert.deepStrictEqual(kept(undefined, H), {});
});

test('ciKept: a result is kept once for each head, in order, and a pending one never', () => {
  const hist = [{ type: 'ci', head: H, result: 'red' }, { type: 'pr' }];
  assert.strictEqual(ciKept([], H, 'red'), true);
  assert.strictEqual(ciKept(hist, H, 'red'), false, 'the same result again');
  assert.strictEqual(ciKept(hist, H, 'green'), true, 'a new result for the head');
  assert.strictEqual(ciKept(hist, OLD, 'red'), true, 'the same result for another head');
  assert.strictEqual(ciKept(hist, H, 'pending'), false);
  assert.strictEqual(ciKept(undefined, H, 'green'), true);
});

test('byBranch: the open PR whose head is the task\'s branch, not one on another branch, from a fork, or with no PR link', () => {
  const url = (n) => 'https://github.com/acme/widgets/pull/' + n;
  const p = (n, o?) => Object.assign({ url: url(n), headRefName: 'mine', isCrossRepository: false }, o);
  assert.strictEqual(byBranch([p(7)], 'mine').url, url(7));
  assert.strictEqual(byBranch([p(8, { headRefName: 'other' }), p(9, { isCrossRepository: true }), p(10, { url: 'https://example.com/x' })], 'mine'), null);
  assert.strictEqual(byBranch([p(9, { isCrossRepository: true }), p(7)], 'mine').url, url(7), 'a fork before it does not hide it');
  assert.strictEqual(byBranch(undefined, 'mine'), null);
});
