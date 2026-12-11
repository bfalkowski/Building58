// What each role's brief says about its Settings skills (relay/skills.ts STEPS): each listed skill at its
// step, a skill with no step where it fits, one that is off the list not at all, and each brief under its
// size. It runs in this process, so the settings file is a throwaway one.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-steps-'));
process.env.RELAY_SETTINGS_FILE = path.join(scratch, 'settings.json');
process.env.RELAY_STATE_DIR = scratch;

function fakeClaude(plugins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  const list = {}, enabled = {};
  for (const [id, names] of Object.entries<any>(plugins)) {
    const at = path.join(dir, 'plugins', 'cache', id.split('@')[1], id.split('@')[0], '1.0.0');
    for (const n of names) {
      fs.mkdirSync(path.join(at, 'skills', n), { recursive: true });
      fs.writeFileSync(path.join(at, 'skills', n, 'SKILL.md'), '---\nname: ' + n + '\ndescription: a skill\n' + (['implement', 'triage', 'to-tickets', 'to-spec', 'grill-with-docs', 'retro'].includes(n) ? 'disable-model-invocation: true\n' : '') + '---\n');
    }
    list[id] = [{ scope: 'user', installPath: at, version: '1.0.0' }];
    enabled[id] = true;
  }
  fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: list }));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: enabled }));
  return dir;
}

test('with the default lists each role\'s brief names each skill at its step, a skill taken off the list is not named, and each brief stays under its size', (t) => {
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': ['implement', 'tdd', 'diagnosing-bugs', 'codebase-design', 'pr', 'code-review', 'writing-for-agents', 'triage', 'to-tickets', 'to-spec', 'grill-with-docs', 'retro'], 'pstack@cursor-plugins': ['blast-radius', 'principle-prove-it-works', 'sharpen', 'recall', 'principle-explain-the-number'] });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(scratch, { recursive: true, force: true }); });
  const skills = require('../skills.ts'), config = require('../config.ts');
  const of = (role) => skills.brief(role);
  const file = path.join(dir, 'plugins', 'cache', 'claude-plugins-official', 'mattpocock-skills', '1.0.0', 'skills', 'implement', 'SKILL.md');
  assert.ok(of('dev').includes('For the whole build, run mattpocock-skills:implement (it cannot be called, so read ' + file + ' and follow it) (it runs tdd at agreed seams, the full suite at the end). When a test fails'), of('dev'));
  assert.ok(!of('dev').includes('Before you write code'), 'tdd is not on the default list, implement runs it');
  assert.ok(of('reviewer').includes('mattpocock-skills:code-review with the ticket body as its spec (bun ' + path.resolve(import.meta.dirname, '..', 'ticket.ts') + ' show, then the number the PR title starts with). Give it this room\'s rules to check: a route change needs its row in relay/api-routes.json and its schema in relay/api-schemas.ts, the PR needs evidence from a real run, and one ticket is one PR, then pstack:blast-radius on the diff.'), of('reviewer'));
  config.set({ values: { devExtraSkills: 'mattpocock-skills:tdd, ' + config.get('devExtraSkills') } });
  assert.ok(of('dev').includes('Before you write code, run mattpocock-skills:tdd (for a code change). When a test fails and the cause is not clear, run mattpocock-skills:diagnosing-bugs. Before you open the PR, run mattpocock-skills:code-review on your own diff against the ticket and CODING_STANDARDS.md, then pstack:blast-radius, then mattpocock-skills:pr for the PR body.'), of('dev'));
  assert.ok(of('dev').includes('Fix what it finds. Start another PR body line "Self-review: " with what you checked and fixed, or "nothing found".'), 'the Dev is told to write a Self-review line');
  assert.ok(!of('reviewer').includes('Self-review'), 'the reviewer is not told about it, so it is not anchored on it');
  assert.ok(of('dev').includes('Use these skills where they fit: mattpocock-skills:codebase-design (for a change of structure), pstack:principle-prove-it-works.'), 'a skill with no step keeps where it fits');
  assert.ok(of('dev').includes('Put a line in the PR body that starts "Skills run: "'));
  assert.ok(of('reviewer').includes('then pstack:blast-radius on the diff.'), of('reviewer'));
  assert.ok(of('reviewer').includes('Put a line in each review comment that starts "Skills run: "'));
  assert.ok(of('pm').includes('When you check a ticket, run pstack:sharpen on it.'), of('pm'));
  assert.ok(of('pm').includes('Use these skills where they fit: mattpocock-skills:writing-for-agents.'));
  assert.ok(of('lead').includes('At the start of each look, run pstack:recall.'), of('lead'));
  const fileOf = (n) => path.join(dir, 'plugins', 'cache', 'claude-plugins-official', 'mattpocock-skills', '1.0.0', 'skills', n, 'SKILL.md');
  const read = (n) => 'mattpocock-skills:' + n + ' (it cannot be called, so read ' + fileOf(n) + ' and follow it)';
  assert.ok(of('pm').includes('On every Triage ticket in the board sort, and before a ticket starts, run ' + read('triage') + '.'), of('pm'));
  assert.ok(of('pm').includes('When an idea becomes tickets, run ' + read('to-tickets') + ' (file each blocking edge with ticket.ts create --blocked-by or ticket.ts blockers).'), of('pm'));
  assert.ok(of('pm').includes('For an idea too big for a few tickets, run ' + read('grill-with-docs') + ' (put what it would write in the ticket body, not in files), then ' + read('to-spec') + '.'), of('pm'));
  for (const role of ['lead', 'manager']) assert.ok(of(role).includes('For a pattern ticket (the same jam more than once), run ' + read('retro') + ' on the session logs, and end with proposed checks, rules or brief changes, filed as tickets.'), of(role));
  assert.ok(require('../manager-brief.ts').managerBrief({ cli: 'x', skills: of('manager') }).includes('For a pattern ticket'), 'the manager session gets it');
  assert.ok(of('coo').includes('Use these skills where they fit: pstack:principle-explain-the-number.'));
  config.set({ reset: ['devExtraSkills'] });
  const limits = { dev: 1100, reviewer: 850, pm: 1500, lead: 800, manager: 800, coo: 300, security: 300 };
  for (const role of skills.ROLES) assert.ok(Buffer.byteLength(of(role)) <= limits[role], role + ' brief is ' + Buffer.byteLength(of(role)) + ' bytes, over ' + limits[role]);

  config.set({ values: { devExtraSkills: '' } });
  assert.ok(of('dev').includes('For the whole build, run mattpocock-skills:implement') && of('dev').includes('Before you open the PR, run mattpocock-skills:code-review on your own diff against the ticket and CODING_STANDARDS.md, then pstack:blast-radius'), 'the coded skills stay when the extras are empty');
  assert.ok(!of('dev').includes('codebase-design'), 'an extra taken off is not named');
  config.set({ values: { pmExtraSkills: 'other:missing' } });
  assert.ok(of('pm').includes('When you check a ticket, run pstack:sharpen on it.') && of('pm').includes('When an idea becomes tickets, run'), 'the PM keeps its coded skills');
  assert.ok(!of('pm').includes('other:missing'), 'an extra the person lacks is skipped');
  config.set({ values: { managerExtraSkills: 'other:missing' } });
  assert.ok(of('manager').includes('For a pattern ticket') && !of('manager').includes('other:missing'), 'the manager keeps its coded skill');
  config.set({ values: { reviewerExtraSkills: 'pstack:recall' } });
  assert.ok(of('reviewer').includes('code-review') && of('reviewer').includes('pstack:recall'), 'the reviewer gets its coded skills and its own extras');
  assert.ok(!of('dev').includes('recall'), 'the reviewer extras are not the dev\'s');
});

test('the sampler counts a running session\'s Skill calls by its role, and skips a log that did not grow', () => {
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  process.env.CLAUDE_CONFIG_DIR = claude;
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), metrics = require('../metrics.ts'), seatBoundary = require('../seat-boundary.ts');
  const cwd = path.join(scratch, 'checkout'), sessionId = '0123abcd-0123-4abc-8abc-0123456789ab';
  fs.mkdirSync(cwd, { recursive: true });
  const folder = path.join(claude, 'projects', seatBoundary.projectFolder(cwd));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, sessionId + '.jsonl');
  const call = (n) => JSON.stringify({ type: 'assistant', uuid: 'u' + n, message: { id: 'm' + n, role: 'assistant', content: [{ type: 'tool_use', id: 't' + n, name: 'Skill', input: { skill: 'a:b' } }] } }) + '\n';
  const stored = () => JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).skills;
  const was = terminal.everyone;
  terminal.everyone = () => [{ task: 'T', role: null, cwd, sessionId, startedAt: new Date().toISOString(), lead: false }];
  try {
    fs.writeFileSync(file, call(1) + call(2));
    metrics.watchSkills();
    assert.deepStrictEqual(stored().map((x) => [x.id, x.role, x.calls]), [[sessionId, 'dev', 2]]);
    fs.writeFileSync(file, call(1) + call(2) + call(3));
    metrics.watchSkills();
    assert.strictEqual(stored()[0].calls, 3, 'a log that grew is read again');
    assert.deepStrictEqual(stored()[0].names, { 'a:b': 3 }, 'the skill names reach the stored record');
    assert.strictEqual(stored()[0].steps.owes, false, 'no edit yet, so nothing is owed');
    const edit = (n, file) => JSON.stringify({ type: 'assistant', uuid: 'e' + n, message: { id: 'me' + n, role: 'assistant', content: [{ type: 'tool_use', id: 'te' + n, name: 'Edit', input: { file_path: file } }] } }) + '\n';
    fs.writeFileSync(file, call(1) + call(2) + call(3) + edit(1, path.join(path.dirname(cwd), 'other', 'relay', 'a.js')));
    metrics.watchSkills();
    assert.strictEqual(stored()[0].steps.owes, false, 'an absolute edit outside the session\'s cwd owes nothing');
    fs.writeFileSync(file, call(1) + call(2) + call(3) + edit(2, path.join(cwd, 'relay', 'a.js')));
    metrics.watchSkills();
    assert.strictEqual(stored()[0].steps.owes, true, 'an absolute edit under the session\'s cwd reaches the measure with cwd, so it owes verify');
    assert.strictEqual(stored()[0].steps.verify, false);
    const { fake } = require('./fake-module.ts'), read = require('../seat-steps.ts').read;
    let reads = 0;
    fake('seat-steps.ts', { read: (file, opts) => { reads++; return read(file, opts); } });
    try { metrics.watchSkills(); } finally { fake('seat-steps.ts', {}); }
    assert.strictEqual(reads, 0, 'a log of the same size is not read again');
    assert.strictEqual(stored()[0].calls, 3);
  } finally { terminal.everyone = was; delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(claude, { recursive: true, force: true }); }
});

test('the sampler adds a session\'s tokens to its ticket and role: a Dev by its task, a reviewer by its PR, the Lead to its role only', () => {
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  process.env.CLAUDE_CONFIG_DIR = claude;
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), metrics = require('../metrics.ts'), tasks = require('./fake-module.ts').swappable('tasks.ts'), seatBoundary = require('../seat-boundary.ts');
  const PR = 'https://github.com/o/r/pull/7';
  const seat = (n, extra) => {
    const cwd = path.join(scratch, 'spend-' + n), sessionId = '0123abcd-0123-4abc-8abc-01234567890' + n;
    const folder = path.join(claude, 'projects', seatBoundary.projectFolder(cwd));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, sessionId + '.jsonl'), JSON.stringify({ type: 'assistant', uuid: 'u', message: { id: 'm', model: 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 1000000, output_tokens: 0 } } }) + '\n');
    return Object.assign({ channel: 'c', role: null, cwd, sessionId, startedAt: new Date().toISOString(), lead: false }, extra);
  };
  const was = terminal.everyone, wasList = tasks.list;
  terminal.everyone = () => [seat(1, { task: 'a1' }), seat(2, { reviewOf: PR }), seat(3, { lead: true })];
  tasks.list = () => [{ id: 'a1', ticket: 'T-7', pr: PR }];
  try {
    metrics.watchSkills();
    const spend = JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).spend.filter((x) => x.tokens.input > 0);
    assert.deepStrictEqual(spend.map((x) => [x.role, x.ticket, x.turns, x.tokens.input]), [['dev', 'T-7', 0, 1000000], ['reviewer', 'T-7', 0, 1000000], ['lead', null, 0, 1000000]]);
    const wakes = JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).wakes;
    assert.deepStrictEqual(wakes.map((x) => [x.role, x.steps, x.groups.map((g) => [g.group, g.steps])]), [['lead', 1, [['other', 1]]]], 'only the Lead and the PM are read for their wakes');
  } finally { terminal.everyone = was; tasks.list = wasList; delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(claude, { recursive: true, force: true }); }
});

test('slash names a person-only skill on the role\'s list, and startWith puts its command before the text', (t) => {
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': ['implement', 'tdd', 'triage', 'code-review'], 'other@elsewhere': ['implement'] });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }); });
  const skills = require('../skills.ts'), config = require('../config.ts');
  config.set({ reset: ['devExtraSkills'] });
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:implement'), 'mattpocock-skills:implement');
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:tdd'), null, 'a skill a session can call is not typed');
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:retro'), null, 'one that is not installed is not typed, so the text goes in as it was');
  assert.strictEqual(skills.slash('reviewer', 'mattpocock-skills:implement'), null, 'only a skill on the role\'s own list');
  assert.strictEqual(skills.startWith('mattpocock-skills:implement', 'Your task.'), '/mattpocock-skills:implement Your task.');
  assert.strictEqual(skills.startWith(null, 'Your task.'), 'Your task.');
  assert.ok(!skills.brief('dev', { started: 'mattpocock-skills:implement' }).includes('implement'), 'the paragraph leaves out the skill the relay typed');
  assert.ok(skills.brief('dev').includes('implement'), 'and keeps it for a role that was not started with it');
  const counts = 'The command typed for you counts as run: list it.';
  assert.ok(skills.brief('dev', { started: 'mattpocock-skills:implement' }).includes(counts), 'a Dev started with a command is told the command counts in the Skills run line');
  assert.ok(!skills.brief('dev').includes(counts), 'a Dev with no typed command is not');
  assert.ok(!skills.brief('reviewer', { started: 'mattpocock-skills:code-review' }).includes(counts), 'and neither is a reviewer');
  assert.strictEqual(skills.slash('reviewer', skills.REVIEW), null, 'a callable skill is not typed unless asked for with any');
  const first = skills.slash('reviewer', skills.REVIEW, { any: true });
  assert.strictEqual(first, 'mattpocock-skills:code-review', 'a review types its first step, which a session could also call');
  assert.ok(skills.startWith(first, 'Review it.').startsWith('/mattpocock-skills:code-review Review it.'), 'the review begins with the slash command');
  const typedBrief = skills.brief('reviewer', { started: first });
  assert.ok(!typedBrief.includes('Start by running mattpocock-skills:code-review'), 'the paragraph does not ask for the step it typed');
  assert.ok(typedBrief.includes('mattpocock-skills:code-review is typed for you with the ticket body as its spec'), typedBrief);
  assert.ok(typedBrief.includes('Skills run: '), 'the Skills run line stays');
  assert.ok(Buffer.byteLength(typedBrief) <= 850, 'and it stays under the reviewer budget');
  config.set({ values: { devExtraSkills: 'other:implement' } });
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:implement'), 'mattpocock-skills:implement', 'another plugin\'s implement on the extras is not typed in its place');
  assert.strictEqual(skills.slash('dev', 'other:implement'), 'other:implement', 'and is typed when it is asked for by its full name');
  config.set({ reset: ['devExtraSkills'] });
  assert.strictEqual(skills.slash('dev', 'other:implement'), null, 'a skill with the same short name from another plugin is not on the list unless it is added');
  config.set({ values: { devExtraSkills: 'mattpocock-skills:tdd' } });
  assert.ok(skills.brief('dev', { started: skills.slash('dev', 'mattpocock-skills:implement') }).includes('run mattpocock-skills:tdd'), 'a callable skill is not typed, so its paragraph stays');
  config.set({ reset: ['devExtraSkills'] });
});
