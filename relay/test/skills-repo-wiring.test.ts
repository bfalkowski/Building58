// Repo skills in the real starts: a Dev's briefing records task.skillSet once and keeps it after a second briefing, a malformed
// skill-sets.json gives the built-in set, the reviewer's brief and start (relay/checkouts.ts) ignore a repo's skills and swaps,
// and Settings says a repo skill that the room's checkout lacks is not found (relay/skill-names.ts state).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-repo-wiring-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
process.env.RELAY_SETTINGS_FILE = path.join(home, 'settings.json');
process.env.RELAY_STATE_DIR = home;
const plugin = path.join(home, 'plugin');
const skill = (dir, n) => { fs.mkdirSync(path.join(dir, n), { recursive: true }); fs.writeFileSync(path.join(dir, n, 'SKILL.md'), '---\nname: ' + n + '\n' + (n === 'code-review' ? '' : 'disable-model-invocation: true\n') + '---\n'); };
for (const n of ['implement', 'code-review', 'pr']) skill(path.join(plugin, 'skills'), n);
fs.mkdirSync(path.join(home, 'config', 'plugins'), { recursive: true });
fs.writeFileSync(path.join(home, 'config', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'mattpocock-skills@m': [{ scope: 'user', installPath: plugin }] } }));
process.env.CLAUDE_CONFIG_DIR = path.join(home, 'config');
const tasks = await import('../tasks.ts');
const skills = await import('../skills.ts');
const config = await import('../config.ts');

const repo = path.join(home, 'repo');
for (const n of ['implement', 'code-review', 'verify']) skill(path.join(repo, '.claude', 'skills'), n);
const sets = (v) => fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), typeof v === 'string' ? v : JSON.stringify(v));
const task = () => ({ title: 'T', worktree: repo, branch: 'task/t', base: 'main', ticket: '1', skillSet: undefined });

test('a briefing records the skill set once and keeps it after a second briefing', () => {
  sets({ default: 'ours', sets: { ours: { dev: { implement: 'implement' } }, later: {} } });
  const t = task();
  const first = tasks.briefing(t);
  assert.strictEqual(t.skillSet, 'ours');
  assert.ok(first.typed.startsWith('/implement '), first.typed.slice(0, 60));
  sets({ default: 'later', sets: { ours: { dev: { implement: 'implement' } }, later: {} } });
  const second = tasks.briefing(t);
  assert.strictEqual(t.skillSet, 'ours', 'the repo changed its default, the run keeps its set');
  assert.ok(second.typed.startsWith('/implement '));
  const fresh = task();
  tasks.briefing(fresh);
  assert.strictEqual(fresh.skillSet, 'later', 'a new run gets the new default');
  assert.ok(!tasks.briefing(task()).typed.startsWith('/implement '), 'control: the new default swaps nothing');
});

test('a malformed skill-sets.json gives the built-in set in a real Dev start', () => {
  sets('{"sets": {"ours": {"dev": {"implement": "implement"}}');
  const t = task();
  const made = tasks.briefing(t);
  assert.strictEqual(t.skillSet, skills.BUILT_IN);
  assert.ok(made.typed.startsWith('/mattpocock-skills:implement '), made.typed.slice(0, 80));
});

test('the reviewer brief and start ignore the repo\'s skills and swaps', () => {
  config.set({ values: { reviewerExtraSkills: 'verify' } });
  sets({ default: 'ours', sets: { ours: { reviewer: { 'code-review': 'code-review' }, dev: { implement: 'implement' } } } });
  const bare = path.join(home, 'bare');
  fs.mkdirSync(bare);
  const first = skills.start('reviewer', { repo, any: true });
  assert.strictEqual(first, 'mattpocock-skills:code-review', 'the plugin step is typed, not the repo swap');
  const brief = skills.brief('reviewer', { repo, started: first });
  assert.ok(!/verify/.test(brief), 'a repo skill in the reviewer\'s list is left out: ' + brief);
  assert.ok(!/ code-review[ .]/.test(brief.replace(/mattpocock-skills:code-review/g, '')), 'no swapped skill: ' + brief);
  assert.strictEqual(brief, skills.brief('reviewer', { repo: bare, started: first }), 'the same brief as for a checkout with no repo skills');
  assert.ok(skills.brief('dev', { repo }).includes('run implement'), 'control: the Dev gets the swap');
});

test('Settings says a repo skill the room\'s checkout lacks is not found, and a plugin name is judged apart', () => {
  const [typo, real, plugin_] = skills.aboutOf('dev')('verfy verify mattpocock-skills:implement').skills;
  assert.deepStrictEqual([typo.installed, typo.repo], [false, true]);
  assert.deepStrictEqual([real.installed, real.repo], [true, true]);
  assert.deepStrictEqual([plugin_.installed, plugin_.repo], [true, false]);
});

test('Settings lists the skills of the steps as edited, not the default steps', () => {
  const coded = () => config.list().find((s) => s.name === 'devExtraSkills').coded.map((x) => x.name);
  assert.ok(coded().includes('mattpocock-skills:pr'), 'the default steps are listed first');
  config.set({ values: { devSteps: [
    { skill: 'mattpocock-skills:implement', start: true, when: 'For the whole build, run', why: 'one' },
    { skill: 'mattpocock-skills:tdd', optional: true, when: 'Before code, run', why: 'two' }
  ] } });
  assert.deepStrictEqual(coded(), ['mattpocock-skills:implement'], 'an edited list shows its own skills and leaves out an optional step and a dropped one');
  config.set({ reset: ['devSteps'] });
  assert.ok(coded().includes('mattpocock-skills:pr'));
});
