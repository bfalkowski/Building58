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
  assert.ok(of('dev').includes('For the whole build, run mattpocock-skills:implement (it cannot be called, so read ' + file + ' and follow it) (it runs tdd at agreed seams, the full suite at the end). Why: keeps the work to the ticket and runs tdd and the full suite before a review. When a test fails'), of('dev'));
  assert.ok(!of('dev').includes('Before you write code'), 'tdd is not on the default list, implement runs it');
  assert.ok(of('reviewer').includes('mattpocock-skills:code-review with the ticket body as its spec (bun ' + path.resolve(import.meta.dirname, '..', 'ticket.ts') + ' show, then the number the PR title starts with). Give it this room\'s rules to check: a route change needs its row in relay/api-routes.json and its schema in relay/api-schemas.ts, the PR needs evidence from a real run, and one ticket is one PR. Why: one review on two axes, the standards and the ticket, so the verdict covers both. Start by running pstack:blast-radius on the diff. Why: checks what the diff can break outside the files it touches.'), of('reviewer'));
  config.set({ values: { devExtraSkills: 'mattpocock-skills:tdd, ' + config.get('devExtraSkills') } });
  assert.ok(of('dev').includes('Before you write code, run mattpocock-skills:tdd (for a code change). Why: a test that fails before the change and passes after it is the evidence the house rules ask for, and it finds the seam to change. When a test fails and the cause is not clear, run mattpocock-skills:diagnosing-bugs. Why: finds the cause of a failing or flaky test instead of a retry, which the house rules forbid. Before you open the PR, run mattpocock-skills:code-review on your own diff against the ticket and CODING_STANDARDS.md. Why: catches what breaks the coding standards or misses the ticket before the reviewer does, which saves a review round. Before you open the PR, run pstack:blast-radius. Why: lists what else the change can break, which the PR\'s evidence must name. Before you open the PR, run mattpocock-skills:pr for the PR body. Why: writes the PR body in the house form, with the evidence and the Skills run line.'), of('dev'));
  assert.ok(of('dev').includes('Fix what it finds. Start another PR body line "Self-review: " with what you checked and fixed, or "nothing found".'), 'the Dev is told to write a Self-review line');
  assert.ok(!of('reviewer').includes('Self-review'), 'the reviewer is not told about it, so it is not anchored on it');
  assert.ok(of('dev').includes('Use these skills where they fit: mattpocock-skills:codebase-design (for a change of structure), pstack:principle-prove-it-works.'), 'a skill with no step keeps where it fits');
  assert.ok(of('dev').includes('Put a line in the PR body that starts "Skills run: "'));
    assert.ok(of('reviewer').includes('Put a line in each review comment that starts "Skills run: "'));
  assert.ok(of('pm').includes('When you check a ticket, run pstack:sharpen on it. Why: makes a ticket small and checkable before a Dev starts it.'), of('pm'));
  assert.ok(of('pm').includes('Use these skills where they fit: mattpocock-skills:writing-for-agents.'));
  assert.ok(of('lead').includes('At the start of each look, run pstack:recall. Why: brings back what the Lead knew before its memory filled.'), of('lead'));
  const fileOf = (n) => path.join(dir, 'plugins', 'cache', 'claude-plugins-official', 'mattpocock-skills', '1.0.0', 'skills', n, 'SKILL.md');
  const read = (n) => 'mattpocock-skills:' + n + ' (it cannot be called, so read ' + fileOf(n) + ' and follow it)';
  assert.ok(of('pm').includes('On every Triage ticket in the board sort, and before a ticket starts, run ' + read('triage') + '. Why: the same questions for every ticket: still needed, already on main, part of another.'), of('pm'));
  assert.ok(of('pm').includes('When an idea becomes tickets, run ' + read('to-tickets') + ' (file each blocking edge with ticket.ts create --blocked-by or ticket.ts blockers). Why: splits an idea into ordered tickets with their blockers, so two Devs do not collide.'), of('pm'));
  assert.ok(of('pm').includes('For an idea too big for a few tickets, run ' + read('grill-with-docs') + ' (put what it would write in the ticket body, not in files). Why: questions a big idea before any code, so the tickets build the right thing. For an idea too big for a few tickets, run ' + read('to-spec') + '. Why: '), of('pm'));
  for (const role of ['lead', 'manager']) assert.ok(of(role).includes('For a pattern ticket (the same jam more than once), run ' + read('retro') + ' on the session logs, and end with proposed checks, rules or brief changes, filed as tickets. Why: turns what went wrong into at most a few changes, with evidence.'), of(role));
  assert.ok(require('../manager-brief.ts').managerBrief({ cli: 'x', skills: of('manager') }).includes('For a pattern ticket'), 'the manager session gets it');
  assert.ok(of('coo').includes('Use these skills where they fit: pstack:principle-explain-the-number.'));
  config.set({ reset: ['devExtraSkills'] });
  const limits = { dev: 1650, reviewer: 1000, pm: 1850, lead: 750, manager: 650, coo: 300, security: 300 };
  for (const role of skills.ROLES) assert.ok(Buffer.byteLength(of(role)) <= limits[role], role + ' brief is ' + Buffer.byteLength(of(role)) + ' bytes, over ' + limits[role]);

  config.set({ values: { devExtraSkills: '' } });
  assert.ok(of('dev').includes('For the whole build, run mattpocock-skills:implement') && of('dev').includes('Before you open the PR, run mattpocock-skills:code-review on your own diff against the ticket and CODING_STANDARDS.md. Why:'), 'the coded skills stay when the extras are empty');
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

test('the sampler counts a running session\'s Skill calls by its role, and skips a log that did not grow', async () => {
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  process.env.CLAUDE_CONFIG_DIR = claude;
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), metrics = require('../metrics.ts'), seatBoundary = require('../seat-boundary.ts');
  const cwd = path.join(scratch, 'checkout'), sessionId = '0123abcd-0123-4abc-8abc-0123456789ab';
  fs.mkdirSync(cwd, { recursive: true });
  const folder = path.join(claude, 'projects', seatBoundary.projectFolder(cwd));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, sessionId + '.jsonl');
  const call = (n) => JSON.stringify({ type: 'assistant', uuid: 'u' + n, message: { id: 'm' + n, role: 'assistant', content: [{ type: 'tool_use', id: 't' + n, name: 'Skill', input: { skill: 'a:b' } }] } }) + '\n';
  const stored = async () => { await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000); return JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).skills; };
  const was = terminal.everyone;
  terminal.everyone = () => [{ task: 'T', role: null, cwd, sessionId, startedAt: new Date().toISOString(), lead: false }];
  try {
    fs.writeFileSync(file, call(1) + call(2));
    metrics.watchSkills();
    assert.deepStrictEqual((await stored()).map((x) => [x.id, x.role, x.calls]), [[sessionId, 'dev', 2]]);
    fs.writeFileSync(file, call(1) + call(2) + call(3));
    metrics.watchSkills();
    assert.strictEqual((await stored())[0].calls, 3, 'a log that grew is read again');
    assert.deepStrictEqual((await stored())[0].names, { 'a:b': 3 }, 'the skill names reach the stored record');
    assert.strictEqual((await stored())[0].steps.owes, false, 'no edit yet, so nothing is owed');
    const edit = (n, file) => JSON.stringify({ type: 'assistant', uuid: 'e' + n, message: { id: 'me' + n, role: 'assistant', content: [{ type: 'tool_use', id: 'te' + n, name: 'Edit', input: { file_path: file } }] } }) + '\n';
    fs.writeFileSync(file, call(1) + call(2) + call(3) + edit(1, path.join(path.dirname(cwd), 'other', 'relay', 'a.js')));
    metrics.watchSkills();
    assert.strictEqual((await stored())[0].steps.owes, false, 'an absolute edit outside the session\'s cwd owes nothing');
    fs.writeFileSync(file, call(1) + call(2) + call(3) + edit(2, path.join(cwd, 'relay', 'a.js')));
    metrics.watchSkills();
    assert.strictEqual((await stored())[0].steps.owes, true, 'an absolute edit under the session\'s cwd reaches the measure with cwd, so it owes verify');
    assert.strictEqual((await stored())[0].steps.verify, false);
    const { fake } = require('./fake-module.ts'), read = require('../seat-steps.ts').read;
    let reads = 0;
    fake('seat-steps.ts', { read: (file, opts) => { reads++; return read(file, opts); } });
    try { metrics.watchSkills(); } finally { fake('seat-steps.ts', {}); }
    assert.strictEqual(reads, 0, 'a log of the same size is not read again');
    assert.strictEqual((await stored())[0].calls, 3);
  } finally { terminal.everyone = was; delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(claude, { recursive: true, force: true }); }
});

test('the sampler adds a session\'s tokens to its ticket and role: a Dev by its task, a reviewer by its PR, the Lead to its role only', async () => {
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
    await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000);
    const spend = JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).spend.filter((x) => x.tokens.input > 0);
    assert.deepStrictEqual(spend.map((x) => [x.role, x.ticket, x.turns, x.tokens.input]), [['dev', 'T-7', 0, 1000000], ['reviewer', 'T-7', 0, 1000000], ['lead', null, 0, 1000000]]);
    const wakes = JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).wakes;
    assert.deepStrictEqual(wakes.map((x) => [x.role, x.steps, x.groups.map((g) => [g.group, g.steps])]), [['lead', 1, [['other', 1]]]], 'only the Lead and the PM are read for their wakes');
  } finally { terminal.everyone = was; tasks.list = wasList; delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(claude, { recursive: true, force: true }); }
});

test('the sampler reads a session again when a subagent finishes after the session\'s own last write', async () => {
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  process.env.CLAUDE_CONFIG_DIR = claude;
  const terminal = require('./fake-module.ts').swappable('terminal.ts'), metrics = require('../metrics.ts'), seatBoundary = require('../seat-boundary.ts');
  const cwd = path.join(scratch, 'sub-checkout'), sessionId = '0123abcd-0123-4abc-8abc-0123456789ac';
  const folder = path.join(claude, 'projects', seatBoundary.projectFolder(cwd));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, sessionId + '.jsonl');
  const sub = path.join(folder, sessionId, 'subagents', 'agent-a1.jsonl');
  fs.mkdirSync(path.dirname(sub), { recursive: true });
  const usage = (id) => JSON.stringify({ type: 'assistant', uuid: 'u' + id, message: { id: 'm' + id, model: 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 1000000, output_tokens: 0 } } }) + '\n';
  const spent = async () => { await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000); return JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).spend.find((x) => x.id === sessionId).tokens.input; };
  const was = terminal.everyone;
  terminal.everyone = () => [{ channel: 'c', task: 'T', role: null, cwd, sessionId, startedAt: '2026-12-01T00:00:00.000Z', lead: false }];
  try {
    fs.writeFileSync(file, usage('p1'));
    fs.writeFileSync(sub, usage('s1'));
    metrics.watchSkills();
    assert.strictEqual(await spent(), 2000000);
    fs.appendFileSync(sub, usage('s2'));
    metrics.watchSkills();
    assert.strictEqual(await spent(), 3000000, 'the subagent grew and the session\'s own transcript did not');
  } finally { terminal.everyone = was; delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(claude, { recursive: true, force: true }); }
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
  assert.strictEqual(skills.slash('reviewer', 'mattpocock-skills:code-review'), null, 'a callable skill is not typed unless asked for with any');
  const first = skills.slash('reviewer', 'mattpocock-skills:code-review', { any: true });
  assert.strictEqual(first, 'mattpocock-skills:code-review', 'a review types its first step, which a session could also call');
  assert.ok(skills.startWith(first, 'Review it.').startsWith('/mattpocock-skills:code-review Review it.'), 'the review begins with the slash command');
  const typedBrief = skills.brief('reviewer', { started: first });
  assert.ok(!typedBrief.includes('Start by running mattpocock-skills:code-review'), 'the paragraph does not ask for the step it typed');
  assert.ok(typedBrief.includes('mattpocock-skills:code-review is typed for you with the ticket body as its spec'), typedBrief);
  assert.ok(typedBrief.includes('Skills run: '), 'the Skills run line stays');
  assert.ok(Buffer.byteLength(typedBrief) <= 1000, 'and it stays under the reviewer budget');
  config.set({ values: { devExtraSkills: 'other:implement' } });
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:implement'), 'mattpocock-skills:implement', 'another plugin\'s implement on the extras is not typed in its place');
  assert.strictEqual(skills.slash('dev', 'other:implement'), 'other:implement', 'and is typed when it is asked for by its full name');
  config.set({ reset: ['devExtraSkills'] });
  assert.strictEqual(skills.slash('dev', 'other:implement'), null, 'a skill with the same short name from another plugin is not on the list unless it is added');
  config.set({ values: { devExtraSkills: 'mattpocock-skills:tdd' } });
  assert.ok(skills.brief('dev', { started: skills.slash('dev', 'mattpocock-skills:implement') }).includes('run mattpocock-skills:tdd'), 'a callable skill is not typed, so its paragraph stays');
  config.set({ reset: ['devExtraSkills'] });
});

test('a role\'s steps come from Settings: the start skill is typed, a Reset gives the defaults back, each step line has its why, and an uninstalled skill or one nobody names is left out', (t) => {
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': ['implement', 'tdd', 'diagnosing-bugs', 'pr', 'code-review', 'triage', 'retro', 'grill-with-docs'], 'pstack@cursor-plugins': ['blast-radius', 'sharpen', 'recall'] });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }); });
  const skills = require('../skills.ts'), config = require('../config.ts'), names = require('../skill-names.ts');
  const defaults = (role) => JSON.parse(JSON.stringify(names.STEPS[role]));
  assert.deepStrictEqual(config.get('devSteps'), defaults('dev'), 'a new room has the coded steps');
  for (const role of Object.keys(names.STEPS)) for (const st of names.STEPS[role]) assert.ok(st.why && st.why.length > 20, role + ' ' + st.skill + ' has a default why');
  assert.strictEqual(skills.start('dev'), 'mattpocock-skills:implement', 'a person-only start is typed');
  assert.strictEqual(skills.start('reviewer'), null, 'a callable start is typed only when asked for with any');
  assert.strictEqual(skills.start('reviewer', { any: true }), 'mattpocock-skills:code-review');
  assert.strictEqual(skills.start('pm'), 'mattpocock-skills:triage');
  assert.strictEqual(skills.start('lead'), null, 'the Lead has no start step');

  const moved = defaults('reviewer').map((st) => ({ ...st, start: st.skill === 'pstack:blast-radius' }));
  assert.strictEqual(config.set({ values: { reviewerSteps: moved } })[0], 200);
  assert.strictEqual(skills.start('reviewer', { any: true }), 'pstack:blast-radius', 'a start changed in Settings changes the command the session begins with');
  const first = skills.start('reviewer', { any: true });
  const typed = skills.startWith(first, skills.brief('reviewer', { started: first }));
  assert.ok(typed.startsWith('/pstack:blast-radius '), typed.slice(0, 60));
  assert.ok(typed.includes('Start by running mattpocock-skills:code-review') && !typed.includes('Start by running pstack:blast-radius'), 'the old start is a step now, and the typed one is not told twice');
  config.set({ reset: ['reviewerSteps'] });
  assert.deepStrictEqual(config.get('reviewerSteps'), defaults('reviewer'), 'Reset gives the defaults back');
  assert.strictEqual(skills.start('reviewer', { any: true }), 'mattpocock-skills:code-review');

  config.set({ values: { devExtraSkills: 'mattpocock-skills:tdd' } });
  for (const role of ['dev', 'reviewer', 'pm', 'lead', 'manager']) {
    const text = skills.brief(role);
    for (const st of config.get(role + 'Steps').filter((x) => !x.optional || role === 'dev')) {
      if (!skills.installed().skills.has(st.skill)) continue;
      const at = text.indexOf(st.when + ' ' + st.skill);
      assert.ok(at >= 0, role + ' names ' + st.skill + ': ' + text);
      assert.ok(text.slice(at).split(' Why: ')[1].startsWith(st.why), role + ' ' + st.skill + ' is followed by its why');
    }
  }
  config.set({ reset: ['devExtraSkills'] });

  const mine = [{ skill: 'mattpocock-skills:retro', when: 'On a Friday, run', why: 'the week\'s mistakes in one place' }, { skill: 'other:gone', when: 'Always run', why: 'it is not here' }, { skill: 'pstack:recall', when: 'No why here, run', why: '' }];
  assert.strictEqual(config.set({ values: { managerSteps: mine } })[0], 200);
  const text = skills.brief('manager');
  assert.ok(text.includes('On a Friday, run mattpocock-skills:retro (it cannot be called, so read ') && text.includes(' Why: the week\'s mistakes in one place.'), text);
  assert.ok(!text.includes('other:gone'), 'a step whose skill is not installed is left out');
  assert.ok(text.includes('No why here, run pstack:recall.') && !text.includes('recall. Why:'), 'a step with no why has no Why');
  assert.ok(skills.missingText().includes('other:gone'), '#office says which one is missing');
  assert.ok(!text.includes('grill-with-docs') && !text.includes('diagnosing-bugs'), 'installed skills the role does not name are left out');
  config.set({ reset: ['managerSteps'] });

  config.set({ values: { devExtraSkills: 'mattpocock-skills:grill-with-docs', devExtraWhy: { 'mattpocock-skills:grill-with-docs': 'asks before it builds' } } });
  assert.ok(skills.brief('dev').includes('mattpocock-skills:grill-with-docs (asks before it builds) at '), 'an extra skill carries its why');
  config.set({ reset: ['devExtraSkills', 'devExtraWhy'] });

  const bad = (v) => config.set({ values: { devSteps: v } })[1].error;
  const one = defaults('dev')[0];
  assert.strictEqual(bad('x'), 'bad_value', 'not a list');
  assert.strictEqual(bad([{ ...one, skill: 'a b' }]), 'bad_value', 'a skill name that is not a name');
  assert.strictEqual(bad([{ ...one, why: 'a\nb' }]), 'bad_value', 'a why of more than one line');
  assert.strictEqual(bad([{ ...one, why: 'x'.repeat(241) }]), 'bad_value', 'a why that is too long');
  assert.strictEqual(bad([one, { ...one }]), 'bad_value', 'a skill twice');
  assert.strictEqual(bad([one, { ...defaults('dev')[2], start: true }]), 'bad_value', 'two starts');
  assert.strictEqual(bad(Array(13).fill(0).map((_, i) => ({ ...one, skill: 'p:s' + i }))), 'bad_value', 'more than 12 steps');
  assert.strictEqual(bad([{ ...one, other: 1 }]), 'bad_value', 'a field no one reads');
  assert.deepStrictEqual(config.get('devSteps'), defaults('dev'), 'a refused list changes nothing');
  assert.strictEqual(config.set({ values: { devExtraWhy: { 'a:b': 'c\nd' } } })[1].error, 'bad_value');
});

test('a Dev transcript reaches the stored session entry with its steps and its ticket, and a reviewer entry keeps no ticket', async () => {
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': ['code-review', 'pr'] });
  process.env.CLAUDE_CONFIG_DIR = dir;
  const fake = require('./fake-module.ts'), terminal = fake.swappable('terminal.ts'), tasks = fake.swappable('tasks.ts'), metrics = require('../metrics.ts'), seatBoundary = require('../seat-boundary.ts'), skills = require('../skills.ts');
  const PR = 'https://github.com/o/r/pull/8';
  const seat = (n, extra) => {
    const cwd = path.join(scratch, 'wire-' + n), sessionId = '0123abcd-0123-4abc-8abc-01234567891' + n;
    const folder = path.join(dir, 'projects', seatBoundary.projectFolder(cwd));
    fs.mkdirSync(folder, { recursive: true });
    const line = (o) => JSON.stringify(o) + '\n';
    fs.writeFileSync(path.join(folder, sessionId + '.jsonl'),
      line({ type: 'user', uuid: 'u0', message: { role: 'user', content: 'Run ' + skills.wanted('dev').join(' and ') + '.' } }) +
      line({ type: 'assistant', uuid: 'a1', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'mattpocock-skills:code-review' } }] } }) +
      line({ type: 'assistant', uuid: 'a2', message: { id: 'm2', role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'gh pr create --title x' } }] } }));
    return Object.assign({ channel: 'c', role: null, cwd, sessionId, startedAt: '2026-12-17T08:00:00.000Z', lead: false }, extra);
  };
  const dev = seat(1, { task: 'a1' }), reviewer = seat(2, { reviewOf: PR });
  const was = terminal.everyone, wasList = tasks.list;
  terminal.everyone = () => [dev, reviewer];
  tasks.list = () => [{ id: 'a1', ticket: 'T-8', pr: PR }];
  try {
    metrics.watchSkills();
    await require('../store.ts').flushWithin(require('../store.ts').inUse(), 5000);
    const stored = JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')).skills;
    const d = stored.find((x) => x.id === dev.sessionId), r = stored.find((x) => x.id === reviewer.sessionId);
    assert.strictEqual(d.ticket, 'T-8');
    assert.deepStrictEqual([d.steps.pr, d.steps.review, d.steps.ran], [true, true, ['mattpocock-skills:code-review']]);
    assert.ok(d.steps.asked.includes('mattpocock-skills:code-review'));
    assert.strictEqual(r.ticket, undefined, 'only a Dev entry keeps the ticket');
    assert.strictEqual(r.steps, undefined);
  } finally { terminal.everyone = was; tasks.list = wasList; delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('each step of each role reaches that role\'s brief with its why, and a step with no why is refused', (t) => {
  const { STEPS, stepsOk } = require('../skill-names.ts');
  const byPlugin: Record<string, Set<string>> = {};
  for (const st of Object.values<any>(STEPS).flat()) {
    const [plugin, name] = st.skill.split(':');
    const id = plugin === 'pstack' ? 'pstack@cursor-plugins' : 'mattpocock-skills@claude-plugins-official';
    (byPlugin[id] = byPlugin[id] || new Set()).add(name);
  }
  const dir = fakeClaude(Object.fromEntries(Object.entries(byPlugin).map(([id, names]) => [id, [...names]])));
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }); });
  const skills = require('../skills.ts'), config = require('../config.ts');
  const roles = Object.keys(STEPS);
  assert.ok(roles.length >= 5, 'every role with steps: ' + roles.join(' '));
  for (const role of roles) {
    const optional = STEPS[role].filter((st) => st.optional).map((st) => st.skill);
    if (optional.length) config.set({ values: { [role + 'ExtraSkills']: optional.join(', ') } });
    const brief = skills.brief(role);
    for (const st of STEPS[role]) {
      assert.ok(typeof st.why === 'string' && st.why.trim(), role + ' ' + st.skill + ' has a why');
      assert.ok(brief.includes('Why: ' + st.why.replace(/\.$/, '') + '.'), role + ' brief carries the why of ' + st.skill + ': ' + brief);
      const bare = { ...st };
      delete bare.why;
      assert.strictEqual(stepsOk([bare]), false, st.skill + ' with no why is refused');
      assert.strictEqual(stepsOk([st]), true, st.skill + ' as it is passes');
    }
    if (optional.length) config.set({ reset: [role + 'ExtraSkills'] });
  }
});
