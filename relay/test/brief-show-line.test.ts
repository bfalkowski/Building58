// Ticket 242: the PM sort brief and the Lead brief each tell the session to read a ticket with ticket.ts show once,
// before it recommends closing, merging or reordering.
import test from 'node:test';
import assert from 'node:assert';
import { sortBrief } from '../pm-check-brief.ts';
import { leadBrief } from '../lead-brief.ts';
import * as trust from '../pm-trust.ts';

const LINE = /Read a ticket with ticket\.ts show (ID )?before you recommend closing, merging or reordering it\./;
const count = (text) => text.split('ticket.ts show').length - 1;

test('the PM sort brief names ticket.ts show once, at every rung', () => {
  for (const rung of [trust.ORDER, trust.HOLD, trust.MERGE]) {
    const text = sortBrief({ all: [], rung, cli: 'relay/ticket.ts' });
    assert.match(text, LINE);
    assert.strictEqual(count(text), 1);
  }
});
test('the Lead brief names ticket.ts show once, in every mode', () => {
  for (const opts of [{}, { merge: true }, { autopilot: true }, { order: true }, { unstick: true }]) {
    const text = leadBrief('/r/relay', opts);
    assert.match(text, LINE);
    assert.strictEqual(count(text), 1);
  }
});
