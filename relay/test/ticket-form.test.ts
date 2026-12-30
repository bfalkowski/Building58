// The ticket form (relay/ticket-form.ts): the reader names which of the six parts a body lacks, and the three PM briefs
// (idea, standing, a refused proposal) each show every heading of the one template and the to-tickets rules.
import test from 'node:test';
import assert from 'node:assert';
import { PARTS, NOTES, EXAMPLE, formOf, lackingWords, cutTitle, withLead, formBody } from '../ticket-form.ts';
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

test('a title of 120 characters with a bracket is cut at a word outside the bracket, and the full sentence leads the body', () => {
  const full = 'Main fails the relay check after the merge of a change (the check named relay/test/very-long-name.test.ts) and nothing starts';
  assert.ok(full.length >= 120);
  const cut = cutTitle(full, 80);
  assert.ok(cut.title.length <= 80);
  assert.ok(full.startsWith(cut.title) && full[cut.title.length] === ' ', 'cut at a word');
  assert.ok(!/[([{]/.test(cut.title) || /[)\]}]/.test(cut.title), 'no open bracket left');
  assert.strictEqual(cut.title, 'Main fails the relay check after the merge of a change');
  assert.strictEqual(withLead(cut.lead, 'Body.', 500).split('\n')[0], full);
  const quoted = cutTitle('Say "this is a long quoted phrase that runs past the end of the title" now please ok', 40);
  assert.strictEqual(quoted.title, 'Say');
  assert.deepStrictEqual(cutTitle('Short title', 80), { title: 'Short title', lead: '' });
  assert.strictEqual(withLead('', 'Body.', 100), 'Body.');
  assert.strictEqual(cutTitle('A phrase before (a bracket that has no space outside it before the cut point at all', 40).title, 'A phrase before');
  assert.strictEqual(withLead('Full.', 'Body.', 100), 'Full.\n\nBody.');
  assert.strictEqual(withLead('Full.', 'Body text.', 11), 'Full.\n\nBody');
});

test('formBody leaves out a part with no fact and passes the reader when all have one', () => {
  const some = formBody({ 'Why': 'A jam.', 'What to build': ' ', 'Blocked by': 'none' });
  assert.deepStrictEqual(formOf(some).has, ['Why', 'Blocked by']);
  assert.ok(!some.includes('What to build'));
});
