// A merge verdict must answer each acceptance criterion of the ticket (ticket 2162): the plan function that refuses one that does not
// (relay/autopilot-plan.ts), the ask in the brief (office/reviews.js), and the path of a refused review.
import test from 'node:test';
import assert from 'node:assert';
import { whyNotReview, criteriaListOf } from '../autopilot-plan.ts';
import { pageScript } from '../page-script.ts';
import { reviewPrompt, fitPrompt, cleanTicket } from '../checkouts.ts';
import { MAX_PROMPT } from '../terminal.ts';

const { criteriaOf, readBlock, prBrief, followBrief } = pageScript('reviews.js');
const PR = 'https://github.com/acme/widgets/pull/9';
const HEAD = 'a'.repeat(40);
const TICKET = 'Why: x\nWhat to build:\n- a thing\nAcceptance criteria:\n- A test fails on main.\n- A real run shows it.\n- Header blocks say it.\nBlocked by: 5\n';
const ctx = { count: 3, earlier: [] };
const head = '## Review of 04fe778\n\nI read the diff and ran every changed test.\n\n';
const review = (lines, verdict = 'merge') => head + 'Criteria:\n' + lines.join('\n') + '\n\nVerdict: ' + verdict + '\n';
const ALL = ['1. met: review-criteria.test.ts line 20', '2. not proven: a real room run is not possible here', '3. later part: 2200'];

test('the criteria of a ticket body are its list items under the heading, up to the next section', () => {
  assert.deepStrictEqual(criteriaOf(TICKET), ['A test fails on main.', 'A real run shows it.', 'Header blocks say it.']);
  assert.deepStrictEqual(criteriaOf('Why: x\n## Acceptance criteria\n1. one\n2) two\n- [ ] three\n## Notes\n- not one'), ['one', 'two', 'three']);
  assert.deepStrictEqual(criteriaOf('Why: x\nWhat to build:\n- a'), []);
  assert.deepStrictEqual(criteriaOf(null), []);
});

test('a merge verdict that answers every criterion counts, and one that leaves a criterion out does not', () => {
  assert.strictEqual(whyNotReview(review(ALL), 'merge', ctx), null);
  assert.match(whyNotReview(review(ALL.slice(0, 2)), 'merge', ctx), /leaves out criterion 3 of the ticket/);
  assert.match(whyNotReview(head + 'Verdict: merge\n', 'merge', ctx), /no Criteria list, so it leaves out criterion 1, 2, 3/);
  assert.strictEqual(whyNotReview(review(ALL.slice(0, 2)), 'merge', null), null, 'with no ticket the same review counts');
});

test('a not met criterion with a merge verdict does not count, with a fix verdict it does', () => {
  const lines = ['1. met: the test', '2. not met: no real run', '3. met: the header'];
  assert.match(whyNotReview(review(lines), 'merge', ctx), /criterion 2 is marked not met, so the verdict must be fix/);
  assert.strictEqual(whyNotReview(review(lines, 'fix'), 'fix', ctx), null);
  assert.strictEqual(whyNotReview(head + 'Verdict: fix\n', 'fix', ctx), null, 'a fix verdict needs no list');
});

test('a not proven criterion needs a reason, and a later part needs a ticket', () => {
  const base = ['1. met: the test'];
  assert.strictEqual(whyNotReview(review([...base, '2. not proven: needs a real room', '3. met: the header']), 'merge', ctx), null, 'not proven does not stop the merge');
  assert.match(whyNotReview(review([...base, '2. not proven:', '3. met: the header']), 'merge', ctx), /criterion 2 is not proven with no reason/);
  assert.strictEqual(whyNotReview(review([...base, '2. later part: #2200', '3. met: the header']), 'merge', ctx), null);
  assert.match(whyNotReview(review([...base, '2. later part: someday', '3. met: the header']), 'merge', ctx), /criterion 2 is a later part with no ticket/);
  assert.match(whyNotReview(review(['1. met:', '2. met: x', '3. met: y']), 'merge', ctx), /criterion 1 is met with no test, line or run/);
});

test('marks around a line, a fenced sample and a finding list do not change the list', () => {
  assert.strictEqual(whyNotReview(review(['- **1. met:** the test', '**2. not proven**: needs a real room', '3. later part: 2200']), 'merge', ctx), null);
  const fenced = head + 'Criteria:\n1. met: a\n2. met: b\n```\n3. met: sample\n```\n\nVerdict: merge\n';
  assert.match(whyNotReview(fenced, 'merge', ctx), /criterion 3/);
  assert.strictEqual(criteriaListOf('no list here'), null);
});

test('a follow-up lists only the open criteria and takes the rest from the last review; leaving an open one out does not count', () => {
  const first = criteriaListOf(review(['1. met: the test', '2. not met: no run', '3. met: the header'], 'fix'));
  const follow = { count: 3, earlier: [first] };
  assert.strictEqual(whyNotReview(review(['2. met: the run, PR comment']), 'merge', follow), null);
  assert.match(whyNotReview(review(['1. met: the test again']), 'merge', follow), /criterion 2 was marked not met by the last review and this one leaves it out/);
  assert.match(whyNotReview(head + 'Verdict: merge\n', 'merge', follow), /criterion 2/);
  assert.match(whyNotReview(review(['2. not met: still no run']), 'merge', follow), /criterion 2 is marked not met/);
  assert.match(whyNotReview(review(['2. met: ok']), 'merge', { count: 3, earlier: [first.size ? new Map([[1, first.get(1)]]) : null] }), /leaves out criterion 3/, 'a criterion no earlier list has is still owed');
  const older = new Map([[3, { status: 'met', text: 'header' }]]);
  assert.strictEqual(whyNotReview(review(['2. met: the run']), 'merge', { count: 3, earlier: [new Map([[1, first.get(1)]]), older] }), null, 'the chain of earlier lists is read newest first');
});

test('no ticket, and a ticket with no criteria, check a review as before', () => {
  const plain = head + 'Verdict: merge\n';
  for (const c of [undefined, null, { count: 0, earlier: [] }]) assert.strictEqual(whyNotReview(plain, 'merge', c), null);
  assert.match(whyNotReview('Verdict: merge', 'merge', null), /too few words/);
  assert.match(whyNotReview(plain, 'fix', null), /says merge, not the fix/);
  assert.strictEqual(readBlock({ ticket: { id: 'T-1', title: 't', body: 'Why: x' }, head: HEAD }).includes('Criteria:'), false);
  assert.strictEqual(readBlock({ ticket: null, head: HEAD }).includes('Criteria:'), false);
});

test('a ticket with criteria gets the ask, a follow-up gets its own line', () => {
  const block = readBlock({ ticket: { id: 'T-1', title: 't', body: TICKET }, head: HEAD });
  assert.match(block, /This ticket has 3 acceptance criteria\. Before your verdict, write the exact heading "Criteria:"/);
  assert.match(block, /"1\. met: <test, line or run>".*"2\. not met: <what is missing>".*"3\. not proven: <why a review cannot show it>".*"4\. later part: <ticket>"/);
  assert.match(block, /does not count/);
  assert.match(followBrief(PR, HEAD), /names only the criteria that were not met in the last review or that the new commits touch/);
});

test('the first and the follow-up prompt stay within the prompt limit with a long ticket', () => {
  const body = 'Why: ' + 'w'.repeat(3000) + '\nWhat to build:\n- ' + 'b'.repeat(3000) + '\nAcceptance criteria:\n' + Array.from({ length: 7 }, (_, i) => '- criterion ' + i + ' ' + 'c'.repeat(100)).join('\n') + '\nNotes: ' + 'n'.repeat(5000);
  const ticket = cleanTicket({ id: 'T-9', title: 't', body });
  for (const brief of [prBrief(PR), followBrief(PR, HEAD)]) {
    const typed = fitPrompt(ticket, (limit) => reviewPrompt(true, brief, readBlock({ ticket, head: HEAD, limit }), process.cwd(), ' Reply here.'));
    assert.ok(typed.length <= MAX_PROMPT, String(typed.length));
    assert.match(typed, /This ticket has 7 acceptance criteria/);
    assert.ok(typed.includes('criterion 6'), 'every criterion is still in the prompt');
  }
});
