// The main-red rows (relay/main-red-rules.ts): each row acts on its case and refuses the near miss, and names a counted jam kind.
import test from 'node:test';
import assert from 'node:assert';
import { nextMove, needsOf, jamOf, ROWS } from '../main-red-rules.ts';
import { JAM_KINDS } from '../metrics-plan.ts';

const NOW = Date.parse('2026-12-29T12:00:00Z'), MIN = 60000;
const rec = (o?) => Object.assign({ url: 'https://github.com/o/r/actions/runs/9', workflow: 'CI', at: new Date(NOW - 40 * MIN).toISOString(), tests: { names: ['a.test.ts > x'], files: [] }, reran: false, seenNotRed: false, second: false, seen: NOW - 40 * MIN }, o);
const facts = (o?) => Object.assign({ rec: rec(), red: true, fresh: false, network: false, known: null, fix: null, now: NOW, waits: { unbuiltMs: 15 * MIN } }, o);
const move = (f, phase) => (nextMove(f, phase) || {}).row || null;

test('every row names a counted jam kind, and a row that acts is the relay, one that raises an item is the person', () => {
  for (const r of ROWS) assert.ok(Object.hasOwn(JAM_KINDS, r.jam), r.id);
  for (const r of ROWS) assert.strictEqual(r.owner, r.phase === 'needs' ? 'person' : 'relay', r.id);
  for (const r of ROWS) assert.strictEqual(r.pr, 'none', r.id);
  assert.strictEqual(jamOf('rerun-network'), 'network-rerun');
  assert.strictEqual(jamOf('rerun-known'), 'main-red');
  assert.strictEqual(jamOf('nothing'), 'other');
});

test('rerun rows: a new run is rerun by its cause, a run already rerun or not new is not', () => {
  const fresh = (o?) => facts({ fresh: true, ...o });
  assert.strictEqual(move(fresh({ network: true }), 'look'), 'rerun-network');
  assert.strictEqual(move(fresh({ known: { id: 'T-1' } }), 'look'), 'rerun-known');
  assert.strictEqual(move(fresh(), 'look'), 'rerun-unknown');
  assert.strictEqual(move(fresh({ rec: rec({ reran: true }) }), 'look'), null);
  assert.strictEqual(move(facts({ known: { id: 'T-1' } }), 'look'), 'file-fix');
});

test('file-fix: no fix is filed once the rerun settled, not while it waits, and not when a fix is named', () => {
  assert.strictEqual(move(facts({ rec: rec({ reran: true }) }), 'look'), null);
  assert.strictEqual(move(facts({ rec: rec({ reran: true, ticket: 'T-1' }) }), 'look'), 'file-fix');
  assert.strictEqual(move(facts({ rec: rec({ reran: true, refused: true }) }), 'look'), 'file-fix');
  assert.strictEqual(move(facts({ rec: rec({ fix: 'T-2' }) }), 'look'), null);
});

test('replace-fix: a fix that cannot start and nobody builds is replaced; a built, started or own one is not', () => {
  const f = (fix, o?) => facts({ rec: rec({ fix: 'T-2' }), fix: Object.assign({ working: false, status: 'ready', own: false, canStart: false }, fix), ...o });
  assert.strictEqual(move(f({}), 'watch'), 'replace-fix');
  assert.strictEqual(move(f({ working: true }), 'watch'), null);
  assert.strictEqual(move(f({ canStart: true }), 'watch'), null);
  assert.strictEqual(move(f({ own: true }), 'watch'), null);
  assert.strictEqual(move(f({ status: 'started' }), 'watch'), null);
});

test('after rows: a passed rerun files a flake once, a red again run is told once and then gets its fix', () => {
  const r = (o?) => rec({ reran: true, ...o });
  assert.strictEqual(move(facts({ red: false, rec: r({ passed: true }) }), 'after'), 'file-fix-passed');
  assert.strictEqual(move(facts({ red: false, rec: r({ passed: true, network: true }) }), 'after'), null);
  assert.strictEqual(move(facts({ red: false, rec: r({ passed: true, fix: 'T-3' }) }), 'after'), null);
  assert.strictEqual(move(facts({ rec: r({ seenNotRed: true }) }), 'after'), 'red-again');
  assert.strictEqual(move(facts({ rec: r({ rerunAt: NOW - MIN }) }), 'after'), null);
  assert.strictEqual(move(facts({ rec: r({ rerunAt: NOW - 16 * MIN }) }), 'after'), 'red-again');
  assert.strictEqual(move(facts({ rec: r({ seenNotRed: true, second: true }) }), 'after'), 'file-fix-again');
  assert.strictEqual(move(facts({ rec: r({ seenNotRed: true, second: true, fix: 'T-3' }) }), 'after'), null);
  assert.strictEqual(move(facts({ rec: r({ seenNotRed: true, refused: true }) }), 'after'), null);
});

test('a row skipped in this pass is not tried again', () => {
  assert.strictEqual(nextMove(facts({ rec: rec({ reran: true, refused: true }) }), 'look', new Set(['file-fix'])), null);
});

test('needs rows: the first case of the record shows, and each waits for its time', () => {
  const line = (o, extra?) => (needsOf(facts({ rec: rec(o), ...extra })) || {} as any).line || null;
  assert.match(line({ refused: true }), /gh refused the rerun/);
  assert.match(line({ fix: 'T-4', second: true }), /T-4 is the fix/);
  assert.strictEqual(line({ fix: 'T-4' }), null);
  assert.match(line({ fix: 'T-4', idleSince: NOW - 16 * MIN }), /no task has built it for 16 minutes/);
  assert.strictEqual(line({ fix: 'T-4', idleSince: NOW - 5 * MIN }), null);
  assert.match(line({}), /no task builds a fix/);
  assert.strictEqual(line({}, { now: NOW - 20 * MIN }), null);
});

test('fix-waits-on-you: a fix PR that waits only on the person names the PR on Needs you, with no PR it says nothing', () => {
  const PR = 'https://github.com/o/r/pull/2477';
  const item = (o?) => needsOf(facts({ rec: rec({ fix: 'T-4', ...o }) })) as any;
  assert.match(item({ mergePr: PR }).line, /PR #2477 of T-4 fixes it, is reviewed and waits only for your merge\. Every other merge waits/);
  assert.strictEqual(item({ mergePr: PR }).pr, PR);
  assert.strictEqual(item({}), null);
  assert.strictEqual(item({ mergePr: undefined }), null);
});
