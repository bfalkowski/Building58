// The ticket form (relay/ticket-form.ts): the reader names which of the six parts a body lacks, and the three PM briefs
// (idea, standing, a refused proposal) each show every heading of the one template and the to-tickets rules.
import test from 'node:test';
import assert from 'node:assert';
import { PARTS, NOTES, EXAMPLE, formOf, lackingWords } from '../ticket-form.ts';
import { pmBrief, standingBrief, ideaForSeat, proposalBrief } from '../pm-brief.ts';

test('a body with every part passes, and one paragraph lacks every part', () => {
  const full = PARTS.map((p) => '## ' + p.name + '\nText for ' + p.name + '.').join('\n\n') + '\n\n## ' + NOTES + '\nsrc/a.ts, PR 9';
  assert.deepStrictEqual(formOf(full), { has: PARTS.map((p) => p.name), lacking: [], ok: true });
  assert.deepStrictEqual(formOf(EXAMPLE).lacking, []);
  const one = formOf('Low-load mode: hold the starts of reviewers (990 follow-up) in relay/tasks.ts.');
  assert.deepStrictEqual([one.ok, one.has, one.lacking.length], [false, [], 6]);
  assert.strictEqual(lackingWords(one), 'it lacks 6 of the 6 parts: ' + PARTS.map((p) => p.name).join(', '));
  assert.strictEqual(lackingWords(formOf(full)), '');
});

test('one missing part, an empty heading, a heading in a fence and a heading of another name are named', () => {
  const without = (name) => PARTS.filter((p) => p.name !== name).map((p) => '### ' + p.name.toUpperCase() + ':\nx').join('\n');
  assert.deepStrictEqual(formOf(without('Blocked by')).lacking, ['Blocked by'], 'any level and case, a colon at the end');
  assert.deepStrictEqual(formOf(PARTS.map((p) => '## ' + p.name + (p.name === 'Why' ? '\n\n' : '\nx')).join('\n')).lacking, ['Why'], 'a heading with nothing under it is missing');
  assert.deepStrictEqual(formOf('## Why\n```\n## What to build\nx\n```\n').lacking, PARTS.slice(1).map((p) => p.name), 'a fenced heading is no heading, and the fence is text of Why');
  assert.ok(formOf(PARTS.map((p) => '## ' + p.name + '\nx').join('\n') + '\n## Other\ny').ok, 'an extra heading does not hurt');
  assert.deepStrictEqual(formOf(undefined).lacking.length, 6);
});

test('each PM brief shows every heading of the template on lines of its own, and tells the PM about to-tickets', () => {
  const base = { mayOrder: false, notes: '', cli: 'relay/ticket.ts', skills: '', lessons: '' };
  const briefs = {
    idea: ideaForSeat({ ...base, repo: 'r', idea: 'Make a thing' }),
    alone: pmBrief({ ...base, idea: 'Make a thing' }),
    standing: standingBrief(base),
    proposal: proposalBrief({ id: 'P3', cli: 'relay/ticket.ts', lacking: 'it lacks 6 parts' }),
  };
  for (const [kind, text] of Object.entries(briefs)) {
    for (const p of PARTS) assert.match(text, new RegExp('^## ' + p.name + '$', 'm'), kind + ' has the heading ' + p.name + ' on its own line');
    assert.match(text, new RegExp('^## ' + NOTES, 'm'), kind);
    assert.match(text, /do not quiz the person/, kind);
    assert.match(text, /\n- \[ \] A red newest run/, kind + ' shows the filled example');
  }
  assert.match(briefs.standing, /decide P3 file --why 'reason' --checked --body -/);
  assert.match(briefs.standing, /Put the session's facts \(files, PR, test names\) under "## Notes from the session"/);
  assert.match(briefs.proposal, /^Not filed: P3 it lacks 6 parts\./);
  assert.match(briefs.idea, /The idea: Make a thing\n\n/, 'the idea is on the rules\' own line, before the form');
});
