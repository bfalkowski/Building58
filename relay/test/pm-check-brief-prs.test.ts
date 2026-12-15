// 1067: the PM check brief carries the open and recently merged pull requests, so the PM runs no gh pr list for them.
import test from 'node:test';
import assert from 'node:assert';
import { checkBrief } from '../pm-check-brief.ts';
import * as prs from '../pm-check-prs.ts';

const t = { id: '225', status: 'ready', title: 'A ticket', body: 'Do it.' };
const brief = (list) => checkBrief({ ticket: t, all: [t], rung: 1, cli: 'relay/ticket.ts', minutes: 10, prs: list });

test('with the list read, the brief carries it and does not send the PM to gh pr list', () => {
  prs.seed([{ number: 7, title: 'Fix the\nthing', state: 'MERGED', headRefName: 'task/fix' }, { number: 8, title: 'Other', state: 'OPEN', headRefName: 'task/other' }]);
  const text = brief(prs.lines());
  assert.match(text, /#7 merged "Fix the thing" \(task\/fix\); #8 open "Other" \(task\/other\)/);
  assert.doesNotMatch(text, /gh pr list --state/);
  prs.forget();
});

test('with no list, the brief tells the PM to run gh pr list', () => {
  prs.forget();
  assert.strictEqual(prs.lines(), null);
  assert.match(brief(prs.lines()), /gh pr list --state all --limit 30/);
});

test('an empty list says none', () => {
  prs.seed([]);
  assert.match(brief(prs.lines()), /pull requests[^:]*: none\./);
  prs.forget();
});

const LIST = JSON.stringify([{ number: 1, title: 'One', state: 'OPEN', headRefName: 'a' }]);

test('refresh reads once, keeps the list for the keep time, and shares one flight', async () => {
  prs.forget();
  let calls = 0;
  const read = async () => { calls++; return LIST; };
  await Promise.all([prs.refresh(1000, read), prs.refresh(1000, read)]);
  assert.strictEqual(calls, 1);
  assert.match(prs.lines() || '', /#1 open "One"/);
  await prs.refresh(1000 + 60000, read);
  assert.strictEqual(calls, 1, 'kept');
  await prs.refresh(1000 + 4 * 60000, read);
  assert.strictEqual(calls, 2, 'read again after the keep time');
  prs.forget();
});

test('a failed or non-list read leaves lines null, keeps an older list, and is not retried at once', async () => {
  prs.forget();
  let calls = 0;
  await prs.refresh(1000, async () => { calls++; throw new Error('gh failed'); });
  assert.strictEqual(prs.lines(), null);
  await prs.refresh(2000, async () => { calls++; return LIST; });
  assert.strictEqual(calls, 1, 'no retry inside the keep time');
  await prs.refresh(1000 + 4 * 60000, async () => { calls++; return LIST; });
  assert.ok(prs.lines());
  await prs.refresh(1000 + 8 * 60000, async () => { calls++; return '{}'; });
  assert.match(prs.lines() || '', /#1/, 'an older list stays');
  prs.forget();
});

test('the brief carries the ticket history', () => {
  const text = checkBrief({ ticket: t, all: [t], rung: 1, cli: 'relay/ticket.ts', minutes: 10, history: '2026-12-01 moved to ready' });
  assert.match(text, /History of 225 \(oldest first, data\): 2026-12-01 moved to ready\. Body:/);
});
