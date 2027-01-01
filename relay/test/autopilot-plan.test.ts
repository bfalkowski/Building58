// What Autopilot decides for one PR, and which ticket it starts next (relay/autopilot-plan.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import { forPr, ciOf, nextTicket, heldBack, whyNoneAllowed, renewal, skippedWhy } from '../autopilot-plan.ts';
import * as plan from '../autopilot-plan.ts';

const HEAD = 'a'.repeat(40);
const green = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (extra?) => Object.assign({ state: 'OPEN', headRefOid: HEAD, mergeStateStatus: 'CLEAN', statusCheckRollup: green }, extra);
const FILES = ['relay/x.js'];
const merge = { kind: 'merge', commit: HEAD, posted: true };
const act = (p, v, rounds, max, files?) => forPr(p, files === undefined ? FILES : files, v, rounds, max).act;

test('a reviewed, green, clean PR merges', () => {
  assert.strictEqual(act(pr(), merge, 1, 2), 'merge');
  assert.strictEqual(act(pr({ mergeStateStatus: 'BEHIND' }), merge, 1, 2), 'update', 'GitHub reports BEHIND only when main requires an up to date branch');
});
test('it waits for a review, for the post, and for CI', () => {
  assert.strictEqual(act(pr(), null, 0, 2), 'wait');
  assert.strictEqual(act(pr(), { ...merge, posted: false }, 1, 2), 'wait', 'a verdict counts only once its review is on the PR');
  assert.strictEqual(act(pr({ statusCheckRollup: [] }), merge, 1, 2), 'wait');
  assert.strictEqual(act(pr({ statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] }), merge, 1, 2), 'wait');
  assert.strictEqual(act(null, merge, 1, 2), 'wait');
});
test('a merge verdict covers only the commit the reviewer read', () => {
  assert.strictEqual(act(pr({ headRefOid: 'b'.repeat(40) }), merge, 1, 2), 'wait');
});
test('fixes get one more round, then the person decides', () => {
  const fix = { kind: 'fix', commit: HEAD, posted: true };
  assert.strictEqual(act(pr(), fix, 1, 2), 'wait');
  const r = forPr(pr(), FILES, fix, 2, 2);
  assert.strictEqual(r.act, 'person');
  assert.match(r.why, /2 rounds/);
});
test('the person merges CLAUDE.md and the constitution, and a failed or closed PR', () => {
  assert.strictEqual(act(pr(), merge, 1, 2, ['CLAUDE.md']), 'person');
  assert.strictEqual(act(pr(), merge, 1, 2, ['a.js', 'eslint.config.js']), 'person', 'the lint rules are the person\'s too');
  assert.strictEqual(act(pr(), merge, 1, 2, ['eslint-local.js']), 'person');
  assert.strictEqual(act(pr(), merge, 1, 2, ['a.js', 'docs/constitution.md']), 'person');
  assert.strictEqual(act(pr(), merge, 1, 2, ['docs/rules.md', 'docs/constitution.md']), 'person', 'a rename lists the old name too');
  assert.strictEqual(act(pr(), merge, 1, 2, null), 'wait', 'no list of files, no merge');
  assert.strictEqual(act(pr({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] }), merge, 1, 2), 'person');
  assert.strictEqual(act(pr({ state: 'CLOSED' }), merge, 1, 2), 'person');
});
// T-239: a code ticket leaves the wording to the grouped ticket, so its PR merges without the person.
test('a code-only PR merges while the grouped wording PR waits for the person', () => {
  const { WORDING_TICKET } = require('../autopilot-plan.ts');
  assert.strictEqual(WORDING_TICKET, 'CLAUDE.md and constitution updates');
  assert.strictEqual(act(pr(), merge, 1, 2, ['relay/autopilot.ts', 'relay/test/autopilot.test.ts', 'relay/api-routes.json']), 'merge');
  const wording = forPr(pr(), ['CLAUDE.md', 'docs/constitution.md'], merge, 1, 2);
  assert.strictEqual(wording.act, 'person');
  assert.match(wording.why, /CLAUDE\.md and docs\/constitution\.md, which only a person merges/);
});
// T-214: a PR handed to the person only for the merge says where it is, and says ready by Autopilot's own merge test.
test('a PR only a person merges says where it is, and ready only when Autopilot would merge it', () => {
  const { forReviewed, forPersonMerge, lockedOf } = require('../autopilot-plan.ts');
  const why = (p, v) => forPersonMerge(p, lockedOf(['a.js', 'CLAUDE.md']), v, forReviewed(p, v, 1, 2));
  const only = 'It changes CLAUDE.md, which only a person merges. ';
  const ready = why(pr(), merge);
  assert.deepStrictEqual(ready, { ready: HEAD, main: true, why: 'Ready for your merge: the review of aaaaaaa says merge, CI is green, and GitHub can merge it.' });
  assert.deepStrictEqual(why(pr(), null), { ready: null, main: true, why: only + 'Waiting for its review.' });
  assert.strictEqual(why(pr(), { ...merge, posted: false }).why, only + 'Waiting for its review.', 'a verdict counts once its review is posted');
  assert.strictEqual(why(pr(), { kind: 'fix', commit: HEAD, posted: true }).why, only + 'The review of aaaaaaa says fix, so its Dev fixes it first.');
  assert.deepStrictEqual(why(pr({ headRefOid: 'b'.repeat(40) }), merge), { ready: null, main: true, why: only + 'Waiting for a review of the new commits.' }, 'a push after ready');
  assert.strictEqual(why(pr({ mergeStateStatus: 'BLOCKED' }), merge).main, false, 'a short GitHub state is not a main step');
  assert.strictEqual(why(pr({ statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] }), merge).main, true, 'waiting for CI is a main step');
  assert.strictEqual(why(pr({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] }), merge).why, only + 'CI failed on the reviewed commit.');
  assert.strictEqual(why(pr({ statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] }), merge).why, only + 'Waiting for CI.');
  assert.strictEqual(why(pr({ mergeStateStatus: 'BLOCKED' }), merge).why, only + 'GitHub says the PR is blocked.');
  assert.strictEqual(why(pr({ mergeStateStatus: 'DIRTY' }), merge).why, only + 'The review of aaaaaaa says merge, but it conflicts with main.');
  const untold = { act: 'bring-back', for: 'news', why: 'There is review news its Dev was never told, and its session has ended, so Autopilot brings it back to tell it.' };
  assert.strictEqual(forPersonMerge(pr(), lockedOf(['CLAUDE.md']), merge, untold).why, only + untold.why, 'untold news is not called a conflict');
  assert.strictEqual(forPersonMerge(pr(), lockedOf(['CLAUDE.md']), merge, { act: 'bring-back', for: 'conflict', why: 'x' }).why, only + 'The review of aaaaaaa says merge, but it conflicts with main.');
  for (const [p, v] of [[pr(), merge], [pr(), null], [pr({ mergeStateStatus: 'DIRTY' }), merge], [pr({ statusCheckRollup: [] }), merge], [pr({ headRefOid: 'b'.repeat(40) }), merge]]) {
    assert.strictEqual(!!why(p, v).ready, act(p, v, 1, 2) === 'merge', 'ready exactly when Autopilot would merge a PR that changes no such file');
  }
});
test('a merged PR is done, and a conflict goes back to the Dev', () => {
  assert.strictEqual(act(pr({ state: 'MERGED' }), null, 0, 2, null), 'done');
  assert.strictEqual(act(pr({ mergeStateStatus: 'DIRTY' }), merge, 1, 2), 'conflict');
});
// T-347: a fix verdict or a conflict whose Dev is not running waited for a Dev that was not there.
test('a fix verdict or a conflict whose Dev is not running brings the Dev back', () => {
  const fix = { kind: 'fix', commit: HEAD, posted: true };
  const gone = forPr(pr(), FILES, fix, 1, 2, true);
  assert.strictEqual(gone.act, 'bring-back');
  assert.strictEqual(gone.for, 'fix');
  assert.doesNotMatch(gone.why, /is fixing/, 'no Dev is fixing anything');
  assert.match(gone.why, /not running/);
  assert.strictEqual(forPr(pr(), FILES, fix, 1, 2, false).act, 'wait', 'a running Dev is left to fix');
  const pushed = forPr(pr({ headRefOid: 'b'.repeat(40) }), FILES, fix, 1, 2, true);
  assert.strictEqual(pushed.act, 'wait', 'a Dev that pushed and ended leaves the rest to the follow-up review');
  assert.match(pushed.why, /follow-up review/);
  assert.strictEqual(forPr(pr(), FILES, fix, 2, 2, true).act, 'person', 'at the round limit the person decides, Dev or not');
  const conflict = forPr(pr({ mergeStateStatus: 'DIRTY' }), FILES, merge, 1, 2, true);
  assert.strictEqual(conflict.act, 'bring-back');
  assert.strictEqual(conflict.for, 'conflict');
  assert.strictEqual(forPr(pr(), FILES, merge, 1, 2, true).act, 'merge', 'a PR ready to merge needs no Dev');
});
test('a conflict brings the Dev back whatever review is owed (T-529)', () => {
  const fix = { kind: 'fix', commit: HEAD, posted: true };
  const dirty = pr({ headRefOid: 'b'.repeat(40), mergeStateStatus: 'DIRTY' });
  const gone = forPr(dirty, FILES, fix, 1, 2, true);
  assert.strictEqual(gone.act, 'bring-back');
  assert.strictEqual(gone.for, 'conflict');
  assert.match(gone.why, /merge main/);
  assert.doesNotMatch(gone.why, /commits after the review/);
  assert.strictEqual(forPr(dirty, FILES, fix, 1, 2, true, undefined, 'no reviewer is free').act, 'bring-back');
  assert.strictEqual(forPr(dirty, FILES, fix, 1, 2, false).act, 'conflict');
  assert.strictEqual(forPr(dirty, FILES, merge, 1, 2, true).for, 'conflict');
  assert.strictEqual(forPr({ ...dirty, mergeStateStatus: 'CLEAN' }, FILES, fix, 1, 2, true).act, 'wait', 'with no conflict the follow-up review is awaited');
});
test('the checks', () => {
  assert.strictEqual(ciOf(green), 'green');
  assert.strictEqual(ciOf([...green, { status: 'COMPLETED', conclusion: 'SKIPPED' }]), 'green');
  assert.strictEqual(ciOf([{ state: 'SUCCESS' }]), 'green', 'a status context has state, not conclusion');
  const cancelled = { status: 'COMPLETED', conclusion: 'CANCELLED' };
  const failed = { status: 'COMPLETED', conclusion: 'FAILURE' };
  assert.strictEqual(ciOf([...green, cancelled]), 'pending', 'a run GitHub cancelled waits for its rerun');
  assert.strictEqual(ciOf([cancelled]), 'pending');
  assert.strictEqual(ciOf([...green, cancelled, failed]), 'red', 'a real failure next to a cancelled run is still red');
  assert.strictEqual(ciOf([failed]), 'red');
  const bring = (rollup) => forPr(pr({ statusCheckRollup: rollup }), FILES, null, 1, 2, true).act;
  assert.notStrictEqual(bring([cancelled]), 'bring-back', 'a cancelled-only head is not brought back to its Dev');
  assert.strictEqual(bring([failed]), 'bring-back');
  assert.strictEqual(ciOf(undefined), 'pending');
});
test('the next ticket: Ready, approved, unblocked, in Board order, and only the allowed ones', () => {
  const all = [
    { id: 'T-1', status: 'ready', repo: '/r', createdBy: 'you', priority: 'normal' },
    { id: 'T-2', status: 'ready', repo: '/r', createdBy: 'you', priority: 'high', blockedBy: ['T-9'] },
    { id: 'T-3', status: 'ready', repo: '/r', createdBy: 'you', priority: 'high' },
    { id: 'T-4', status: 'ready', repo: '/r', createdBy: 'lead', approvedBy: 'none', priority: 'high' },
    { id: 'T-5', status: 'triage', repo: '/r', createdBy: 'you', priority: 'high' },
    { id: 'T-9', status: 'started', repo: '/r', createdBy: 'you' }
  ];
  const none = () => false;
  assert.strictEqual(nextTicket(all, none, null).id, 'T-3');
  assert.strictEqual(nextTicket(all, (t) => t.id === 'T-3', null).id, 'T-1');
  assert.strictEqual(nextTicket(all, none, ['T-1']).id, 'T-1');
  assert.strictEqual(nextTicket(all, none, ['T-4', 'T-5']), null);
});
test('the next ticket can come from a label in the allowed list', () => {
  const all = [
    { id: 'T-1', status: 'ready', repo: '/r', createdBy: 'you', priority: 'high' },
    { id: 'T-2', status: 'ready', repo: '/r', createdBy: 'you', priority: 'normal', labels: ['flaky', 'ci'] },
    { id: 'T-3', status: 'ready', repo: '/r', createdBy: 'you', priority: 'low', labels: ['docs'] },
    { id: 'T-4', status: 'ready', repo: '/r', createdBy: 'lead', approvedBy: 'none', priority: 'high', labels: ['flaky'] }
  ];
  const none = () => false;
  assert.strictEqual(nextTicket(all, none, ['flaky']).id, 'T-2', 'a label lets in its approved tickets, not T-1 above it');
  assert.strictEqual(nextTicket(all, (t) => t.id === 'T-2', ['flaky']), null, 'an unapproved ticket stays out, label or not');
  assert.strictEqual(nextTicket(all, none, ['docs', 'T-1']).id, 'T-1', 'ids and labels together, in Board order');
  assert.strictEqual(nextTicket(all, none, ['games']), null);
});
test('it skips a ticket on hold or shaped by an open design ticket (T-204)', () => {
  const ready = (id, extra?) => Object.assign({ id, status: 'ready', repo: '/r', createdBy: 'you', priority: 'normal', rank: Number(id.slice(2)) }, extra);
  const none = () => false;
  const design = ready('T-15', { priority: 'low', shapes: ['T-7', 'T-9'] });
  const all = [ready('T-7'), ready('T-8', { mark: 'hold' }), ready('T-9'), design];
  assert.strictEqual(nextTicket(all, none, null).id, 'T-15', 'T-7 and T-9 wait for the design, T-8 is on hold');
  assert.strictEqual(nextTicket(all, none, ['T-7', 'T-8', 'T-9']), null, 'the allowed list does not get past a mark');
  assert.match(heldBack(all[0], all), /design ticket T-15/);
  assert.match(heldBack(all[1], all), /On hold/);
  assert.strictEqual(heldBack(design, all), null);
  for (const status of ['done', 'rejected']) {
    const settled = all.map((t) => (t.id === 'T-15' ? { ...t, status } : t));
    assert.strictEqual(nextTicket(settled, none, null).id, 'T-7', 'a design ticket that is ' + status + ' frees what it shapes');
  }
  const started = all.map((t) => (t.id === 'T-15' ? { ...t, status: 'started' } : t));
  assert.strictEqual(nextTicket(started, none, null), null, 'a design ticket being built still holds what it shapes');
  const cleared = all.map((t) => (t.id === 'T-8' ? { ...t, mark: null } : t));
  assert.strictEqual(nextTicket(cleared, none, ['T-8']).id, 'T-8', 'clearing the mark lets it start');
});
test('with an allowed list and nothing to start, the idle note names why each allowed ticket waits (T-291)', () => {
  const ready = (id, extra?) => Object.assign({ id, status: 'ready', repo: '/r', createdBy: 'you', priority: 'normal', rank: Number(id.slice(2)) }, extra);
  const none = () => false;
  const all = [
    ready('T-1', { status: 'done' }),
    ready('T-2', { status: 'started' }),
    ready('T-3', { status: 'triage' }),
    ready('T-4', { createdBy: 'lead', approvedBy: 'none' }),
    ready('T-5', { blockedBy: ['T-2'] }),
    ready('T-6', { mark: 'hold' }),
    ready('T-8'),
    ready('T-9', { status: 'triage', shapes: ['T-8'] }),
    ready('T-10', { repo: null })
  ];
  const only = ['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6', 'T-7', 'T-8', 'T-10'];
  assert.strictEqual(nextTicket(all, none, only), null);
  assert.strictEqual(whyNoneAllowed(all, none, only), 'No ticket you allowed can start. T-3: In Triage. T-4: Not approved by you. T-5: Waiting for T-2. T-6: On hold. T-8: Waiting on design ticket T-9, which shapes it. T-10: No repo.');
  assert.strictEqual(whyNoneAllowed(all, none, ['T-1', 'T-2']), 'Every ticket you allowed is started or done.');
  assert.strictEqual(whyNoneAllowed(all, (t) => t.id === 'T-8', ['T-1', 'T-8']), 'Every ticket you allowed is started or done.', 'a ticket with a task counts as started');
  const rejected = ready('T-11', { status: 'rejected' });
  assert.strictEqual(whyNoneAllowed([rejected], none, ['T-11']), 'No ticket you allowed can start. T-11: Rejected.', 'a rejected ticket is not started or done');
  assert.strictEqual(whyNoneAllowed([...all, rejected], none, ['T-1', 'T-11']), 'No ticket you allowed can start. T-11: Rejected.');
  assert.strictEqual(whyNoneAllowed(all, none, ['T-99', 'games']), 'No ticket on the Board has an id or label you allowed.');
  assert.strictEqual(whyNoneAllowed([ready('T-5', { labels: ['flaky'], mark: 'hold' })], none, ['flaky']), 'No ticket you allowed can start. T-5: On hold.', 'a label counts too');
});

const planOf = require('../autopilot-plan.ts');
const asked = { known: true, sameHead: false, dropped: false, mergedMain: true, mainMerges: 0, asks: 1, cap: 4 };
test('a Dev who merged main, and whose PR conflicts again because main moved, is asked again and not counted as failing (T-419)', () => {
  const step = planOf.conflictStep(asked);
  assert.strictEqual(step.act, 'ask');
  assert.strictEqual(step.asks, 1, 'the failed-ask count starts over');
  assert.strictEqual(step.merges, 1);
  assert.strictEqual(step.moved, true);
});
test('a turn that ends with no new merge of main counts as a failed ask, and the second one goes to the person (T-419)', () => {
  const stay = { known: true, sameHead: true, dropped: true, mergedMain: false, mainMerges: 0, asks: 1, cap: 4 };
  assert.deepStrictEqual(planOf.conflictStep({ ...stay, dropped: false }), { act: 'wait' });
  assert.strictEqual(planOf.conflictStep(stay).asks, 2);
  assert.deepStrictEqual(planOf.conflictStep({ ...stay, asks: 2 }), { act: 'person', reason: 'conflict-dropped' });
  const other = planOf.conflictStep({ ...asked, mergedMain: false, mainMerges: 3 });
  assert.strictEqual(other.merges, 0, 'a push that is not a merge of main breaks the run of merges');
});
test('a task handed over for a reason is not handed over again at the same PR head and the same main (1432)', () => {
  const last = { reason: 'conflict-dropped', head: 'aaa', main: 'm1' };
  assert.strictEqual(planOf.handedAgain(last, { ...last }), true);
  assert.strictEqual(planOf.handedAgain(last, { ...last, head: 'bbb' }), false, 'a new PR head is new information');
  assert.strictEqual(planOf.handedAgain(last, { ...last, main: 'm2' }), false, 'a new main is new information');
  assert.strictEqual(planOf.handedAgain(last, { ...last, reason: 'ci-red' }), false, 'another reason is a new hand-over');
  assert.strictEqual(planOf.handedAgain(null, last), false, 'the first hand-over always happens');
  assert.strictEqual(planOf.handedAgain({ ...last, main: null }, { ...last, main: null }), false, 'without main sha nothing is known to be the same');
});
test('after the cap of merges in a row that each conflicted again, the reason says main kept moving (T-419)', () => {
  assert.strictEqual(planOf.conflictStep({ ...asked, mainMerges: 2 }).act, 'ask');
  const last = planOf.conflictStep({ ...asked, mainMerges: 3 });
  assert.deepStrictEqual(last, { act: 'person', reason: 'main-kept-moving', merges: 4 });
  assert.match(require('../autopilot-runs.ts').REASONS['main-kept-moving'], /main kept moving/);
});
test('two ready PRs that touch docs/openapi.json merge one at a time, each after its Dev merged main (T-419)', () => {
  const touches = planOf.touchesApi(['a.txt', 'docs/openapi.json']);
  assert.strictEqual(touches, true);
  assert.strictEqual(planOf.touchesApi(['a.txt']), false);
  const base = { touches, seen: 0, seq: 0, asked: null, head: 'h1', turn: null, me: '#8' };
  assert.deepStrictEqual(planOf.apiTurn(base), { act: 'merge' }, 'the first merges at once');
  const after = { ...base, seq: 1 };
  assert.deepStrictEqual(planOf.apiTurn(after), { act: 'ask-main' }, 'once one merged, the next Dev is asked first');
  assert.strictEqual(planOf.apiTurn({ ...after, asked: { seq: 1, head: 'h1' } }).act, 'wait', 'it does not merge before the Dev pushes');
  assert.strictEqual(planOf.apiTurn({ ...after, turn: '#9' }).act, 'wait', 'a third PR waits its turn');
  assert.deepStrictEqual(planOf.apiTurn({ ...after, asked: { seq: 1, head: 'h1' }, head: 'h2' }), { act: 'merge', caught: true });
  assert.deepStrictEqual(planOf.apiTurn({ ...after, touches: false }), { act: 'merge' }, 'a PR with no API file is not held');
});
test('a card moved back after main kept moving starts the count of merges of main over (T-419)', () => {
  const rec = planOf.clearConflictCount({ mainMerges: 4, conflictAsks: 2 });
  assert.deepStrictEqual(rec, { mainMerges: 0, conflictAsks: 1 });
  assert.strictEqual(planOf.conflictStep({ ...asked, mainMerges: rec.mainMerges }).act, 'ask', 'the next merge of main is the first, not a hand-over');
});

test('level 6: with Exhibit read, a merge also needs meets_policy at the head', () => {
  const at = (ex) => forPr(pr(), FILES, merge, 1, 2, false, ex);
  const short = HEAD.slice(0, 7);
  assert.strictEqual(at(undefined).act, 'merge', 'the switch off reads nothing and changes nothing');
  assert.strictEqual(at({ verdict: 'meets_policy', commit: short }).act, 'merge');
  assert.match(at({ verdict: 'meets_policy', commit: short }).why, /meets_policy/);
  assert.strictEqual(at(null).act, 'wait', 'no summary comment yet');
  assert.strictEqual(at({ failed: 'gh could not list the PR\'s comments' }).act, 'wait');
  assert.strictEqual(at({ verdict: 'meets_policy', commit: 'bbbbbbb' }).act, 'wait', 'a summary for an older commit');
  for (const verdict of ['needs_person', 'error']) {
    const d = at({ verdict, commit: short });
    assert.deepStrictEqual([d.act, d.reason], ['person', 'exhibit']);
  }
  assert.strictEqual(forPr(pr({ statusCheckRollup: [] }), FILES, merge, 1, 2, false, null).why, 'Waiting for CI.', 'CI is asked first');
});

test('level 6: inconclusive waits for the next night, then goes to the person; needs_person goes at once', () => {
  const at = (ex) => forPr(pr(), FILES, merge, 1, 2, false, ex);
  const short = HEAD.slice(0, 7);
  const { waitsForExhibit, inconclusiveNights } = require('../autopilot-plan.ts');
  const first = at({ verdict: 'inconclusive', commit: short, nights: 1 });
  assert.deepStrictEqual([first.act, first.cond], ['wait', 'exhibit']);
  assert.match(first.why, /next nightly run/);
  assert.strictEqual(waitsForExhibit(first.why), true);
  const second = at({ verdict: 'inconclusive', commit: short, nights: 2 });
  assert.deepStrictEqual([second.act, second.reason], ['person', 'exhibit']);
  assert.strictEqual(waitsForExhibit(second.why), false);
  assert.strictEqual(at({ verdict: 'inconclusive', commit: short }).act, 'person', 'no count means no safe wait');
  assert.strictEqual(at({ verdict: 'needs_person', commit: short, nights: 1 }).act, 'person');
  const rec: any = {};
  const day1 = inconclusiveNights(rec, { verdict: 'inconclusive', commit: short }, '2026-12-25');
  assert.deepStrictEqual([day1.exhibit.nights, day1.fresh], [1, true]);
  assert.strictEqual(inconclusiveNights(rec, { verdict: 'inconclusive', commit: short }, '2026-12-25').exhibit.nights, 1, 'the same day counts once');
  assert.strictEqual(inconclusiveNights(rec, { verdict: 'inconclusive', commit: short }, '2026-12-26').exhibit.nights, 2);
  const timed: any = {};
  const run = (ranAt, day) => inconclusiveNights(timed, { verdict: 'inconclusive', commit: short, ranAt }, day).exhibit.nights;
  assert.deepStrictEqual([run('t1', 'd1'), run('t1', 'd2'), run('t2', 'd3')], [1, 1, 2], 'the same stored run read on two days is one night');
  assert.strictEqual(inconclusiveNights(rec, { verdict: 'inconclusive', commit: 'bbbbbbb' }, '2026-12-27').exhibit.nights, 1, 'a new head starts over');
  assert.strictEqual(inconclusiveNights(rec, { verdict: 'needs_person', commit: short }, '2026-12-28').exhibit.nights, undefined);
});

test('level 6: the waits for the nightly run are named, and a failed read or a hand-over is not one', () => {
  const at = (ex) => forPr(pr(), FILES, merge, 1, 2, false, ex);
  const short = HEAD.slice(0, 7);
  const { waitsForExhibit } = require('../autopilot-plan.ts');
  assert.strictEqual(waitsForExhibit(at(null).why), true, 'no verdict stored yet');
  assert.strictEqual(waitsForExhibit(at({ verdict: 'meets_policy', commit: 'bbbbbbb' }).why), true, 'a verdict for an older head');
  assert.strictEqual(waitsForExhibit(at({ failed: 'gh could not read the stored exhibit' }).why), false, 'a read that failed is a stall to hand over');
  assert.strictEqual(waitsForExhibit(at({ verdict: 'needs_person', commit: short }).why), false);
  assert.strictEqual(waitsForExhibit('Waiting for the review.'), false);
  assert.strictEqual(waitsForExhibit(undefined), false);
});

const NONE = 'it is out of automatic reviews';
const NEXT = 'out of automatic reviews: start one with Get a review, or merge or close it.';
const fixed = { kind: 'fix', commit: HEAD, posted: true };
test('when no review can start, a fix verdict goes to the person at once, never to a wait', () => {
  const after = pr({ headRefOid: 'b'.repeat(40) });
  const d = forPr(after, FILES, fixed, 1, 5, false, undefined, NONE);
  assert.deepStrictEqual([d.act, d.reason], ['person', 'rounds']);
  assert.ok(d.why.includes(NEXT), d.why);
  assert.strictEqual(forPr(pr(), FILES, fixed, 1, 5, false, undefined, '').act, 'wait', 'a review that can start is waited for');
  assert.strictEqual(forPr(pr(), FILES, fixed, 1, 5, true, undefined, NONE).act, 'bring-back', 'a Dev that is gone still fixes first');
  assert.strictEqual(forPr(after, FILES, fixed, 1, 5, true, undefined, NONE).reason, 'rounds');
});
test('commits after a merge verdict go to the person at once when no review can start', () => {
  const d = forPr(pr({ headRefOid: 'b'.repeat(40) }), FILES, merge, 1, 5, false, undefined, NONE);
  assert.deepStrictEqual([d.act, d.reason], ['person', 'rounds']);
  assert.strictEqual(forPr(pr({ headRefOid: 'b'.repeat(40) }), FILES, merge, 1, 5, false, undefined, '').act, 'wait');
});

test('a conflicting PR with no review yet asks its Dev to merge main, since no review starts on a conflict (T-529)', () => {
  const dirty = pr({ mergeStateStatus: 'DIRTY' });
  const gone = forPr(dirty, FILES, null, 0, 3, true);
  assert.strictEqual(gone.act, 'bring-back');
  assert.strictEqual(gone.for, 'conflict');
  assert.match(gone.why, /no review starts until it is merged/);
  assert.strictEqual(forPr(dirty, FILES, null, 0, 3, false).act, 'conflict');
  assert.strictEqual(forPr(pr(), FILES, null, 0, 3, true).why, 'Waiting for the review.', 'with no conflict the first review is awaited');
});

test('a merge pulls into the relay folder only when the merged PR is in the relay\'s own repo', () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulls-relay-'));
  const relayDir = path.join(dir, 'relay'), project = path.join(dir, 'project'), link = path.join(dir, 'link');
  fs.mkdirSync(relayDir); fs.mkdirSync(project); fs.symlinkSync(relayDir, link);
  const { pullsRelay } = require('../autopilot-plan.ts');
  assert.strictEqual(pullsRelay(relayDir, relayDir), true);
  assert.strictEqual(pullsRelay(link, relayDir), true, 'a link to the same folder is the same repo');
  assert.strictEqual(pullsRelay(project, relayDir), false, 'a project repo leaves the relay folder alone');
  assert.strictEqual(pullsRelay(null, relayDir), false);
});

test('a merge pulls into the relay folder when the task is in another clone of the relay\'s GitHub repo, on the relay\'s branch', () => {
  const os = require('os'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulls-relay-clone-'));
  const clone = (name, url) => { const d = path.join(dir, name); execFileSync('git', ['init', '-q', d]); execFileSync('git', ['remote', 'add', 'origin', url], { cwd: d }); return d; };
  const relayDir = clone('relay', 'https://github.com/Owner/Room.git'), other = clone('other', 'git@github.com:owner/room.git');
  const elsewhere = clone('elsewhere', 'https://github.com/owner/project.git'), bare = path.join(dir, 'bare'); fs.mkdirSync(bare);
  const { pullsRelay } = require('../autopilot-plan.ts');
  assert.strictEqual(pullsRelay(other, relayDir, 'main', 'main'), true, 'a separate clone of the same GitHub repo');
  assert.strictEqual(pullsRelay(other, relayDir, undefined, 'main'), true, 'no recorded base means main');
  assert.strictEqual(pullsRelay(other, relayDir, 'release', 'main'), false, 'a merge on another branch is not main');
  assert.strictEqual(pullsRelay(elsewhere, relayDir, 'main', 'main'), false, 'another GitHub repo');
  assert.strictEqual(pullsRelay(bare, relayDir, 'main', 'main'), false, 'a folder with no remote');
});

// 812: PRs 794 and 803 failed CI on a red main while their Dev's session had ended. With no review, Autopilot waited, and with a merge verdict it
// handed over, so the Lead brought each Dev back by hand ("Dev idle" jams).
test('red CI on a PR whose Dev is not running brings the Dev back to fix it', () => {
  const red = [{ name: 'browser', status: 'COMPLETED', conclusion: 'FAILURE' }];
  const unreviewed = forPr(pr({ statusCheckRollup: red }), FILES, null, 0, 2, true);
  assert.strictEqual(unreviewed.act, 'bring-back');
  assert.strictEqual(unreviewed.for, 'red');
  assert.match(unreviewed.why, /not running/);
  assert.strictEqual(forPr(pr({ statusCheckRollup: red }), FILES, null, 0, 2, false).act, 'wait', 'a running Dev is told by the pipeline watch');
  const reviewed = forPr(pr({ statusCheckRollup: red }), FILES, merge, 1, 2, true);
  assert.strictEqual(reviewed.act, 'bring-back');
  assert.strictEqual(reviewed.for, 'red');
  assert.strictEqual(forPr(pr({ statusCheckRollup: red }), FILES, merge, 1, 2, false).act, 'person', 'a running Dev keeps the old hand over');
});
test('a stale verdict with a red head brings a gone Dev back, since the red gate holds the follow-up review', () => {
  const red = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
  const moved = pr({ headRefOid: 'b'.repeat(40), statusCheckRollup: red });
  const fix = { kind: 'fix', commit: HEAD, posted: true };
  for (const verdict of [merge, fix]) {
    const gone = forPr(moved, FILES, verdict, 1, 5, true);
    assert.strictEqual(gone.act, 'bring-back');
    assert.strictEqual(gone.for, 'red');
    assert.strictEqual(forPr(moved, FILES, verdict, 1, 5, false).act, 'wait', 'a running Dev is left to fix it');
    assert.strictEqual(forPr({ ...moved, statusCheckRollup: green }, FILES, verdict, 1, 5, true).act, 'wait', 'with green CI the follow-up review is awaited');
  }
});

test('no check for 15 minutes leads to one reopen, then Needs you', () => {
  const { noCheckStep } = require('../autopilot-plan.ts');
  const bare = pr({ statusCheckRollup: [] }), min = 60000, t0 = 1000 * min;
  const at = (rec, m, p = bare) => noCheckStep({ pr: p, rec, now: t0 + m * min });
  let r = at({}, 0);
  assert.strictEqual(r.act, 'wait');
  assert.strictEqual(at(r.track, 15).act, 'wait');
  r = at(r.track, 16);
  assert.strictEqual(r.act, 'reopen');
  assert.strictEqual(r.track.noCheckSince, t0 + 16 * min, 'the count starts again at the reopen');
  assert.strictEqual(at(r.track, 17).act, 'wait', 'reopened one minute ago waits');
  assert.strictEqual(at(r.track, 31).act, 'wait');
  const p = at(r.track, 32);
  assert.strictEqual(p.act, 'person');
  assert.strictEqual(p.reason, 'no-ci');
});
test('the no check count restarts on a new head and clears when checks, a draft or a close appear', () => {
  const { noCheckStep } = require('../autopilot-plan.ts');
  const min = 60000, now = 1000 * min;
  const rec = { noCheckHead: HEAD, noCheckSince: now - 60 * min, reopenedHead: HEAD };
  const moved = noCheckStep({ pr: pr({ statusCheckRollup: [], headRefOid: 'b'.repeat(40) }), rec, now });
  assert.strictEqual(moved.act, 'wait');
  assert.strictEqual(moved.track.noCheckSince, now);
  assert.strictEqual(moved.track.reopenedHead, null);
  for (const p of [pr(), pr({ statusCheckRollup: [], isDraft: true }), pr({ statusCheckRollup: [], state: 'CLOSED' }), null]) {
    const r = noCheckStep({ pr: p, rec, now });
    assert.strictEqual(r.act, 'wait');
    assert.strictEqual(r.track.noCheckSince, null);
  }
});

test('a conflict names the task\'s base, and main when the base is not given', () => {
  const dirty = pr({ mergeStateStatus: 'DIRTY' });
  const gone = forPr(dirty, FILES, null, 0, 3, true, undefined, '', 'develop');
  assert.match(gone.why, /conflicts with develop, so no review starts until it is merged, but its Dev is not running, so Autopilot brings it back to merge develop\./);
  assert.strictEqual(forPr(dirty, FILES, null, 0, 3, false, undefined, '', 'develop').why, 'It conflicts with develop, so no review starts until it is merged.');
  assert.match(forPr(dirty, FILES, null, 0, 3, true).why, /conflicts with main.*merge main\./);
  assert.strictEqual(plan.baseOf({ base: 'develop' }), 'develop');
  assert.strictEqual(plan.baseOf({}), 'main');
  const turn = { touches: true, seen: 1, seq: 2, asked: null, head: 'h', turn: '9', me: '7' };
  assert.match(plan.apiTurn(Object.assign({ base: 'develop' }, turn)).why, /PR 9 merges develop first, so develop holds still/);
  assert.match(plan.apiTurn({ touches: true, seen: 1, seq: 2, asked: { seq: 2, head: 'h' }, head: 'h', turn: '7', me: '7', base: 'develop' }).why, /asked to merge develop before it merges/);
});

test('an empty or short PR description stops a merge, and a person can still merge it', () => {
  const long = 'x'.repeat(plan.MIN_BODY);
  assert.strictEqual(forPr(pr({ body: long }), FILES, merge, 1, 2).act, 'merge');
  assert.strictEqual(forPr(pr(), FILES, merge, 1, 2).act, 'merge', 'a PR read without its body is not held');
  for (const body of ['', '   \n', 'x'.repeat(plan.MIN_BODY - 1)]) {
    const r = forPr(pr({ body }), FILES, merge, 1, 2);
    assert.strictEqual(r.act, 'wait');
    assert.strictEqual(r.cond, 'body-empty');
    assert.match(r.why, /description is empty/);
    assert.strictEqual(plan.forReviewed(pr({ body }), merge, 1, 2, false).act, 'merge');
  }
});
test('a low ticket approved over 14 days ago waits for a fresh yes (T-1737)', () => {
  const NOW = Date.parse('2026-12-17T12:00:00Z');
  const ago = (days) => new Date(NOW - days * 86400000).toISOString();
  const ready = (id, priority, days, extra?) => Object.assign({ id, status: 'ready', repo: '/r', createdBy: 'you', approvedBy: 'you', priority, createdAt: ago(60), approvedAt: ago(days) }, extra);
  const none = () => false;
  const start = (t) => nextTicket([t], none, null, undefined, NOW);
  assert.strictEqual(start(ready('T-1', 'low', 15)), null, 'refuse: 15 days old');
  assert.strictEqual(start(ready('T-2', 'low', 13))?.id, 'T-2', 'allow: 13 days old');
  assert.strictEqual(start(ready('T-3', 'high', 30))?.id, 'T-3', 'control: high is not affected');
  assert.strictEqual(start(ready('T-4', 'normal', 30))?.id, 'T-4', 'control: normal is not affected');
  assert.strictEqual(start(ready('T-5', 'low', 15, { approvedAt: undefined, createdAt: ago(20) })), null, 'no approval date: the filing date counts');
  assert.strictEqual(start(ready('T-6', 'low', 15, { approvedAt: ago(0) }))?.id, 'T-6', 'a fresh approval lets it start');
  assert.match(heldBack(ready('T-1', 'low', 15), [], NOW), /approval is old/);
  assert.strictEqual(heldBack(ready('T-2', 'low', 13), [], NOW), null);
});

test('a stale low ticket gets a fresh approval only after the PM says start (2117 part 3)', () => {
  const NOW = Date.parse('2026-12-17T12:00:00Z');
  const ago = (days) => new Date(NOW - days * 86400000).toISOString();
  const ticket = (priority, days) => ({ id: 'T-1', status: 'ready', repo: '/r', createdBy: 'you', approvedBy: 'you', priority, createdAt: ago(60), approvedAt: ago(days) });
  const said = (answer, at = ago(0)) => ({ answer, at });
  const run = (t, advice, on = true) => renewal({ ticket: t, advice, on, now: NOW });
  assert.strictEqual(run(ticket('low', 15), said('start')).renew, true, 'allow: low, 15 days, PM says needed');
  assert.strictEqual(run(ticket('normal', 15), said('start')).renew, false, 'refuse: normal');
  assert.strictEqual(run(ticket('high', 15), said('start')).renew, false, 'refuse: high');
  assert.strictEqual(run(ticket('low', 13), said('start')).renew, false, 'refuse: under 14 days');
  assert.strictEqual(run(ticket('low', 15), said('not-needed')).renew, false, 'refuse: PM says not needed');
  assert.strictEqual(run(ticket('low', 15), null).renew, false, 'refuse: no PM answer');
  assert.strictEqual(run(ticket('low', 15), said('start', ago(20))).renew, false, 'refuse: the answer is older than the approval');
  assert.strictEqual(run(ticket('low', 15), said('start'), false).renew, false, 'refuse: setting off');
});

test('news for a Dev that is not running brings it back from any wait, and never from a hand-over (ticket 1736)', () => {
  const pending = pr({ statusCheckRollup: [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: null }] });
  const waits = forPr(pending, FILES, merge, 1, 3, true);
  assert.strictEqual(waits.act, 'wait', 'CI is still running');
  const back = plan.newsBack(waits, { devGone: true, news: true });
  assert.strictEqual(back.act, 'bring-back');
  assert.strictEqual(back.for, 'news');
  assert.strictEqual(back.cond, waits.cond);
  assert.strictEqual(plan.newsBack(waits, { devGone: false, news: true }), waits, 'a running Dev hears it itself');
  assert.strictEqual(plan.newsBack(waits, { devGone: true, news: false }), waits, 'no news, nothing to tell');
  const atLimit = forPr(pr(), FILES, { kind: 'fix', commit: HEAD, posted: true }, 3, 3, true, undefined, null);
  assert.strictEqual(atLimit.act, 'person', 'the round limit is a decision for the person');
  assert.strictEqual(plan.newsBack(atLimit, { devGone: true, news: true }), atLimit);
  const locked = forPr(pr(), ['CLAUDE.md'], merge, 1, 3, true);
  assert.strictEqual(plan.newsBack(locked, { devGone: true, news: true }), locked, 'a protected file stays with the person');
  const body = { act: 'wait', cond: 'body-empty', why: 'x' };
  assert.strictEqual(plan.newsBack(body, { devGone: true, news: true }), body, 'the empty description is told to a Dev by tellEmptyBody');
});

test('waitFrom reads the hand-over reason and time from the PR record, else from the run entry, else nothing', () => {
  const rec = { handedOverAt: '2026-12-21T10:00:00.000Z' };
  assert.deepStrictEqual(plan.waitFrom(rec, 'rounds', { handed: { reason: 'stalled', at: '2026-12-21T09:00:00.000Z' } }), { reason: 'rounds', at: Date.parse(rec.handedOverAt) });
  assert.deepStrictEqual(plan.waitFrom(undefined, null, { handed: { reason: 'stalled', at: '2026-12-21T09:00:00.000Z' } }), { reason: 'stalled', at: Date.parse('2026-12-21T09:00:00.000Z') });
  assert.deepStrictEqual(plan.waitFrom(undefined, null, { blocked: { reason: 'silent', at: '2026-12-21T08:00:00.000Z' } }), { reason: 'silent', at: Date.parse('2026-12-21T08:00:00.000Z') });
  assert.strictEqual(plan.waitFrom(rec, null, { handed: { at: '2026-12-21T09:00:00.000Z' } }), null);
  assert.strictEqual(plan.waitFrom(undefined, null, null), null);
});

test('a merge verdict on a task at changes_requested moves it to in_review; a fix verdict and a protected file do not', () => {
  const cr = { state: 'changes_requested' };
  const step = (v, files?) => forPr(pr(), files === undefined ? FILES : files, v, 1, 2);
  assert.strictEqual(plan.movesToReview(cr, step(merge)), true);
  assert.strictEqual(plan.movesToReview(cr, forPr(pr({ mergeStateStatus: 'BEHIND' }), FILES, merge, 1, 2)), true);
  assert.strictEqual(plan.movesToReview(cr, step({ ...merge, kind: 'fix' })), false);
  assert.strictEqual(plan.movesToReview(cr, step(merge, ['CLAUDE.md'])), false);
  assert.strictEqual(plan.movesToReview(cr, forPr(pr({ statusCheckRollup: [] }), FILES, merge, 1, 2)), false);
  assert.strictEqual(plan.movesToReview({ state: 'in_review' }, step(merge)), false);
});

test('a PR that deletes a test file is not handed to the person for that alone (1893)', () => {
  assert.strictEqual(act(pr(), merge, 1, 2, ['relay/x.js', 'relay/test/figures.test.ts']), 'merge');
  assert.strictEqual(act(pr(), merge, 1, 2, ['relay/test/browser/page.test.ts']), 'merge');
  assert.strictEqual(act(pr(), merge, 1, 2, ['CLAUDE.md', 'relay/test/figures.test.ts']), 'person', 'the protected files still go to the person');
});

test('a merged ticket that stays open for a missing part frees the tickets it blocks', () => {
  const mk = (blocker) => [blocker, { id: 'B', status: 'ready', repo: 'r', approvedBy: 'you', blockedBy: ['A'] }];
  const open = mk({ id: 'A', status: 'started' });
  assert.strictEqual(plan.canStart(open[1], open), false);
  const merged = mk({ id: 'A', status: 'started', codeOnMain: true });
  assert.strictEqual(plan.canStart(merged[1], merged), true);
  assert.strictEqual(plan.nextTicket(merged, () => false, null).id, 'B');
});

test('an approved, unblocked Ready ticket with no repo is named as skipped, and one with a repo is not', () => {
  const all = [
    { id: 'T-1', status: 'ready', repo: '/r', createdBy: 'you', priority: 'normal' },
    { id: 'T-2', status: 'ready', createdBy: 'relay', approvedBy: 'you', priority: 'normal' },
    { id: 'T-3', status: 'ready', createdBy: 'relay', approvedBy: 'none', priority: 'normal' },
    { id: 'T-4', status: 'ready', createdBy: 'you', priority: 'normal', blockedBy: ['T-9'] },
    { id: 'T-9', status: 'started', repo: '/r', createdBy: 'you' }
  ];
  const none = () => false;
  assert.match(skippedWhy(all, none, null), /^T-2: This ticket has no repo, so nothing can start it\.$/);
  assert.strictEqual(skippedWhy(all, (t) => t.id === 'T-2', null), '', 'a ticket with a task is not skipped');
  assert.strictEqual(skippedWhy(all, none, ['T-1']), '', 'a ticket outside the allowed list is not named');
  assert.strictEqual(skippedWhy([all[0]], none, null), '');
});
