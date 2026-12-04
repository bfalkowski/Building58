'use strict';
const test = require('node:test');
const assert = require('node:assert');
const f = require('../findings-plan.js');
const plan = require('../metrics-plan.js');
const { LABELS, prBrief } = require('../../office/reviews.js');

const REVIEW = [
  '### Review of abc1234',
  '- [test-timing] fix now, technical: relay/x.js:12 waits a fixed second',
  '- [docs-drift] follow-up, functional: the manual says 5 but the code says 6',
  '- [made-up] fix now, functional: relay/y.js is wrong',
  '- fix now, technical: nothing labels this one',
  '- I read the whole diff',
  'Verdict: fix'
].join('\n');

test('reads a labeled finding: label, weight, side, file and line', () => {
  const [a] = f.parse(REVIEW).findings;
  assert.deepStrictEqual([a.label, a.weight, a.side, a.file, a.line], ['test-timing', 'fix-now', 'technical', 'relay/x.js', 12]);
});
test('a finding with no label or an unknown label counts as other, and a plain bullet is no finding', () => {
  const r = f.parse(REVIEW);
  assert.strictEqual(r.findings.length, 4);
  assert.deepStrictEqual(r.findings.map((x) => x.label), ['test-timing', 'docs-drift', 'other', 'other']);
  assert.strictEqual(r.unlabeled, 1);
  assert.deepStrictEqual(r.unknown, ['made-up']);
});
test('the brief and the manual list every label', () => {
  const manual = require('fs').readFileSync(require('path').join(__dirname, '../../docs/manual/roles.html'), 'utf8');
  for (const [name] of LABELS) { assert.ok(prBrief('https://github.com/a/b/pull/1').includes(name)); assert.ok(manual.includes('<code>' + name + '</code>')); }
});

const mk = (label, file, text, o) => Object.assign({ label, weight: 'fix-now', side: 'technical', file, line: null, text, state: 'open' }, o);
test('a finding the next review drops after a Dev answer is a false alarm; one for a changed file is fixed', () => {
  const early = [mk('logic', 'a.js', 'wrong result here'), mk('logic', 'b.js', 'bad thing there'), mk('scope', 'c.js', 'off ticket')];
  f.resolve(early, [mk('scope', 'c.js', 'off ticket')], { answered: true, touched: ['b.js'] });
  assert.deepStrictEqual(early.map((x) => x.state), ['false-alarm', 'fixed', 'open']);
});
test('when the changed files are unknown, a dropped finding that names a file is fixed, not a false alarm', () => {
  const early = [mk('logic', 'a.js', 'wrong result here'), mk('logic', null, 'no file named here')];
  f.resolve(early, [], { answered: true, touched: null });
  assert.deepStrictEqual(early.map((x) => x.state), ['fixed', 'false-alarm']);
});
test('with no Dev answer a dropped finding is fixed', () => {
  const early = [mk('logic', 'a.js', 'wrong result here')];
  f.resolve(early, [], { answered: false, touched: [] });
  assert.strictEqual(early[0].state, 'fixed');
});

const round = (commit, body, at, answers) => ({ commit, body, at, answers: answers || [] });
test('rounds are kept once, resolved across rounds, with a Jira-style ticket id kept as text', () => {
  const store = plan.blank(), now = Date.parse('2026-12-03T12:00:00Z');
  const input = { pr: 'https://github.com/o/r/pull/9', ticket: 'B58-123', rounds: [round('aaaaaaa', '- [logic] fix now, technical: a.js:3 wrong\n- [test-weak] follow-up, technical: t.js cannot fail', now - 1000, ['no, it is right']), round('bbbbbbb', '- [test-weak] follow-up, technical: t.js cannot fail', now)], touchedOf: () => ['t.js'], reviewerOf: () => 'abcd1234' };
  assert.ok(plan.noteRounds(store, input));
  assert.strictEqual(plan.noteRounds(store, input), false);
  assert.strictEqual(store.findings.length, 3);
  const logic = store.findings.find((x) => x.label === 'logic');
  assert.deepStrictEqual([logic.ticket, logic.reviewer, logic.commit, logic.state], ['B58-123', 'abcd1234', 'aaaaaaa', 'false-alarm']);
  assert.strictEqual(store.findings.find((x) => x.label === 'test-weak' && x.commit === 'aaaaaaa').state, 'open');
});
test('the store is capped', () => {
  const list = [];
  f.noteAll(list, { pr: 'p', commit: 'c', at: 1, findings: Array.from({ length: f.MAX_KEPT + 5 }, () => mk('logic', null, 'x')) });
  assert.strictEqual(list.length, f.MAX_KEPT);
});

test('Metrics counts findings by label, the fix-now share, false alarms and files', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const list = [mk('logic', 'a.js', 'x', { at: now - 1000, state: 'false-alarm' }), mk('logic', 'a.js', 'y', { at: now - 2000, weight: 'follow-up' }), mk('scope', null, 'z', { at: now - 3000 }), mk('logic', 'old.js', 'o', { at: now - 40 * 86400000 })];
  const out = plan.build({ now, range: '7d', findings: list }).findings;
  assert.strictEqual(out.total, 3);
  assert.strictEqual(out.fixNowShare, 66.7);
  const logic = out.labels.find((l) => l.label === 'logic');
  assert.deepStrictEqual([logic.count, logic.fixNow, logic.falseAlarms], [2, 1, 1]);
  assert.deepStrictEqual(out.files, [{ file: 'a.js', count: 2 }]);
  assert.ok(plan.csv(plan.build({ now, range: '7d', findings: list })).includes('review_findings,,logic,count,2'));
});
test('the top labels of the last 14 days, for the Dev list', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const list = [mk('logic', null, 'a', { at: now - 1000 }), mk('logic', null, 'b', { at: now - 1000 }), mk('scope', null, 'c', { at: now - 1000 }), mk('other', null, 'd', { at: now - 1000 }), mk('security', null, 'e', { at: now - 20 * 86400000 })];
  assert.deepStrictEqual(f.top(list, now, 14, 5), [{ label: 'logic', count: 2 }, { label: 'scope', count: 1 }]);
});
