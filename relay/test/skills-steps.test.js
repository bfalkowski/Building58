// What each role's brief says about its Settings skills (relay/skills.js STEPS): each listed skill at its
// step, a skill with no step where it fits, one that is off the list not at all, and each brief under its
// size. It runs in this process, so the settings file is a throwaway one.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-steps-'));
process.env.RELAY_SETTINGS_FILE = path.join(scratch, 'settings.json');
process.env.RELAY_STATE_DIR = scratch;

function fakeClaude(plugins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  const list = {}, enabled = {};
  for (const [id, names] of Object.entries(plugins)) {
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
  const skills = require('../skills.js'), config = require('../config.js');
  const of = (role) => skills.brief(role);
  const file = path.join(dir, 'plugins', 'cache', 'claude-plugins-official', 'mattpocock-skills', '1.0.0', 'skills', 'implement', 'SKILL.md');
  assert.ok(of('dev').includes('For the whole build, run mattpocock-skills:implement (it cannot be called, so read ' + file + ' and follow it) (it runs tdd at agreed seams, the full suite at the end, and code-review before the PR). When a test fails'), of('dev'));
  assert.ok(!of('dev').includes('Before you write code'), 'tdd is not on the default list, implement runs it');
  assert.ok(of('reviewer').includes('mattpocock-skills:code-review with the ticket body as its spec (node ' + path.resolve(__dirname, '..', 'ticket.js') + ' show, then the number the PR title starts with)'), of('reviewer'));
  config.set({ values: { devSkills: 'mattpocock-skills:tdd, ' + config.get('devSkills') } });
  assert.ok(of('dev').includes('Before you write code, run mattpocock-skills:tdd (for a code change). When a test fails and the cause is not clear, run mattpocock-skills:diagnosing-bugs. Before you open the PR, run pstack:blast-radius, then mattpocock-skills:pr for the PR body.'), of('dev'));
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
  assert.ok(of('pm').includes('When an idea becomes tickets, run ' + read('to-tickets') + ' (file each blocking edge with ticket.js create --blocked-by or ticket.js blockers).'), of('pm'));
  assert.ok(of('pm').includes('For an idea too big for a few tickets, run ' + read('grill-with-docs') + ' (put what it would write in the ticket body, not in files), then ' + read('to-spec') + '.'), of('pm'));
  for (const role of ['lead', 'manager']) assert.ok(of(role).includes('For a pattern ticket (the same jam more than once), run ' + read('retro') + ' on the session logs, and end with proposed checks, rules or brief changes, filed as tickets.'), of(role));
  assert.ok(require('../manager-brief.js').managerBrief({ cli: 'x', skills: of('manager') }).includes('For a pattern ticket'), 'the manager session gets it');
  assert.ok(of('coo').includes('Use these skills where they fit: pstack:principle-explain-the-number.'));
  config.set({ reset: ['devSkills'] });
  const limits = { dev: 1000, reviewer: 600, pm: 1500, lead: 800, manager: 800, coo: 300, security: 300 };
  for (const role of skills.ROLES) assert.ok(Buffer.byteLength(of(role)) <= limits[role], role + ' brief is ' + Buffer.byteLength(of(role)) + ' bytes, over ' + limits[role]);

  const base = config.get('devSkills');
  config.set({ values: { devSkills: base.replace('mattpocock-skills:implement, ', '').replace(', pstack:blast-radius', '') } });
  assert.ok(!of('dev').includes('tdd') && !of('dev').includes('blast-radius'), 'a skill taken off the list is not named');
  assert.ok(of('dev').includes('When a test fails and the cause is not clear, run mattpocock-skills:diagnosing-bugs. Before you open the PR, run mattpocock-skills:pr for the PR body.'), of('dev'));
  config.set({ values: { pmSkills: 'pstack:sharpen, mattpocock-skills:to-tickets, other:missing' } });
  assert.ok(of('pm').includes('When you check a ticket, run pstack:sharpen on it. When an idea becomes tickets, run'), of('pm'));
  assert.ok(!of('pm').includes('triage') && !of('pm').includes('to-spec') && !of('pm').includes('other:missing'), 'a skill the person lacks or took off the list is skipped, the rest stays');
  config.set({ values: { managerSkills: 'other:missing' } });
  assert.strictEqual(of('manager'), '', 'a list with no installed skill gives no paragraph');
  config.set({ values: { reviewerSkills: 'pstack:recall' } });
  assert.ok(!of('reviewer').includes('code-review'), 'the reviewer list decides, not the dev list');
});

test('the sampler counts a running session\'s Skill calls by its role, and skips a log that did not grow', () => {
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-'));
  process.env.CLAUDE_CONFIG_DIR = claude;
  const terminal = require('../terminal.js'), metrics = require('../metrics.js'), seatBoundary = require('../seat-boundary.js');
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
    const seatSteps = require('../seat-steps.js'), read = seatSteps.read;
    let reads = 0;
    seatSteps.read = (...args) => { reads++; return read(...args); };
    try { metrics.watchSkills(); } finally { seatSteps.read = read; }
    assert.strictEqual(reads, 0, 'a log of the same size is not read again');
    assert.strictEqual(stored()[0].calls, 3);
  } finally { terminal.everyone = was; delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(claude, { recursive: true, force: true }); }
});

test('slash names a person-only skill on the role\'s list, and startWith puts its command before the text', (t) => {
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': ['implement', 'tdd', 'triage'], 'other@elsewhere': ['implement'] });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }); });
  const skills = require('../skills.js'), config = require('../config.js');
  config.set({ reset: ['devSkills', 'reviewerSkills'] });
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:implement'), 'mattpocock-skills:implement');
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:tdd'), null, 'a skill a session can call is not typed');
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:retro'), null, 'one that is not installed is not typed, so the text goes in as it was');
  assert.strictEqual(skills.slash('reviewer', 'mattpocock-skills:implement'), null, 'only a skill on the role\'s own list');
  assert.strictEqual(skills.startWith('mattpocock-skills:implement', 'Your task.'), '/mattpocock-skills:implement Your task.');
  assert.strictEqual(skills.startWith(null, 'Your task.'), 'Your task.');
  assert.ok(!skills.brief('dev', { started: 'mattpocock-skills:implement' }).includes('implement'), 'the paragraph leaves out the skill the relay typed');
  assert.ok(skills.brief('dev').includes('implement'), 'and keeps it for a role that was not started with it');
  config.set({ values: { devSkills: 'other:implement, mattpocock-skills:implement' } });
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:implement'), 'mattpocock-skills:implement', 'another plugin\'s implement ahead of it is not typed in its place');
  config.set({ values: { devSkills: 'other:implement' } });
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:implement'), null, 'a skill with the same short name from another plugin does not count');
  config.set({ values: { devSkills: 'mattpocock-skills:tdd' } });
  assert.strictEqual(skills.slash('dev', 'mattpocock-skills:implement'), null, 'a skill taken off the list is not typed');
  assert.ok(skills.brief('dev', { started: null }).includes('run mattpocock-skills:tdd'), 'a callable skill is not typed, so its paragraph stays');
  assert.ok(skills.brief('dev', { started: skills.slash('dev', 'mattpocock-skills:tdd') }).includes('run mattpocock-skills:tdd'), 'and a null start leaves the paragraph whole');
  config.set({ reset: ['devSkills'] });
});
