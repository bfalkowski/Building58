// Which skill steps a Dev ran, measured from a sample transcript (relay/skill-steps.ts, relay/seat-steps.ts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as seatSteps from '../seat-steps.ts';
import * as skillSteps from '../skill-steps.ts';
import * as plan from '../metrics-plan.ts';

const WANT = ['mattpocock-skills:implement', 'mattpocock-skills:code-review', 'pstack:blast-radius', 'mattpocock-skills:pr'];
const BRIEF = 'Before you open the PR, run mattpocock-skills:code-review on your diff, then pstack:blast-radius (read /x/skills/blast-radius/SKILL.md), then mattpocock-skills:pr.';
const typed = (name) => '<command-message>' + name + '</command-message>\n<command-name>/' + name + '</command-name>\n<command-args>' + BRIEF + '</command-args>';

function transcript(first, calls) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-steps-'));
  const lines: any[] = [{ type: 'user', uuid: 'u0', message: { role: 'user', content: first } }];
  calls.forEach(([name, input], i) => lines.push({ type: 'assistant', uuid: 'a' + i, message: { id: 'm' + i, role: 'assistant', content: [{ type: 'tool_use', id: 't' + i, name, input }] } }));
  const file = path.join(dir, 's.jsonl');
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const got = seatSteps.read(file, { steps: false, calls: true, cwd: '/w' });
  assert.deepStrictEqual(seatSteps.read(file, { steps: false }).events, [], 'a read that does not ask for the calls keeps none of them');
  fs.rmSync(dir, { recursive: true, force: true });
  return { got, measure: skillSteps.measure(got.events, got.first, WANT) };
}

test('a typed command, a Skill call and a full SKILL.md read each count, in order, before the PR', () => {
  const { got, measure } = transcript(typed('mattpocock-skills:implement'), [
    ['Skill', { skill: 'mattpocock-skills:code-review' }],
    ['Bash', { command: 'cat /x/skills/blast-radius/SKILL.md' }],
    ['Bash', { command: 'gh pr create --title x' }]
  ]);
  assert.strictEqual(got.skills, 1, 'the Skill call count is the one Metrics already keeps');
  assert.deepStrictEqual(measure, { asked: WANT, ran: WANT.slice(0, 3), pr: true, review: true, owes: false, verify: false });
});

test('a part of a SKILL.md, a review after the PR and a PR with no review do not count as a self-review', () => {
  const partial = transcript(BRIEF, [['Bash', { command: 'head -40 /x/skills/blast-radius/SKILL.md' }], ['Read', { file_path: '/x/skills/blast-radius/SKILL.md', limit: 40 }], ['Bash', { command: 'gh pr create --title x' }]]);
  assert.deepStrictEqual(partial.measure.ran, [], 'head and a Read with a limit are partial reads');
  assert.deepStrictEqual(partial.measure.asked, WANT.slice(1));
  assert.strictEqual(partial.measure.review, false);
  const late = transcript(BRIEF, [['Bash', { command: 'gh pr create --title x' }], ['Skill', { skill: 'code-review' }]]);
  assert.deepStrictEqual(late.measure.ran, ['mattpocock-skills:code-review']);
  assert.strictEqual(late.measure.review, false, 'a review after the PR is open is not a self-review');
  const whole = transcript(BRIEF, [['Read', { file_path: '/x/skills/blast-radius/SKILL.md' }], ['Agent', { description: 'review', prompt: 'Run mattpocock-skills:code-review on the diff' }]]);
  assert.deepStrictEqual(whole.measure.ran, ['mattpocock-skills:code-review', 'pstack:blast-radius']);
  assert.deepStrictEqual(whole.measure.pr, false);
  assert.strictEqual(whole.measure.review, true, 'with no PR yet, a review that ran counts');
});

test('the share of PRs with no self-review is kept per session and ticket, and is in the answer and the CSV', () => {
  const store = plan.blank(), now = Date.now(), ago = (h) => now - h * 3600 * 1000;
  const ok = { asked: [], ran: ['mattpocock-skills:code-review'], pr: true, review: true };
  const bad = { asked: ['mattpocock-skills:code-review'], ran: [], pr: true, review: false };
  assert.strictEqual(plan.noteSkills(store, 'd1', 'dev', ago(2), 1, ok, '1'), true);
  assert.strictEqual(plan.noteSkills(store, 'd2', 'dev', ago(2), 0, bad, '2'), true);
  assert.strictEqual(plan.noteSkills(store, 'd3', 'dev', ago(2), 0, { ...bad, pr: false }, '3'), true);
  assert.strictEqual(plan.noteSkills(store, 'r1', 'reviewer', ago(2), 0, bad, '4'), true);
  assert.strictEqual(plan.noteSkills(store, 'd2', 'dev', ago(2), 0, bad, '2'), false, 'the same record is no change');
  assert.strictEqual(plan.noteSkills(store, 'd2', 'dev', ago(2), 0, { ...bad, review: true }, '2'), true);
  assert.strictEqual(plan.noteSkills(store, 'd2', 'dev', ago(2), 0, bad, '2'), true);
  assert.strictEqual(store.skills.find((x) => x.id === 'd2').ticket, '2');
  assert.strictEqual(store.skills.find((x) => x.id === 'r1').steps, undefined, 'only a Dev is measured');
  const d = plan.build({ now, range: '7d', skills: store.skills });
  assert.deepStrictEqual(d.skills.selfReview, { prs: 2, without: 1, share: 50 });
  assert.ok(plan.csv(d).split('\n').includes('self_review,,dev,prs_without,1'));
  assert.deepStrictEqual(plan.build({ now, range: '7d' }).skills.selfReview, { prs: 0, without: 0, share: null });
});

test('a Dev change owes verify when it edits office/ or relay/ at the top of its checkout, outside tests and the bake, and the call or the file read pays it', () => {
  const owing = transcript(BRIEF, [['Edit', { file_path: '/w/relay/metrics.ts' }], ['Skill', { skill: 'verify' }]]);
  assert.strictEqual(owing.measure.owes, true);
  assert.strictEqual(owing.measure.verify, true);
  const read = transcript(BRIEF, [['Write', { file_path: '/w/office/metrics.js' }], ['Read', { file_path: '/w/.claude/skills/verify/SKILL.md' }]]);
  assert.deepStrictEqual([read.measure.owes, read.measure.verify], [true, true]);
  const skipped = transcript(BRIEF, [['Edit', { file_path: '/w/office/room.js' }]]);
  assert.deepStrictEqual([skipped.measure.owes, skipped.measure.verify], [true, false]);
  for (const input of [{ file_path: 'relay/test-helper.js' }, { file_path: '/w/relay/test-helper.js' }, { file_path: '/w/relay/my file.js' }, { file_path: 'office/a.js' }]) {
    assert.strictEqual(transcript(BRIEF, [['Edit', input]]).measure.owes, true, JSON.stringify(input) + ' owes');
  }
  const note = transcript(BRIEF, [['NotebookEdit', { notebook_path: '/w/relay/n.ipynb' }]]);
  assert.strictEqual(note.measure.owes, true, 'NotebookEdit reads notebook_path');
  for (const file of ['/w/relay/test/a.test.js', '/w/office/baked/x.glb', '/w/docs/guide/a.html', '/w/shared/a.js', '/w/docs/relay/a.md', '/w/worlds/x/office/a.js', '/elsewhere/relay/a.js', '/w/../w2/relay/a.js', 'docs/relay/a.md']) {
    const t = transcript(BRIEF, [['Edit', { file_path: file }], ['Skill', { skill: 'verify' }]]);
    assert.deepStrictEqual([t.measure.owes, t.measure.verify], [false, false], file + ' owes none, so a verify call is not counted as owed');
  }
  assert.strictEqual(skillSteps.owesVerify('/w/relay/a.js'), false, 'with no checkout root, an absolute path owes none');
});

test('Skill calls are counted by name, a name that is not a plain name is dropped, and the counts add up by role', () => {
  const { got } = transcript(BRIEF, [['Skill', { skill: 'verify' }], ['Skill', { skill: 'verify' }], ['Skill', { skill: 'pstack:recall' }], ['Skill', { skill: 'x y\nSECRET' }], ['Skill', {}]]);
  assert.deepStrictEqual(got.names, { verify: 2, 'pstack:recall': 1 });
  assert.strictEqual(got.skills, 5, 'the total still counts every call');
  const store = plan.blank(), now = Date.now(), ago = (h) => now - h * 3600 * 1000;
  const owes = { asked: [], ran: [], pr: true, review: true, owes: true, verify: true };
  plan.noteSkills(store, 'd1', 'dev', ago(2), 2, owes, '1', { verify: 2, bad: 0, 'a b': 3 });
  plan.noteSkills(store, 'd2', 'dev', ago(2), 0, { ...owes, verify: false }, '2', {});
  plan.noteSkills(store, 'd3', 'dev', ago(2), 0, { ...owes, owes: false }, '3', {});
  plan.noteSkills(store, 'r1', 'reviewer', ago(2), 1, null, '4', { 'mattpocock-skills:code-review': 1 });
  assert.strictEqual(plan.noteSkills(store, 'd1', 'dev', ago(2), 2, owes, '1', { verify: 3 }), true, 'a later name count is a change');
  assert.strictEqual(plan.noteSkills(store, 'd1', 'dev', ago(2), 2, owes, '1', { verify: 3 }), false);
  const s = plan.build({ now, range: '7d', skills: store.skills }).skills;
  assert.deepStrictEqual(s.names.dev, { verify: 3 });
  assert.deepStrictEqual(s.names.reviewer, { 'mattpocock-skills:code-review': 1 });
  assert.deepStrictEqual(s.verifyOwed, { sessions: 3, owed: 2, ran: 1 });
  const csv = plan.csv(plan.build({ now, range: '7d', skills: store.skills }));
  assert.match(csv, /skill_calls_by_name,,dev verify,calls,3/);
  assert.match(csv, /verify_owed,,dev,sessions_owing_ran,1/);
});

test('a skill named like an Object.prototype key is counted by name, in the read, the record and the totals', () => {
  const odd = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'];
  const { got } = transcript(BRIEF, [...odd, ...odd, 'constructor'].map((skill) => ['Skill', { skill }]));
  const want: any = Object.fromEntries(odd.map((k) => [k, 2]));
  want.constructor = 3;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(got.names)), JSON.parse(JSON.stringify(want)));
  assert.strictEqual(Object.keys(got.names).length, 5, 'each name is its own key');
  const store = plan.blank(), now = Date.now();
  plan.noteSkills(store, 'd1', 'dev', now - 3600000, 11, null, '1', got.names);
  plan.noteSkills(store, 'd2', 'dev', now - 3600000, 11, null, '2', got.names);
  const s = plan.build({ now, range: '7d', skills: JSON.parse(JSON.stringify(store.skills)) }).skills.names.dev;
  assert.strictEqual(s.constructor, 6);
  assert.strictEqual(s.toString, 4);
  assert.strictEqual(Object.getOwnPropertyDescriptor(s, '__proto__').value, 4);
  assert.match(plan.csv(plan.build({ now, range: '7d', skills: store.skills })), /skill_calls_by_name,,dev constructor,calls,6/);
});

test('1329: a PR whose task was handed over with no-self-review counts under PRs with no self-review, though its session ran the skill', () => {
  const store = plan.blank(), now = Date.now(), ago = (h) => now - h * 3600 * 1000;
  const ok = { asked: [], ran: ['mattpocock-skills:code-review'], pr: true, review: true };
  plan.noteSkills(store, 'd1', 'dev', ago(2), 1, ok, '1');
  plan.noteSkills(store, 'd2', 'dev', ago(2), 1, ok, '2');
  const run = (ticket, reason) => ({ task: 't' + ticket, ticket, startedAt: new Date(ago(3)).toISOString(), handed: { reason, at: new Date(ago(1)).toISOString() }, verdicts: [] });
  const d = plan.build({ now, range: '7d', skills: store.skills, runs: [run('2', 'no-self-review'), run('1', 'protected-file')] });
  assert.deepStrictEqual(d.skills.selfReview, { prs: 2, without: 1, share: 50 });
});

test('1627: a task handed over for another reason first still counts under PRs with no self-review once no-self-review is handed over', async () => {
  const runs = await import('../autopilot-runs.ts');
  const store = plan.blank(), now = Date.parse('2026-12-16T12:00:00Z'), ago = (h) => now - h * 3600 * 1000;
  const ok = { asked: [], ran: ['mattpocock-skills:code-review'], pr: true, review: true };
  plan.noteSkills(store, 'd1', 'dev', ago(2), 1, ok, '1');
  const run = runs.start({ task: 't1', ticket: '1', kind: 'bug', at: ago(3) });
  runs.hand(run, 'protected-file', ago(2));
  runs.hand(run, 'no-self-review', ago(1));
  assert.strictEqual(run.handed.reason, 'protected-file', 'the first hand-over reason is kept');
  const d = plan.build({ now, range: '7d', skills: store.skills, runs: [JSON.parse(JSON.stringify(run))] });
  assert.deepStrictEqual(d.skills.selfReview, { prs: 1, without: 1, share: 100 });
});

test('gh pr create counts as the PR only as the command run, and a read before it in the same command still counts', () => {
  const pr = (command) => transcript(BRIEF, [['Bash', { command }]]).measure.pr;
  for (const command of ['gh pr create --title x', 'git push && gh pr create --fill', 'cd /w; gh pr create', 'GH_TOKEN=x gh pr create --title x', 'echo hi\ngh pr create']) assert.strictEqual(pr(command), true, command);
  for (const command of ['gh pr create --help', 'echo gh pr create', 'grep -r "gh pr create" docs', 'gh pr create -h', 'gh pr list']) assert.strictEqual(pr(command), false, command);
  const both = transcript(BRIEF, [['Bash', { command: 'cat /x/skills/blast-radius/SKILL.md && gh pr create --title x' }]]);
  assert.deepStrictEqual([both.measure.ran, both.measure.pr], [['pstack:blast-radius'], true], 'the read is recorded as well as the PR');
});

test('an Agent call counts the one skill it is for, a bare Skill name counts as the full name, and an offset read, the Task tool and a /name text are measured', () => {
  const ran = (calls, first = BRIEF) => transcript(first, calls).measure.ran;
  assert.deepStrictEqual(ran([['Agent', { subagent_type: 'code-review', prompt: 'go' }]]), ['mattpocock-skills:code-review'], 'a short name as the subagent type');
  assert.deepStrictEqual(ran([['Task', { description: 'review', prompt: 'Run mattpocock-skills:code-review on the diff' }]]), ['mattpocock-skills:code-review'], 'the Task tool name');
  assert.deepStrictEqual(ran([['Agent', { prompt: 'Do not run mattpocock-skills:code-review here' }]]), [], 'a prompt that says not to run it');
  assert.deepStrictEqual(ran([['Agent', { prompt: 'never use pstack:blast-radius' }]]), []);
  assert.deepStrictEqual(ran([['Agent', { prompt: BRIEF }]]), [], 'a whole brief passed on names several skills, so none counts');
  assert.deepStrictEqual(ran([['Skill', { skill: 'code-review' }]]), ['mattpocock-skills:code-review'], 'a bare name');
  assert.deepStrictEqual(ran([['Read', { file_path: '/x/skills/blast-radius/SKILL.md', offset: 5 }]]), [], 'a Read from an offset above 1 is partial');
  assert.deepStrictEqual(ran([['Read', { file_path: '/x/skills/blast-radius/SKILL.md', offset: 1 }]]), ['pstack:blast-radius'], 'offset 1 is the whole file');
  assert.deepStrictEqual(ran([], '/mattpocock-skills:implement do it'), ['mattpocock-skills:implement'], 'a typed command given as /name text');
});
