// T-892: at rung 4 the PM sort brief tells the PM to close done, cleared-alert and duplicate tickets with a note,
// and to list them in its summary. Below rung 4 it does not.
import test from 'node:test';
import assert from 'node:assert';
import { sortBrief } from '../pm-check-brief.ts';
import * as trust from '../pm-trust.ts';

const board = [
  { id: '1', status: 'ready', title: 'Done on main', body: 'x' },
  { id: '2', status: 'triage', title: 'Alert: stuck PR', labels: ['manager'], alert: { key: 'pr-stuck-9' } },
  { id: '3', status: 'triage', title: 'Same as one', body: 'x' },
];

test('rung 4 names the three closes, the note and the summary list', () => {
  const text = sortBrief({ all: board, rung: trust.MERGE, cli: 'relay/ticket.ts' });
  assert.match(text, /already done on main.*advise ID not-needed with the short commit sha in --why/);
  assert.match(text, /Manager alert ticket.*cause has cleared.*advise ID not-needed/);
  assert.match(text, /duplicate.*advise ID duplicate --of KEEP-ID/);
  assert.match(text, /writes your --why on the ticket/);
  assert.match(text, /Give each new Triage ticket a priority/);
  assert.match(text, /edit ID --kind KIND --why/);
  assert.match(text, /list every ticket you closed or merged/);
  assert.match(text, /move one back to Triage/);
});

test('an alert ticket shows its key on the Board line', () => {
  assert.match(sortBrief({ all: board, rung: trust.MERGE, cli: 'c' }), /2 triage normal "Alert: stuck PR" \(alert pr-stuck-9\)/);
});

test('below rung 4 the sort adds no close step', () => {
  for (const rung of [trust.ADVISE, trust.HOLD, trust.ORDER]) {
    const text = sortBrief({ all: board, rung, cli: 'c' });
    assert.doesNotMatch(text, /already done on main/);
    assert.doesNotMatch(text, /--kind KIND/);
  }
});

test('the sort brief lists tickets marked needs detail first, tags them, and tells the PM to rewrite them; with none marked it does not (ticket 2432)', () => {
  const all = [
    { id: 'A', status: 'triage', title: 'Whole one' },
    { id: 'B', status: 'ready', title: 'Thin one', needsDetail: true },
    { id: 'C', status: 'triage', title: 'Thin too', needsDetail: true },
  ];
  const text = sortBrief({ all, rung: trust.ORDER, cli: 'relay/ticket.ts' });
  const list = text.slice(text.indexOf('Triage and Ready:'));
  assert.ok(list.indexOf('B ready') < list.indexOf('C triage') && list.indexOf('C triage') < list.indexOf('A triage'), list);
  assert.match(list, /B ready normal "Thin one" \(needs detail\)/);
  assert.doesNotMatch(list, /Whole one" \(needs detail\)/);
  assert.match(text, /marked needs detail.*Rewrite those first.*edit ID --body -/);
  const none = sortBrief({ all: [all[0]], rung: trust.ORDER, cli: 'relay/ticket.ts' });
  assert.doesNotMatch(none, /needs detail/);
});
