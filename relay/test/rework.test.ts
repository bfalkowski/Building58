// Rework between merged PRs (relay/rework-plan.ts, relay/rework.ts) and the weekly retro that lists it
// (relay/manager-retro.ts): the plan on made-up diffs, the reader in a small real git repo with merge commits, and the retro.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
const H = require('./helpers.ts');
const plan = require('../rework-plan.ts');
const reader = require('../rework.ts');
const retro = require('../manager-retro.ts');
const retroPlan = require('../manager-retro-plan.ts');
const { oneLine } = require('../clean.ts');

const DAY = plan.DAY;
const T0 = Date.parse('2026-12-01T00:00:00.000Z');
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const lines = (n, tag = 'x') => Array.from({ length: n }, (_, i) => 'const ' + tag + i + ' = ' + i + ';');
const gone = (list, from) => list.map((text) => ({ text, from }));
const pr = (number, days, files, ticket?) => ({ number, ticket: ticket || String(number * 10), at: T0 + days * DAY, files });
const writes = (number, days, n, path = 'relay/a.ts') => pr(number, days, [{ path, added: lines(n), removed: [] }]);
const rewrites = (number, days, n, from, path = 'relay/a.ts', extra = {}) => pr(number, days, [{ path, added: lines(n, 'y'), removed: gone(lines(n), from), ...extra }]);
const pairs = (...prs) => plan.pairsOf({ prs });
const found = (...prs) => pairs(...prs).map((p) => [p.earlier, p.later, p.replaced]);

test('a later PR that replaced 20% and 10 lines of an earlier one is a pair, and one that replaced less is not', () => {
  assert.deepStrictEqual(found(writes(1, 0, 50), rewrites(2, 1, 10, 1)), [[1, 2, 10]], '10 of 50 is 20% and 10 lines');
  assert.deepStrictEqual(found(writes(1, 0, 51), rewrites(2, 1, 10, 1)), [], '10 of 51 is under 20%');
  assert.deepStrictEqual(found(writes(1, 0, 40), rewrites(2, 1, 9, 1)), [], '9 of 40 is over 20% but under 10 lines');
  assert.deepStrictEqual(found(writes(1, 0, 12), rewrites(2, 1, 12, 1)), [[1, 2, 12]], 'all of a small PR');
});

test('a later PR 13 days after counts and one 15 days after does not', () => {
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 13, 15, 1)), [[1, 2, 15]]);
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 14, 15, 1)), [[1, 2, 15]], 'day 14 is inside');
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 15, 15, 1)), []);
  assert.deepStrictEqual(found(rewrites(2, -1, 15, 1), writes(1, 0, 20)), [], 'an earlier merge is not rewritten by a later one that merged before it');
});

test('a test file, a blank line, a whitespace change and a moved line do not count; a real change does', () => {
  const real = found(writes(1, 0, 20), rewrites(2, 1, 12, 1));
  assert.deepStrictEqual(real, [[1, 2, 12]]);
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 1, 12, 1, 'relay/test/a.test.ts')), [], 'a test file');
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 1, 12, 1, 'docs/a.md')), [], 'not in relay, office or shared');
  assert.deepStrictEqual(found(writes(1, 0, 20, 'relay/test/b.test.ts'), rewrites(2, 1, 12, 1)), [], 'the earlier PR wrote only a test: nothing to rewrite');
  const blanks = pr(2, 1, [{ path: 'relay/a.ts', added: [], removed: gone(Array(12).fill('   '), 1) }]);
  assert.deepStrictEqual(found(writes(1, 0, 20), blanks), [], 'blank lines');
  const spaced = lines(12);
  const reindented = pr(2, 1, [{ path: 'relay/a.ts', added: spaced.map((l) => '    ' + l.replace(' = ', '  =  ')), removed: gone(spaced, 1) }]);
  assert.deepStrictEqual(found(writes(1, 0, 20), reindented), [], 'whitespace only');
  const moved = pr(2, 1, [{ path: 'relay/a.ts', added: [], removed: gone(spaced, 1) }, { path: 'relay/b.ts', added: spaced, removed: [] }]);
  assert.deepStrictEqual(found(writes(1, 0, 20), moved), [], 'moved to another file');
  const deleted = pr(2, 1, [{ path: 'relay/a.ts', added: [], removed: gone(spaced, 1) }]);
  assert.deepStrictEqual(found(writes(1, 0, 20), deleted), [[1, 2, 12]], 'deleted for good');
});

test('lines of an unknown PR, of the same PR and of an earlier PR that is not in the list are left out, and each pair names both tickets', () => {
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 1, 12, null)), []);
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 1, 12, 2)), []);
  assert.deepStrictEqual(found(writes(1, 0, 20), rewrites(2, 1, 12, 7)), []);
  const [p] = pairs(writes(1, 0, 20), rewrites(2, 30 / 24, 12, 1));
  assert.deepStrictEqual(p, { earlier: 1, later: 2, replaced: 12, of: 20, hours: 30, tickets: { earlier: '10', later: '20' } });
});

test('at most 3 new pairs are listed, and a pair already reported is not listed again', () => {
  const all = [1, 2, 3, 4].map((n) => ({ earlier: n, later: n + 10, replaced: 12, of: 20, hours: 1, tickets: {} }));
  const first = plan.fresh(all, []);
  assert.deepStrictEqual(first.map(plan.keyOf), ['1-11', '2-12', '3-13']);
  assert.deepStrictEqual(plan.fresh(all, first.map(plan.keyOf)).map(plan.keyOf), ['4-14']);
  assert.deepStrictEqual(plan.fresh(all, all.map(plan.keyOf)), []);
});

test('a first mistake proposes nothing, a second one of the same cause may, and a planned or new decision never does', () => {
  const was = (cause) => [{ cause }];
  assert.deepStrictEqual(plan.repeats([], was('guess')), [], 'the first');
  assert.deepStrictEqual(plan.repeats(was('guess'), was('guess')), ['guess'], 'the second of the same cause');
  assert.deepStrictEqual(plan.repeats(was('guess'), was('ticket')), [], 'another cause');
  assert.deepStrictEqual(plan.repeats([], [{ cause: 'guess' }, { cause: 'guess' }]), ['guess'], 'two in one retro');
  assert.deepStrictEqual(plan.repeats(was('planned'), was('planned')), [], 'planned is no mistake');
  assert.deepStrictEqual(plan.repeats(was('decision'), was('decision')), [], 'a new decision is no mistake');
});

function repoWith({ base = 40 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-rework-'));
  const at = (days) => new Date(NOW - days * DAY).toISOString();
  const git = (days, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { env: { ...process.env, GIT_AUTHOR_DATE: at(days), GIT_COMMITTER_DATE: at(days) }, encoding: 'utf8' });
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  write('relay/base.ts', lines(30, 'base').join('\n') + '\n');
  git(base, 'add', '-A'); git(base, 'commit', '-qm', 'base');
  const merge = (days, number, branch, title) => git(days, 'merge', '--no-ff', '-m', 'Merge pull request #' + number + ' from me/' + branch, '-m', title, branch);
  return { dir, git, write, merge };
}

test('in a real repo with merge commits a line is traced to the PR that wrote it, not to a merge commit or a merge of main into the branch', async (t) => {
  const r = repoWith();
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.git(10, 'switch', '-qc', 'one');
  r.write('relay/feature.ts', lines(20, 'f').join('\n') + '\n');
  r.write('relay/test/feature.test.ts', lines(20, 't').join('\n') + '\n');
  r.git(10, 'add', '-A'); r.git(10, 'commit', '-qm', 'feature');
  r.git(10, 'switch', '-q', 'main');
  r.write('relay/other.ts', 'export const other = 1;\n');
  r.git(10, 'add', '-A'); r.git(10, 'commit', '-qm', 'something else on main');
  r.git(9, 'switch', '-q', 'one');
  r.git(9, 'merge', '--no-ff', '-qm', 'Merge branch main into one', 'main');
  r.git(9, 'switch', '-q', 'main');
  r.merge(9, 1, 'one', '1001: The feature');
  r.git(8, 'switch', '-qc', 'two');
  r.write('relay/feature.ts', lines(15, 'g').join('\n') + '\n' + lines(5, 'f').slice(0, 0).join('') );
  r.git(8, 'add', '-A'); r.git(8, 'commit', '-qm', 'rework');
  r.git(8, 'switch', '-q', 'main');
  r.merge(8, 2, 'two', '1002: The rework');
  const out = await reader.read({ dir: r.dir, from: NOW - 14 * DAY, to: NOW });
  assert.strictEqual(out.ok, true, out.why);
  assert.deepStrictEqual(out.pairs.map((p) => ({ ...p, hours: 0 })), [{ earlier: 1, later: 2, replaced: 20, of: 20, hours: 0, tickets: { earlier: '1001', later: '1002' } }]);
  assert.strictEqual(out.scanned, 2);
});

test('a PR that rewrites the base code of no PR, or a few lines of one, is no pair', async (t) => {
  const r = repoWith();
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.git(10, 'switch', '-qc', 'one');
  r.write('relay/feature.ts', lines(40, 'f').join('\n') + '\n');
  r.git(10, 'add', '-A'); r.git(10, 'commit', '-qm', 'feature');
  r.git(10, 'switch', '-q', 'main');
  r.merge(10, 1, 'one', '1: The feature');
  r.git(9, 'switch', '-qc', 'two');
  r.write('relay/feature.ts', lines(5, 'g').join('\n') + '\n' + lines(40, 'f').slice(5).join('\n') + '\n');
  r.write('relay/base.ts', lines(30, 'new').join('\n') + '\n');
  r.git(9, 'add', '-A'); r.git(9, 'commit', '-qm', 'small');
  r.git(9, 'switch', '-q', 'main');
  r.merge(9, 2, 'two', '2: Small');
  const out = await reader.read({ dir: r.dir, from: NOW - 14 * DAY, to: NOW });
  assert.deepStrictEqual([out.ok, out.pairs], [true, []], 'the base lines belong to no PR, and 5 of 40 is a few');
});

test('a git failure, a shallow clone and a history that starts too late each give "could not check", never an empty list', async (t) => {
  const r = repoWith({ base: 20 });
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  const window = { from: NOW - 14 * DAY, to: NOW };
  const short = await reader.read({ dir: r.dir, ...window });
  assert.strictEqual(short.ok, false);
  assert.match(short.why, /history of the repo starts after/);
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'office-rework-none-'));
  t.after(() => fs.rmSync(none, { recursive: true, force: true }));
  const broken = await reader.read({ dir: none, ...window });
  assert.strictEqual(broken.ok, false);
  assert.strictEqual(broken.why, 'git failed');
  const deep = repoWith();
  t.after(() => fs.rmSync(deep.dir, { recursive: true, force: true }));
  const copy = path.join(none, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth', '1', 'file://' + deep.dir, copy]);
  const cut = await reader.read({ dir: copy, ...window });
  assert.deepStrictEqual([cut.ok, /shallow/.test(cut.why)], [false, true]);
  assert.strictEqual((await reader.read({ dir: deep.dir, ...window, limitMs: -1 })).ok, false, 'past the time limit');
  assert.strictEqual((await reader.read({ dir: deep.dir, ...window })).ok, true, 'the same repo with time');
});

test('the reader never blocks the event loop while git runs', async (t) => {
  const r = repoWith();
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  let ticks = 0, done = false;
  const spin = () => { ticks++; if (!done) setImmediate(spin); };
  setImmediate(spin);
  await reader.read({ dir: r.dir, from: NOW - 14 * DAY, to: NOW });
  done = true;
  assert.ok(ticks > 0, 'the loop ran while git ran: ' + ticks);
});

test('the retro lists a pair once, and says it could not check when it could not', async (t) => {
  const r = repoWith();
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.git(10, 'switch', '-qc', 'one');
  r.write('relay/feature.ts', lines(20, 'f').join('\n') + '\n');
  r.git(10, 'add', '-A'); r.git(10, 'commit', '-qm', 'feature');
  r.git(10, 'switch', '-q', 'main');
  r.merge(10, 1, 'one', '1001: The feature');
  r.git(9, 'switch', '-qc', 'two');
  r.write('relay/feature.ts', lines(20, 'g').join('\n') + '\n');
  r.git(9, 'add', '-A'); r.git(9, 'commit', '-qm', 'rework');
  r.git(9, 'switch', '-q', 'main');
  r.merge(9, 2, 'two', '1002: The rework');
  const c = { reported: [] };
  const first = await retro.lookAtRework(c, r.dir, NOW);
  assert.deepStrictEqual(first.pairs.map((p) => [p.earlier, p.later]), [[1, 2]]);
  const again = await retro.lookAtRework(c, r.dir, NOW);
  assert.deepStrictEqual([again.ok, again.pairs], [true, []], 'reported once');
  const lost = await retro.lookAtRework({ reported: [] }, path.join(r.dir, 'nowhere'), NOW);
  assert.strictEqual(lost.ok, false);
  const text = retro.reworkText(lost, []);
  assert.match(text, /could not check/);
  assert.doesNotMatch(text, /Rewritten soon/);
});

test('the prompt tells which causes the manager may propose a fix for', () => {
  const r = { ok: true, pairs: [{ earlier: 1, later: 2, replaced: 12, of: 20, hours: 5, tickets: { earlier: '10', later: '20' } }] };
  assert.match(retro.reworkText(r, []), /only for a cause already seen or seen twice now/);
  assert.match(retro.reworkText(r, [{ cause: 'guess' }, { cause: 'planned' }]), /only for a cause already seen \(guess\) or/);
  assert.strictEqual(retro.reworkText({ ok: true, pairs: [] }, []), '', 'no pair, no words');
  assert.match(retro.reworkText(r, []), /PR 2 \(ticket 20\) replaced 12 of the 20 lines of PR 1 \(ticket 10\), 5 hours after it merged/);
});

test('the longest retro prompt ends whole inside the 3000 characters start() allows, and the longest note inside its cap', () => {
  const f = {
    numbers: ['Merged on the first try 41% (was 52%).', 'Review rounds per PR 2.4 (was 1.9).', 'Times main went red 6 (was 3).', 'Tickets merged 38 (was 31).', 'Minutes from start to merge 212 (was 180).', 'Fix-now findings per PR 1.8 (was 1.2).'],
    problems: ['review label error-handling: 2.5 fix-now findings per PR', 'review label tests-for-edges: 2.1 fix-now findings per PR', '9 jams of the kind a Dev with no PR', '7 jams of the kind a failed check', '5 stalls of the kind waiting on you', '4 stalls of the kind idle Dev', '2.4 review rounds per PR', 'main went red 6 times', 'slowest tickets: 1940 (4100 minutes), 1969 (3900 minutes), 1814 (3500 minutes)'],
    rework: { ok: true, pairs: [1, 2, 3].map((n) => ({ earlier: 2000 + n, later: 2010 + n, replaced: 120 + n, of: 300, hours: 300, tickets: { earlier: '1990' + n, later: '2000' + n } })) },
    causes: [{ cause: 'guess' }, { cause: 'ticket' }, { cause: 'review' }]
  };
  for (const typed of [true, false]) {
    const text = retro.promptText(f, 'it is a week since the last one', typed);
    assert.ok(text.length <= 3000, 'the prompt fits the 3000 that start() keeps: ' + text.length);
    assert.strictEqual(oneLine(text, 3000), text.trim(), 'start() cuts nothing');
    assert.match(text, /in the order of article 16; else propose nothing for it\.$/);
    assert.match(text, /Rework EARLIER LATER: CAUSE/);
  }
  const worst = [1, 2, 3].map((n) => ({ earlier: 2000 + n, later: 2010 + n, replaced: 120, of: 300, cause: 'decision' }));
  const note = retroPlan.noteText({ looked: 'x', problems: f.problems.slice(0, 4), filed: [1, 2, 3].map((n) => ({ id: '20' + n, title: 'A proposal title that is quite long for sure ' + n, name: 'Review rounds per PR' })), notes: [{ ticket: '1' }, { ticket: '2' }], over: [{ title: 'Over the cap' }], refused: [], sorted: { keep: ['1', '2', '3'], merge: ['4 into 5'], close: ['6'], promote: [] }, results: [{ ticket: '9', outcome: 'kept', name: 'Review rounds per PR', was: 2, now: 1.4 }], rework: { ok: true, pairs: worst, again: [] } });
  assert.ok(note.length <= retroPlan.NOTE_MAX);
  assert.match(note, /Earlier retros: .*\.$/, 'the note ends whole');
  assert.match(note, /Rewritten soon: PR 2011 replaced 120 of 300 lines of PR 2001 \(a new decision\); /);
});

test('the retro still starts when git cannot be read, says so in its note, and files the proposals; the cause of a pair is named in the note', async (t) => {
  const R = await H.relay({ RELAY_MANAGER_WATCH_SECONDS: '1' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  await R.call('POST', '/tickets', { title: 'Something to do', body: 'x', repo });
  const s = (await R.call('POST', '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
  await H.until(async () => (await R.call('GET', '/manager')).body.retro.runs >= 1, 'the retro to start');
  const out = await R.call('POST', '/manager/retro', { proposals: [{ title: 'Rework 1 2: guess', body: '' }, { title: 'Check Six foxtrot in CI', body: 'Why.\nMoves: Review rounds per PR' }] }, token);
  assert.strictEqual(out.status, 200);
  assert.strictEqual(out.body.filed.length, 1, 'the cause block is not a proposal');
  const note = (await R.call('GET', '/chat/office')).body.posts.map((p) => p.text).find((x) => /^Weekly retro/.test(x));
  assert.match(note, /Rewritten soon: could not check \(the history of the repo starts after /);
  assert.doesNotMatch(note, /Rewritten soon: none/);
});

test('a merge whose title starts with a Jira key and then the ticket still maps to the ticket, and a plain title does too', async (t) => {
  const r = repoWith();
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  r.git(10, 'switch', '-qc', 'one');
  r.write('relay/feature.ts', lines(20, 'f').join('\n') + '\n');
  r.git(10, 'add', '-A'); r.git(10, 'commit', '-qm', 'feature');
  r.git(10, 'switch', '-q', 'main');
  r.merge(10, 1, 'one', 'B58-7 2262: The feature');
  r.git(9, 'switch', '-qc', 'two');
  r.write('relay/feature.ts', lines(20, 'g').join('\n') + '\n');
  r.git(9, 'add', '-A'); r.git(9, 'commit', '-qm', 'rework');
  r.git(9, 'switch', '-q', 'main');
  r.merge(9, 2, 'two', 'B58-8: The rework');
  const out = await reader.read({ dir: r.dir, from: NOW - 14 * DAY, to: NOW });
  assert.strictEqual(out.ok, true, out.why);
  assert.deepStrictEqual(out.pairs.map((p) => p.tickets), [{ earlier: '2262', later: 'B58-8' }]);
});
