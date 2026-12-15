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
