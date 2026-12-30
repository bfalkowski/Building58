// The round-3 gate and the merge-of-main rule (T-610): pure plans, and a real git repo for the diff compare.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, execFile } from 'child_process';
import { gateOf, chaseStep, findingsOf, GATE_MINUTES } from '../round-gate.ts';
import { sameOwnChanges, noteMerge, roundsLine } from '../main-merge.ts';

const F = [{ id: 'a', tag: 'technical' }, { id: 'b', tag: 'functional' }];
const base = { findings: F, answers: {}, askedAt: 0, now: 1000 };

test('rounds 1 and 2 have no gate', () => {
  for (const round of [1, 2]) assert.strictEqual(gateOf(Object.assign({ round }, base)).gated, false);
});

test('at round 3 a finding goes to the Lead or the PM by its tag', () => {
  assert.deepStrictEqual(gateOf(Object.assign({ round: 3 }, base)).open, [{ id: 'a', to: 'lead' }, { id: 'b', to: 'pm' }]);
});

test('follow-up answers let the PR merge; one fix answer keeps it from merging', () => {
  const all = gateOf(Object.assign({ round: 3 }, base, { answers: { a: 'follow-up', b: 'follow-up' } }));
  assert.strictEqual(all.mergeReady, true);
  const one = gateOf(Object.assign({ round: 3 }, base, { answers: { a: 'fix', b: 'follow-up' } }));
  assert.deepStrictEqual([one.mergeReady, one.fix], [false, ['a']]);
});

test('after 10 minutes with no answer, a finding that is not blocking becomes a follow-up; a blocking one stays open', () => {
  const late = { round: 4, findings: [{ id: 'a', tag: 'technical' }, { id: 'c', tag: 'technical', blocking: true }], answers: {}, askedAt: 0 };
  assert.strictEqual(gateOf(Object.assign({}, late, { now: GATE_MINUTES * 60000 - 1 })).followUp.length, 0);
  const g = gateOf(Object.assign({}, late, { now: GATE_MINUTES * 60000 }));
  assert.deepStrictEqual([g.followUp, g.open], [['a'], [{ id: 'c', to: 'lead' }]]);
});

test('a merge of main adds no round and is counted apart', () => {
  const rec: Record<string, any> = { count: 3, mainMerges: 0 };
  noteMerge(rec, 'abc');
  assert.deepStrictEqual([rec.mainMerges, rec.head, rec.count], [1, 'abc', 3]);
  assert.strictEqual(roundsLine(2, 3), '2 rounds, plus 3 merges of main');
  assert.strictEqual(roundsLine(1, 0), '1 round');
});

test('own changes are the same after a merge of main, and differ after a real change', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'main-merge-'));
  const sh = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t'].concat(a), { encoding: 'utf8' }).trim();
  const git = (args) => new Promise<any>((resolve, reject) => execFile('git', ['-C', dir].concat(args), (e, out) => (e ? reject(e) : resolve(out))));
  try {
    sh('init', '-q', '-b', 'main');
    const commit = (f, text?) => { fs.writeFileSync(path.join(dir, f), text || f); sh('add', f); sh('commit', '-qm', f + (text || '')); };
    commit('base');
    sh('checkout', '-q', '-b', 'task'); commit('work');
    const reviewed = sh('rev-parse', 'HEAD');
    sh('checkout', '-q', 'main'); commit('moved');
    sh('update-ref', 'refs/remotes/origin/main', 'main');
    sh('checkout', '-q', 'task'); sh('merge', '-q', '--no-edit', 'main');
    const merged = sh('rev-parse', 'HEAD');
    assert.strictEqual(await sameOwnChanges(git, reviewed, merged, 'origin/main'), true);
    commit('work', 'changed');
    assert.strictEqual(await sameOwnChanges(git, reviewed, sh('rev-parse', 'HEAD'), 'origin/main'), false);
    assert.strictEqual(await sameOwnChanges(git, 'nope', merged, 'origin/main'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a blocking finding on a removed test goes back to the Dev in rounds 1 and 2 and to the Lead at round 3 (1893)', () => {
  const body = '- [test-weak] blocking, technical: relay/test/figures.test.ts is deleted and its 9 tests check nothing else\nVerdict: fix';
  const found = findingsOf(body);
  assert.deepStrictEqual(found.map((f) => [f.tag, f.blocking]), [['technical', true]]);
  for (const round of [1, 2]) {
    const g = gateOf({ round, findings: found, answers: {}, askedAt: 0, now: 99 * 60000 });
    assert.deepStrictEqual([g.gated, g.mergeReady], [false, false], 'round ' + round + ': the verdict stays fix and the Dev answers');
  }
  const r3 = gateOf({ round: 3, findings: found, answers: {}, askedAt: 0, now: 99 * 60000 });
  assert.deepStrictEqual([r3.open, r3.mergeReady], [[{ id: 'f1', to: 'lead' }], false], 'blocking stays open for the Lead, even after 10 minutes');
});

test('a silent Lead is asked once more after the gate minutes, then its terminal is tested once, and a technical finding never waits on the PM', () => {
  const MIN = 60000, now = 100 * MIN;
  const gate = (o) => Object.assign({ askedAt: now - 5 * MIN }, o);
  const lead = [{ id: 'f1', to: 'lead' }], pm = [{ id: 'f2', to: 'pm' }];
  assert.strictEqual(chaseStep(gate({}), lead, now), null, 'control: 5 minutes is too early');
  assert.strictEqual(chaseStep(gate({ askedAt: now - 10 * MIN }), lead, now), 'repeat');
  assert.strictEqual(chaseStep(gate({ askedAt: now - 10 * MIN }), pm, now), null, 'a finding for the PM is not chased through the Lead');
  assert.strictEqual(chaseStep(gate({ askedAt: now - 30 * MIN, repeatedAt: now - 5 * MIN }), lead, now), null, 'one repeat, then it waits again');
  assert.strictEqual(chaseStep(gate({ askedAt: now - 30 * MIN, repeatedAt: now - 10 * MIN }), lead, now), 'test');
  assert.strictEqual(chaseStep(gate({ askedAt: now - 30 * MIN, repeatedAt: now - 20 * MIN, freshAt: now - 10 * MIN }), lead, now), null, 'the test is made once');
  assert.deepStrictEqual(gateOf({ round: 3, findings: [{ id: 'f1', tag: 'technical', blocking: true }], answers: {}, askedAt: 0, now: 99 * MIN }).open, [{ id: 'f1', to: 'lead' }]);
});
