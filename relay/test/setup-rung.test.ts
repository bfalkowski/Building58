// The trust rung that lets Autopilot merge a Dockerfile, compose or CI PR (relay/setup-rung.ts, ticket 2119 part 2):
// with the rung on, a PR that adds one CI step merges after both reviews; a security review that refuses, a red CI, a
// different commit, a file only a person merges, and the rung off each keep it from merging.
import test from 'node:test';
import assert from 'node:assert';
import * as rung from '../setup-rung.ts';
import { forPr, lockedOf, forPersonMerge } from '../autopilot-plan.ts';
import { nextMove } from '../pr-watch-plan.ts';
import { whoMerges } from '../ready-plan.ts';
import { listOf } from '../needs-you-plan.ts';
import * as config from '../config.ts';

const H = 'a'.repeat(40), H2 = 'b'.repeat(40);
const LINK = 'https://github.com/acme/room/pull/7';
const WF = '.github/workflows/ci.yml';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const pr = (over = {}) => ({ state: 'OPEN', headRefOid: H, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN, ...over });
const merge = { kind: 'merge', commit: H, posted: 'https://x' };
const diff = (file, lines) => 'diff --git a/' + file + ' b/' + file + '\n--- a/' + file + '\n+++ b/' + file + '\n@@ -10,0 +10,' + lines.length + ' @@\n' + lines.map((l) => '+' + l).join('\n') + '\n';
const step = diff(WF, ['      - run: bun run lint']);
const widen = diff(WF, ['permissions:', '  issues: write']);
async function act(files, d, { on = true, own = true, head = H, p = pr(), v = merge } = {}) {
  rung.forget();
  const mode = await rung.look(LINK, head, files, own, async () => d, on);
  return forPr(p, files, v, 1, 3, false, undefined, false, 'main', own, mode).act;
}

test('the rung is off by default', () => {
  assert.strictEqual(config.get('autopilotSetupFiles'), false);
});

test('with the rung on, one added CI step merges after both reviews, and each missing condition keeps it from merging', async () => {
  assert.strictEqual(await act([WF], step), 'merge');
  assert.strictEqual(await act(['Dockerfile'], diff('Dockerfile', ['RUN echo ok'])), 'merge', 'the Dockerfile, which locked before, merges too');
  assert.strictEqual((await act([WF], widen)), 'person', 'a security review that refuses goes to the person');
  assert.strictEqual(await act([WF], step, { v: { ...merge, commit: H2 } }), 'wait', 'a review of a different commit waits');
  assert.notStrictEqual(await act([WF], step, { p: pr({ statusCheckRollup: RED }) }), 'merge', 'a red CI does not merge');
  assert.notStrictEqual(await act([WF], step, { v: { kind: 'fix', commit: H, posted: 'https://x' } }), 'merge', 'a normal review that says fix does not merge');
});

test('with the rung off, a Dockerfile or compose PR goes to the person, and a workflow PR keeps today\'s path', async () => {
  assert.strictEqual(await act(['Dockerfile'], diff('Dockerfile', ['RUN echo ok']), { on: false }), 'person');
  assert.strictEqual(await act(['compose.yaml'], diff('compose.yaml', ['  a: b']), { on: false }), 'person');
  assert.strictEqual(await act([WF], step, { on: false }), 'merge');
  assert.strictEqual(await act(['Dockerfile'], diff('Dockerfile', ['RUN echo ok']), { own: false }), 'merge', 'another repo is not the room\'s setup');
});

test('a file only a person merges still goes to the person with the rung on', async () => {
  for (const f of ['CLAUDE.md', 'docs/constitution.md', 'eslint.config.js', 'eslint-local.js', 'package.json', 'docker/start.sh']) {
    assert.strictEqual(await act([WF, f], step.concat(diff(f, ['x']))), 'person', f);
  }
  assert.deepStrictEqual(lockedOf([WF, 'CLAUDE.md'], true, 'cleared'), ['CLAUDE.md']);
});

test('an answer is kept for one head, a head never looked at is held, and an unreadable diff is held', async () => {
  rung.forget();
  assert.strictEqual(await rung.look(LINK, H, [WF], true, async () => step, true), 'cleared');
  assert.strictEqual(rung.modeFor(LINK, H, [WF], true, true), 'cleared');
  assert.strictEqual(rung.modeFor(LINK, H2, [WF], true, true), 'held', 'a different commit borrows nothing');
  assert.strictEqual(await rung.look(LINK, H2, [WF], true, async () => { throw new Error('gh failed'); }, true), 'held');
  assert.deepStrictEqual(lockedOf([WF], true, 'held'), [WF]);
  assert.strictEqual(rung.itemOf(LINK, H2, true), null);
});

test('a merge leaves a low Needs you item with the diff of the files', async () => {
  rung.forget();
  await rung.look(LINK, H, ['Dockerfile', 'relay/a.ts'], true, async () => diff('Dockerfile', ['RUN echo ok']) + diff('relay/a.ts', ['x']), true);
  assert.strictEqual(rung.itemOf(LINK, H, true), null, 'a file outside the three kinds is refused, so there is no item');
  await rung.look(LINK, H2, ['Dockerfile'], true, async () => diff('Dockerfile', ['RUN echo ok']), true);
  const got = rung.itemOf(LINK, H2, true);
  assert.deepStrictEqual(got.files.map((f) => f.file), ['Dockerfile']);
  const items = listOf({ setupMerges: [{ id: 'setup-merged|' + LINK, pr: LINK, ticket: '2119', head: H2, files: got.files }, { id: 'x', pr: 'nope', files: [] }] });
  const mine = items.filter((i) => i.kind === 'setup-merged');
  assert.strictEqual(mine.length, 1);
  assert.match(mine[0].line, /Autopilot merged PR 7, which changes Dockerfile/);
  assert.match(mine[0].files[0].diff, /RUN echo ok/);
});

test('a merge by Autopilot is recorded, one by the person is not, the list keeps 20, and a rung turned off records nothing', async () => {
  rung.forget();
  await rung.look(LINK, H, ['Dockerfile'], true, async () => diff('Dockerfile', ['RUN echo ok']), true);
  assert.deepStrictEqual(rung.record([], LINK, '2119', H, 'you', true), [], 'the person\'s own merge leaves no item');
  assert.deepStrictEqual(rung.record([], LINK, '2119', H, 'Autopilot', false), [], 'the rung off leaves none');
  assert.deepStrictEqual(rung.record([], LINK, '2119', H2, 'Autopilot', true), [], 'a head never looked at leaves none');
  const one = rung.record([], LINK, '2119', H, 'Autopilot', true);
  assert.strictEqual(one.length, 1);
  assert.strictEqual(one[0].id, 'setup-merged|' + LINK + '|' + H.slice(0, 12));
  const many = Array.from({ length: 25 }, (_, i) => ({ id: 'x' + i })).reduce((list) => rung.record(list, LINK, null, H, 'Autopilot', true), [] as any[]);
  assert.strictEqual(many.length, 20);
});

test('the refusals of a held head are kept for that head and shown in the hand-over reason', async () => {
  rung.forget();
  assert.deepStrictEqual(rung.refusalsFor(LINK, H, true), [], 'a head never looked at has none');
  await rung.look(LINK, H, [WF], true, async () => widen, true);
  const got = rung.refusalsFor(LINK, H, true);
  assert.ok(got.length > 0 && got.every((r) => r.rule && r.file === WF && r.line > 0), JSON.stringify(got));
  assert.deepStrictEqual(rung.refusalsFor(LINK, H2, true), [], 'a different commit borrows none');
  assert.deepStrictEqual(rung.refusalsFor(LINK, H, false), [], 'the rung off shows none');
  const why = forPersonMerge(pr(), [WF], merge, { act: 'wait', why: 'Waiting.' }, got);
  assert.match(why.why, new RegExp(got[0].rule + ' ' + WF.replace(/\./g, '\\.') + ':' + got[0].line));
  assert.doesNotMatch(forPersonMerge(pr(), [WF], merge, { act: 'wait', why: 'Waiting.' }, []).why, /refus/i, 'no refusals, no extra words');
  await rung.look(LINK, H2, [WF], true, async () => step, true);
  assert.deepStrictEqual(rung.refusalsFor(LINK, H2, true), [], 'a cleared head has none');
});

test('with the rung clearing a Dockerfile PR, the watch and the ready note do not say only a person merges it', () => {
  const files = ['Dockerfile'];
  const move = (setup) => nextMove({
    pr: pr(), task: { state: 'in_review', autopilot: false }, dev: { state: 'idle' }, unpushed: null,
    review: { head: H, running: false }, verdict: merge, files, own: true, leadMerges: true, setup,
  });
  assert.strictEqual(move(undefined).cause, 'protected', 'rung off: the person');
  assert.strictEqual(move('held').cause, 'protected', 'held: the person');
  assert.notStrictEqual(move('cleared').cause, 'protected', 'cleared: not the person');
  assert.match(whoMerges(files, { autopilot: true, own: true }), /^the person/);
  assert.match(whoMerges(files, { autopilot: true, own: true, setup: 'held' }), /^the person/);
  assert.match(whoMerges(files, { autopilot: true, own: true, setup: 'cleared' }), /^Autopilot/);
});

test('the PR watch asks the rung for the mode of the head it reads, and only when it has the files', async () => {
  const { setupOf } = await import('../pr-watch.ts');
  const own = process.cwd();
  const task = { pr: LINK, repo: own };
  rung.forget();
  {
    assert.strictEqual(setupOf(task, H, ['Dockerfile'], true), 'held', 'a head never looked at is held');
    await rung.look(LINK, H, ['Dockerfile'], true, async () => diff('Dockerfile', ['RUN echo ok']), true);
    assert.strictEqual(setupOf(task, H, ['Dockerfile'], true), 'cleared');
    assert.strictEqual(setupOf(task, H2, ['Dockerfile'], true), 'held', 'a different head borrows nothing');
    assert.strictEqual(setupOf(task, H, null, true), undefined, 'no files, no mode');
  }
});

test('the hand-over reason cuts the refusals at three, counts the rest, and leaves a missing file out', () => {
  const r = (rule, file?, line?) => ({ rule, file: file || '', line: line || 0, text: '' });
  const w = { act: 'wait', why: 'Waiting.' };
  const four = forPersonMerge(pr(), [WF], merge, w, [r('a', 'f1', 1), r('b', 'f2', 2), r('c', 'f3', 3), r('d', 'f4', 4)]).why;
  assert.match(four, /refused: a f1:1; b f2:2; c f3:3 and 1 more\./);
  assert.doesNotMatch(four, /f4/);
  assert.match(forPersonMerge(pr(), [WF], merge, w, [r('unreadable')]).why, /refused: unreadable\./);
  assert.doesNotMatch(forPersonMerge(pr(), [WF], merge, w, []).why, /refused/);
});
