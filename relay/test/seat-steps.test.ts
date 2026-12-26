// relay/seat-steps.ts: a seat's steps and spend, read from a Claude Code transcript.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as seatSteps from '../seat-steps.ts';
import { writeTranscript, REQUEST_USD } from './transcript.fixture.ts';

function home(t) {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-steps-')));
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  return h;
}
const ID = '3d8cf4d9-6a61-47bc-b672-74f78023adfd';
const ID2 = '3d8cf4d9-6a61-47bc-b672-74f78023ae02', ID3 = '3d8cf4d9-6a61-47bc-b672-74f78023ae03';

test('the transcript is found under the config folder, ~/.claude unless the seat has its own', () => {
  assert.strictEqual(seatSteps.fileOf('/a/b.c/S1', ID, '/cfg'), '/cfg/projects/-a-b-c-S1/' + ID + '.jsonl');
  assert.strictEqual(seatSteps.fileOf('/a/S1', ID), path.join(os.homedir(), '.claude', 'projects', '-a-S1', ID + '.jsonl'));
  assert.strictEqual(seatSteps.fileOf('/a/S1', '../x'), null, 'a session id is an id, not a path');
});

test('a model gets its own price, not that of a shorter name it starts with', () => {
  assert.strictEqual(seatSteps.priceOf('claude-opus-5-5').model, 'claude-opus-5-5');
  assert.strictEqual(seatSteps.priceOf('claude-opus-5').model, 'claude-opus-5');
  assert.strictEqual(seatSteps.priceOf('claude-opus-5-5[1m]').model, 'claude-opus-5-5');
  assert.strictEqual(seatSteps.priceOf('claude-opus-50'), null);
  assert.strictEqual(seatSteps.priceOf('<synthetic>'), null);
});

test('the cost of a request: input, cache writes for 5 minutes and 1 hour, cache reads and output', () => {
  // Sonnet 5.5 at 2 and 10 dollars a million: 1000*2 + 100*2.5 + 200*4 + 10000*0.2 + 300*10 = 8050.
  const u = { input_tokens: 1000, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 }, cache_read_input_tokens: 10000, output_tokens: 300 };
  assert.ok(Math.abs(seatSteps.costOf('claude-sonnet-5-5', u) - 8050 / 1e6) < 1e-12);
  // With no split of the cache writes, they count as 5 minute ones.
  assert.ok(Math.abs(seatSteps.costOf('claude-sonnet-5-5', { input_tokens: 0, cache_creation_input_tokens: 400 }) - 400 * 2.5 / 1e6) < 1e-12);
  // Haiku 5.5 costs more when one request's prompt is over 100K tokens.
  assert.ok(Math.abs(seatSteps.costOf('claude-haiku-5-5', { input_tokens: 1000, output_tokens: 1000 }) - (1000 * 0.1 + 1000 * 0.5) / 1e6) < 1e-12);
  assert.ok(Math.abs(seatSteps.costOf('claude-haiku-5-5', { input_tokens: 1000, cache_read_input_tokens: 100000, output_tokens: 1000 }) - (1000 * 0.5 + 100000 * 0.05 + 1000 * 2.5) / 1e6) < 1e-12);
  assert.strictEqual(seatSteps.costOf('claude-future-9', { input_tokens: 5 }), null);
});

test('the steps are the brief, what the seat said, ran and got back, and nothing Claude Code added', (t) => {
  const h = home(t);
  const file = writeTranscript(h, '/x/S1', ID, { brief: 'Read the papers.', requests: 2 });
  const r = seatSteps.read(file);
  assert.strictEqual(r.found, true);
  assert.strictEqual(r.worked, true);
  assert.deepStrictEqual(r.steps.map((s) => s.kind), ['brief', 'says', 'runs', 'result', 'says', 'runs', 'result', 'says']);
  assert.strictEqual(r.steps[0].text, 'Read the papers.');
  assert.ok(!/REMINDER-MARK|META-MARK|THINK-MARK|example\.com|pasted_content/.test(JSON.stringify(r.steps)));
  assert.ok(Math.abs(r.usd - 2 * REQUEST_USD) < 1e-12, 'the synthetic message and the repeated lines cost nothing more');
  assert.deepStrictEqual(r.models, ['claude-opus-5-5']);
  const cheap = seatSteps.read(file, { steps: false });
  assert.deepStrictEqual(cheap.steps, []);
  assert.strictEqual(cheap.usd, r.usd);
});

test('a long transcript is cut: each step, and the whole', (t) => {
  const h = home(t);
  const file = writeTranscript(h, '/x/S1', ID, { brief: 'B'.repeat(9000), requests: 300 });
  const r = seatSteps.read(file);
  assert.match(r.steps[0].text, /^B{4000} … \(5000 more characters\)$/);
  assert.strictEqual(r.steps.length, 400);
  assert.strictEqual(r.truncated, true);
  assert.ok(Math.abs(r.usd - 300 * REQUEST_USD) < 1e-9, 'the spend counts the whole transcript');
});

test('a missing or broken transcript reads as not found, or skips its bad lines', (t) => {
  const h = home(t);
  assert.strictEqual(seatSteps.read(path.join(h, 'nope.jsonl')).found, false);
  const file = path.join(h, 'bad.jsonl');
  fs.writeFileSync(file, 'not json\n{"type":"user","message":{"role":"user","content":"Hi"}}\n');
  const r = seatSteps.read(file);
  assert.deepStrictEqual(r.steps, [{ kind: 'brief', text: 'Hi' }]);
  assert.strictEqual(r.worked, false);
});

test('a skill counts once per session however it was run: a Skill call, a read of its SKILL.md, or a Skills run line', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const use = (name, input) => ({ type: 'tool_use', id: 't' + Math.random(), name, input });
  const turn = (...content) => ({ type: 'assistant', uuid: 'u' + Math.random(), message: { id: 'm' + Math.random(), role: 'assistant', content } });
  const names = (...lines) => {
    const file = path.join(dir, 's' + Math.random() + '.jsonl');
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const got = seatSteps.read(file, { steps: false });
    return { names: got.names, skills: got.skills };
  };
  const skillFile = (name) => '/home/x/.claude/plugins/cache/p/mattpocock-skills/1.3.1/skills/engineering/' + name + '/SKILL.md';
  assert.deepStrictEqual(names(turn(use('Read', { file_path: skillFile('implement') }))), { names: { implement: 1 }, skills: 1 }, 'a read of a nested SKILL.md counts');
  assert.deepStrictEqual(names(turn(use('Read', { file_path: skillFile('implement') })), turn(use('Read', { file_path: skillFile('implement'), offset: 20, limit: 5 }))).names, { implement: 1 }, 'reading it twice counts once');
  assert.deepStrictEqual(names(turn({ type: 'text', text: 'Done.\nSkills run: implement, pr' })).names, { implement: 1, pr: 1 }, 'a Skills run line counts each name');
  assert.deepStrictEqual(names(turn(use('Bash', { command: "gh pr create --title t --body - <<'EOF'\nbody\n\nSkills run: `mattpocock-skills:code-review`, tdd (typed) and pr.\nSelf-review: nothing found\nEOF" }))).names, { 'mattpocock-skills:code-review': 1, tdd: 1, pr: 1 }, 'the line in a PR body counts');
  assert.deepStrictEqual(names(turn({ type: 'text', text: 'Skills run: none' })), { names: {}, skills: 0 }, 'none counts nothing');
  assert.deepStrictEqual(names({ type: 'user', message: { role: 'user', content: 'Put a line that starts "Skills run: implement"' } }), { names: {}, skills: 0 }, 'a brief that shows the line counts nothing');
  assert.deepStrictEqual(names(turn(use('Skill', { skill: 'mattpocock-skills:implement' })), turn(use('Read', { file_path: skillFile('implement') })), turn({ type: 'text', text: 'Skills run: implement' })), { names: { 'mattpocock-skills:implement': 1 }, skills: 1 }, 'one skill counted three ways counts once');
  assert.deepStrictEqual(names(turn(use('Read', { file_path: skillFile('implement') })), turn(use('Skill', { skill: 'mattpocock-skills:implement' }))), { names: { implement: 1 }, skills: 1 }, 'a read before the Skill call counts once');
  assert.deepStrictEqual(names(turn({ type: 'text', text: 'Skills run: implement' }), turn(use('Skill', { skill: 'implement' }))), { names: { implement: 1 }, skills: 1 }, 'a line before the Skill call counts once');
  assert.deepStrictEqual(names(turn(use('Read', { file_path: skillFile('implement') })), turn(use('Skill', { skill: 'mattpocock-skills:implement' })), turn(use('Skill', { skill: 'mattpocock-skills:implement' }))), { names: { implement: 1, 'mattpocock-skills:implement': 1 }, skills: 2 }, 'only the first Skill call after a read is the same count; a repeat counts as before');
  assert.deepStrictEqual(names(turn({ type: 'text', text: 'Skills run: none yet\nSkills run: implement then pr' })), { names: {}, skills: 0 }, 'prose after the colon is not a skill name');
  assert.deepStrictEqual(names(turn(use('Skill', { skill: 'pstack:recall' })), turn(use('Skill', { skill: 'pstack:recall' }))).names, { 'pstack:recall': 2 }, 'a repeated Skill call counts as before');
  assert.deepStrictEqual(names(turn(use('Read', { file_path: '/repo/docs/SKILL.md' }))), { names: {}, skills: 0 }, 'a SKILL.md outside a skills folder is not a skill');
});

test('a subagent file cut off mid-line adds only its whole lines, and the rest once it is written', (t) => {
  const h = home(t);
  const file = writeTranscript(h, '/x/S2', ID2, { brief: 'Do it.', requests: 1 });
  const alone = seatSteps.read(file);
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const line = (id) => JSON.stringify({ type: 'assistant', isSidechain: true, message: { id, role: 'assistant', model: 'claude-sonnet-5-5', usage: { input_tokens: 1000000 }, content: [] } });
  const sub = path.join(dir, 'agent-b1.jsonl'), second = line('m2');
  fs.writeFileSync(sub, line('m1') + '\n' + second.slice(0, 40));
  assert.strictEqual(seatSteps.read(file).tokens.input, alone.tokens.input + 1000000, 'the half line is skipped, not an error');
  fs.appendFileSync(sub, second.slice(40) + '\n');
  assert.strictEqual(seatSteps.read(file).tokens.input, alone.tokens.input + 2000000, 'the finished line counts once it is whole');
});

test('subagentBytes grows with a subagent transcript, and is 0 with none', (t) => {
  const h = home(t);
  const file = writeTranscript(h, '/x/S3', ID3, { brief: 'Do it.', requests: 1 });
  assert.strictEqual(seatSteps.subagentBytes(file), 0);
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'agent-c1.jsonl'), 'abc\n');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not counted');
  assert.strictEqual(seatSteps.subagentBytes(file), 4);
  fs.appendFileSync(path.join(dir, 'agent-c1.jsonl'), 'de\n');
  assert.strictEqual(seatSteps.subagentBytes(file), 7);
});

test('a subagent transcript adds to its parent session, with its own model, and not to its steps or turns', (t) => {
  const h = home(t);
  const file = writeTranscript(h, '/x/S1', ID, { brief: 'Do it.', requests: 1 });
  const alone = seatSteps.read(file);
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const usage = { input_tokens: 1000000, output_tokens: 1000000 };
  const line = (id, model) => JSON.stringify({ type: 'assistant', isSidechain: true, message: { id, role: 'assistant', model, usage, content: [{ type: 'text', text: 'SUB-MARK' }] } });
  fs.writeFileSync(path.join(dir, 'agent-a1.jsonl'), [line('m1', 'claude-sonnet-5-5'), line('m1', 'claude-sonnet-5-5')].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'agent-a2.jsonl'), line('m1', 'claude-haiku-5-5') + '\nnot json\n');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  const r = seatSteps.read(file);
  assert.strictEqual(r.subagents, 2);
  assert.ok(Math.abs(r.usd - (alone.usd + (2 + 10) + (0.5 + 2.5))) < 1e-9, 'sonnet and haiku (over its long-context limit) at their own rates, a repeated message once');
  assert.strictEqual(r.tokens.input, alone.tokens.input + 2000000);
  assert.deepStrictEqual(Object.keys(r.byModel).sort(), ['claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.deepStrictEqual(r.steps, alone.steps);
  assert.strictEqual(r.turns, alone.turns);
  assert.ok(!JSON.stringify(r.steps).includes('SUB-MARK'));
});
