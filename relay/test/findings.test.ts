import { pageScript } from '../page-script.ts';
import test from 'node:test';
import assert from 'node:assert';
import * as f from '../findings-plan.ts';
import * as plan from '../metrics-plan.ts';
const { LABELS, prBrief } = pageScript('reviews.js');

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
test('the brief lists every label', () => {
  for (const [name] of LABELS) assert.ok(prBrief('https://github.com/a/b/pull/1').includes(name));
});

const ch = (files) => ({ files });
const mk = (label, file, text, o?) => Object.assign({ label, weight: 'fix-now', side: 'technical', file, line: null, text, state: 'open' }, o);
test('a finding the next review drops after a Dev answer is a false alarm; one for a changed file is fixed', () => {
  const early = [mk('logic', 'a.js', 'wrong result here'), mk('logic', 'b.js', 'bad thing there'), mk('scope', 'c.js', 'off ticket')];
  f.resolve(early, [mk('scope', 'c.js', 'off ticket')], { answered: true, changes: ch({ 'b.js': [[1, 1]] }) });
  assert.deepStrictEqual(early.map((x) => x.state), ['false-alarm', 'fixed', 'open']);
});
test('a finding with no file, or changes the relay could not read, is unmeasured, never a false alarm or fixed', () => {
  const early = [mk('logic', null, 'no file named here'), mk('logic', 'a.js', 'wrong result here'), mk('logic', 'b.js', 'bad thing there', { line: 5 })];
  f.resolve(early, [], { answered: true, changes: null });
  assert.deepStrictEqual(early.map((x) => x.state), ['unmeasured', 'unmeasured', 'unmeasured']);
  const read = [mk('logic', null, 'no file named here'), mk('logic', 'a.js', 'wrong result here')];
  f.resolve(read, [], { answered: true, changes: ch({ 'a.js': [[1, 1]] }) });
  assert.deepStrictEqual(read.map((x) => x.state), ['unmeasured', 'fixed']);
});
test('a finding with a line is fixed by a hunk near it, a false alarm when the hunks are far and the Dev answered', () => {
  const near = [mk('logic', 'a.js', 'wrong result here', { line: 40 })], far = [mk('logic', 'a.js', 'wrong result here', { line: 40 })], edge = [mk('logic', 'a.js', 'wrong result here', { line: 40 })], none = [mk('logic', 'a.js', 'wrong result here', { line: 40 })];
  f.resolve(near, [], { answered: true, changes: ch({ 'a.js': [[41, 41]] }) });
  f.resolve(far, [], { answered: true, changes: ch({ 'a.js': [[200, 210]] }) });
  f.resolve(edge, [], { answered: true, changes: ch({ 'a.js': [[40 + f.NEAR + 1, 60]] }) });
  f.resolve(none, [], { answered: false, changes: ch({ 'a.js': [[200, 210]] }) });
  assert.deepStrictEqual([near[0].state, far[0].state, edge[0].state, none[0].state], ['fixed', 'false-alarm', 'false-alarm', 'fixed']);
});
test('a line past the end of its file is unmeasured; one inside it is decided', () => {
  const past = [mk('logic', 'a.js', 'wrong result here', { line: 90 })], inside = [mk('logic', 'a.js', 'wrong result here', { line: 30 })];
  f.resolve(past, [], { answered: true, changes: ch({ 'a.js': [[1, 1]] }), lengths: { 'a.js': 50 } });
  f.resolve(inside, [], { answered: true, changes: ch({ 'a.js': [[1, 1]] }), lengths: { 'a.js': 50 } });
  assert.deepStrictEqual([past[0].state, inside[0].state], ['unmeasured', 'false-alarm']);
});
test('hunksOf reads the old-side lines of each hunk of git diff -U0', () => {
  const text = 'diff --git a/x/a.ts b/x/a.ts\nindex 1..2 100644\n--- a/x/a.ts\n+++ b/x/a.ts\n@@ -40,2 +40,3 @@ fn\n-a\n@@ -90 +91,0 @@\n-b\n@@ -7,0 +8 @@\n+c\ndiff --git a/y.md b/y.md\n';
  assert.deepStrictEqual(f.hunksOf(text), { files: { 'x/a.ts': [[40, 41], [90, 90], [7, 7]], 'y.md': [] } });
  assert.deepStrictEqual(f.hunksOf(''), { files: {} });
});
test('with no Dev answer a dropped finding is fixed', () => {
  const early = [mk('logic', 'a.js', 'wrong result here')];
  f.resolve(early, [], { answered: false, changes: ch({}) });
  assert.strictEqual(early[0].state, 'fixed');
});

const round = (commit, body, at, answers?) => ({ commit, body, at, answers: answers || [] });
test('rounds are kept once, resolved across rounds, with a Jira-style ticket id kept as text', () => {
  const store = plan.blank(), now = Date.parse('2026-12-03T12:00:00Z');
  const input = { pr: 'https://github.com/o/r/pull/9', ticket: 'B58-123', rounds: [round('aaaaaaa', '- [logic] fix now, technical: a.js:3 wrong\n- [test-weak] follow-up, technical: t.js cannot fail', now - 1000, ['no, it is right']), round('bbbbbbb', '- [test-weak] follow-up, technical: t.js cannot fail', now)], changesOf: () => ch({ 't.js': [[1, 1]] }), reviewerOf: () => 'abcd1234' };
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

test('parse keeps a .ts, .tsx, .mts and .d.ts path as file and line, and a text with no path as null', () => {
  const one = (t) => f.parse('- [logic] fix now, technical: ' + t).findings[0];
  assert.deepStrictEqual([one('relay/x.ts:12 wrong').file, one('relay/x.ts:12 wrong').line], ['relay/x.ts', 12]);
  assert.strictEqual(one('shared/a.tsx:3 bad').file, 'shared/a.tsx');
  assert.strictEqual(one('relay/b.mts bad').file, 'relay/b.mts');
  assert.strictEqual(one('shared/types.d.ts:4 bad').file, 'shared/types.d.ts');
  assert.strictEqual(one('relay/c.json:4 bad').file, 'relay/c.json');
  assert.strictEqual(one('nothing here names a path').file, null);
});
test('a dropped .ts finding is fixed when the new commits changed the file, a false alarm when they did not', () => {
  const mine = () => f.parse('- [test-timing] fix now, technical: relay/gh.ts:42 waits a fixed time').findings;
  const changed = mine(), left = mine();
  f.resolve(changed, [], { answered: true, changes: ch({ 'relay/gh.ts': [[41, 41]] }) });
  f.resolve(left, [], { answered: true, changes: ch({ 'relay/other.ts': [[1, 1]] }) });
  assert.deepStrictEqual([changed[0].state, left[0].state], ['fixed', 'false-alarm']);
});
test('repeats matches a .ts finding with new wording by label and file', () => {
  const early = f.parse('- [logic] fix now, technical: relay/gh.ts:42 waits a fixed time').findings;
  const later = f.parse('- [logic] fix now, technical: relay/gh.ts:50 something entirely different').findings;
  f.resolve(early, later, { answered: true, changes: ch({ 'relay/gh.ts': [[1, 1]] }) });
  assert.strictEqual(early[0].state, 'open');
});
test('summary counts unmeasured and the false alarm share leaves it out of both sides', () => {
  const at = 1e12, row = (state) => mk('logic', 'a.js', 'x', { state, at });
  const list = [row('false-alarm'), row('fixed'), row('fixed'), row('fixed'), row('unmeasured'), row('unmeasured'), row('open')];
  const l = f.summary(list, 0).labels.find((x) => x.label === 'logic');
  assert.deepStrictEqual([l.falseAlarms, l.fixed, l.unmeasured, l.falseAlarmShare], [1, 3, 2, 25]);
  assert.strictEqual(f.summary([row('unmeasured')], 0).labels.find((x) => x.label === 'logic').falseAlarmShare, null);
});
