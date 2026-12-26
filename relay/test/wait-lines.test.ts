// The briefs of the PM, the Lead and the reviewer say never to put sleep in front of a command, and how to wait (ticket 1136).
// The Dev's brief has its own test in relay/test/brief-size.test.ts. The manager's brief runs no command that waits.
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
const require = createRequire(import.meta.url);
const { WAIT_LINES } = require('../wait-lines.ts');
const { pmBrief, standingBrief, ideaForSeat } = require('../pm-brief.ts');
const { leadBrief } = require('../lead-brief.ts');
const { pageScript } = require('../page-script.ts');
const { managerBrief } = require('../manager-brief.ts');

const RULE = [/never put sleep in front of a command/i, /ToolSearch "select:Monitor"/, /background until-loop/];
const names = (brief, who) => RULE.forEach((r) => assert.match(brief, r, 'The ' + who + ' brief lacks ' + r));
const pm = { idea: 'x', mayOrder: false, notes: '', cli: '/r/ticket.ts', skills: '', repo: '/r' };

test('the PM brief, the standing PM brief and the idea for the seat each name the rule', () => {
  names(pmBrief(pm), 'PM');
  names(standingBrief(pm), 'standing PM');
  names(ideaForSeat(pm), 'seat idea');
  names(pmBrief({ ...pm, mayOrder: true }), 'PM with order');
});

test('the Lead brief names the rule in every kind', () => {
  for (const o of [{}, { merge: true }, { autopilot: true }, { order: true, unstick: true }]) names(leadBrief('/r/relay', o), 'Lead');
});

test('every reviewer brief names the rule, in the same words as the relay\'s', () => {
  const reviews = pageScript('reviews.js');
  const pr = 'https://github.com/a/b/pull/1';
  assert.equal(reviews.WAIT_LINES, WAIT_LINES);
  names(reviews.prBrief(pr), 'first review');
  names(reviews.followBrief(pr, null), 'follow-up review');
  names(reviews.manualReview({ cwd: '/r', role: 'dev' }, pr).prompt, 'manual review of a PR');
  names(reviews.manualReview({ cwd: '/r', role: 'dev' }, null).prompt, 'manual review of a folder with no PR');
});

test('the manager brief sets no timer and so needs no wait line', () => {
  assert.match(managerBrief({ cli: '/r/ticket.ts', skills: '' }), /Do not set a timer, a loop or a schedule/);
});
