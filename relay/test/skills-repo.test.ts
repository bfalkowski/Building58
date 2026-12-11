// Skills from the repo: a skill in the checkout's .claude/skills reaches the brief when a role's list names it,
// a skill set in .claude/skill-sets.json swaps the skill at one step, and without one the plugin skill stays.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-repo-skills-'));
process.env.RELAY_SETTINGS_FILE = path.join(scratch, 'settings.json');
process.env.RELAY_STATE_DIR = scratch;

function skill(dir, name, front?) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'SKILL.md'), '---\nname: ' + name + '\ndescription: a skill\n' + (front || '') + '---\n');
}
function setup() {
  const claude = path.join(scratch, 'claude'), at = path.join(claude, 'plugins', 'cache', 'm', 'mattpocock-skills', '1.0.0');
  for (const n of ['implement', 'pr']) skill(path.join(at, 'skills'), n);
  fs.mkdirSync(path.join(claude, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'mattpocock-skills@m': [{ scope: 'user', installPath: at, version: '1.0.0' }] } }));
  fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'mattpocock-skills@m': true } }));
  process.env.CLAUDE_CONFIG_DIR = claude;
  const repo = path.join(scratch, 'repo');
  skill(path.join(repo, '.claude', 'skills'), 'implement');
  skill(path.join(repo, '.claude', 'skills'), 'verify', 'disable-model-invocation: true\n');
  const bare = path.join(scratch, 'bare');
  fs.mkdirSync(bare);
  return { repo, bare };
}

test('a repo skill named in the list reaches the brief, a swap at one step uses the repo skill, and the plugin skill is the default', (t) => {
  const { repo, bare } = setup();
  t.after(() => { delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(scratch, { recursive: true, force: true }); });
  const skills = require('../skills.ts'), config = require('../config.ts');
  config.set({ values: { devExtraSkills: 'verify' } });
  const own = path.join(repo, '.claude', 'skills', 'verify', 'SKILL.md');
  assert.deepStrictEqual([...skills.repoSkills(repo).keys()].sort(), ['implement', 'verify']);

  const withRepo = skills.brief('dev', { repo });
  assert.ok(withRepo.includes('verify at ' + own), withRepo);
  assert.ok(withRepo.includes('run mattpocock-skills:implement'), 'no skill set: the plugin skill stays at its step');
  assert.ok(!skills.brief('dev', { repo: bare }).includes('verify'), 'a checkout with no such skill leaves it out');
  assert.ok(!skills.brief('dev').includes('verify'), 'no checkout, no repo skills');
  assert.strictEqual(skills.setName(repo), skills.BUILT_IN);

  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), JSON.stringify({ sets: { ours: { dev: { implement: 'implement' } }, broken: { dev: { implement: 'nope' }, nobody: { x: 'y' } } } }));
  const swapped = skills.brief('dev', { repo, set: 'ours' });
  assert.ok(swapped.includes('For the whole build, run implement '), swapped);
  assert.ok(!swapped.includes('mattpocock-skills:implement'), 'the plugin skill is replaced at that step');
  assert.ok(swapped.includes('mattpocock-skills:pr'), 'the other steps keep the plugin skills');
  assert.strictEqual(skills.setName(repo, 'ours'), 'ours');
  assert.strictEqual(skills.brief('dev', { repo, set: 'plugins' }), withRepo, 'the built-in set is the default');
  assert.strictEqual(skills.setName(repo, 'unknown'), skills.BUILT_IN, 'an unknown set falls back');
  assert.ok(skills.brief('dev', { repo, set: 'broken' }).includes('run mattpocock-skills:implement'), 'a swap to a skill that is not there keeps the plugin skill');

  for (const odd of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.strictEqual(skills.setName(repo, odd), skills.BUILT_IN, odd);
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), '{"sets": {"__proto__": {"dev": {"implement": "implement"}}, "ok": {}}');
  assert.strictEqual(skills.setName(repo, 'ok'), skills.BUILT_IN, 'a malformed file gives the built-in set');
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), '{"sets": {"__proto__": {"dev": {"implement": "implement"}}, "ok": {}}}');
  assert.strictEqual(skills.setName(repo, '__proto__'), skills.BUILT_IN);
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), JSON.stringify({ default: 'ours', sets: { ours: { dev: { implement: 'implement' } } } }));
  assert.strictEqual(skills.setName(repo), 'ours', 'the repo names its default set');
  assert.ok(skills.brief('dev', { repo }).includes('run implement '));
  assert.strictEqual(skills.setName(repo, 'plugins'), 'plugins', 'a run can ask for the plugins set');
  assert.ok(!skills.missingText().includes('verify'), 'a repo skill name is never reported missing');
  assert.ok(!JSON.stringify(skills.lacking()).includes('verify'));
  assert.deepStrictEqual(skills.aboutOf('dev')('verify').skills.map((x) => x.installed), [true]);
});
