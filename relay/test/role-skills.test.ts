// Each role's skills, set in Settings (relay/config.ts, relay/skills.ts): a brief names the ones on its
// list that are installed, #office says once which are missing and how to install them, and a bad list
// is refused. A fake ~/.claude (CLAUDE_CONFIG_DIR) holds the plugins, laid out as Claude Code keeps them.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until } = require('./helpers.ts');

// plugins: { 'name@marketplace': { skills: { 'folder/under/skills': front matter lines }, off } }
function fakeClaude(plugins) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-')));
  const list = {}, enabled = {};
  for (const [id, p] of Object.entries<any>(plugins)) {
    const at = path.join(dir, 'plugins', 'cache', id.split('@')[1], id.split('@')[0], '1.0.0');
    for (const [folder, front] of Object.entries<any>(p.skills)) {
      fs.mkdirSync(path.join(at, 'skills', folder), { recursive: true });
      fs.writeFileSync(path.join(at, 'skills', folder, 'SKILL.md'), '---\nname: ' + path.basename(folder) + '\n' + (front || '') + 'description: a skill\n---\n\nWhat to do.\n');
    }
    list[id] = [{ scope: 'user', installPath: at, version: '1.0.0' }];
    enabled[id] = !p.off;
  }
  fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: list }));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: enabled }));
  return dir;
}
const MATT = { skills: { 'engineering/implement': 'disable-model-invocation: true\n', 'engineering/tdd': '', 'engineering/diagnosing-bugs': '', 'engineering/codebase-design': '', 'engineering/pr': '', 'engineering/code-review': '' } };

test('what is installed comes from Claude Code\'s plugin files', (t) => {
  const dir = fakeClaude({
    'mattpocock-skills@claude-plugins-official': MATT,
    'pstack@cursor-plugins': { skills: { 'blast-radius': 'disable-model-invocation: true\n' } },
    'other@somewhere': { skills: { thing: '' }, off: true }
  });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }); });
  const skills = require('../skills.ts');
  const { skills: have, plugins } = skills.installed();
  assert.ok(have.has('mattpocock-skills:tdd'), 'a skill in a nested folder');
  assert.deepStrictEqual(have.get('pstack:blast-radius'), { manual: true, file: path.join(dir, 'plugins', 'cache', 'cursor-plugins', 'pstack', '1.0.0', 'skills', 'blast-radius', 'SKILL.md') }, 'only a person can run it, so the brief gives its file');
  assert.ok(!have.has('other:thing'), 'a plugin turned off in settings.json does not count');
  assert.deepStrictEqual([...plugins.keys()].sort(), ['mattpocock-skills', 'pstack']);
  assert.deepStrictEqual(skills.names('a:b, c  d,e:f'), ['a:b', 'c', 'd', 'e:f']);
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'none');  // nothing installed: every default is missing
  const all = skills.missingText();
  assert.ok(all.length <= 500, '#office keeps 500 characters of a post: ' + all.length);
  assert.match(all, /\/plugin install mattpocock-skills@claude-plugins-official; \/plugin marketplace add cursor\/plugins, then \/plugin install pstack@cursor-plugins\./);
  for (const bad of ['rm -rf /;', 'a:b:c', '-x', '$(x)', 'a'.repeat(401), Array(13).fill('a').map((x, i) => x + i).join(' '), 7]) assert.strictEqual(skills.names(bad), null, JSON.stringify(bad));
});

// The rules are in --append-system-prompt and the ticket is typed (ticket 1367), so a brief is the typed text, then the flag's.
const briefOn = (screen) => {
  const typed = screen.match(/GOT\[([^\]\r\n]*Your task is to build[^\]\r\n]*)\]/)[1];
  const rules = screen.match(/--append-system-prompt ([^\r\n]*?) --settings /)[1];
  return typed + ' ' + rules;
};

test('a brief names its installed skills, #office says once what is missing, and empty means none', async (t) => {
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': MATT });
  const R = await relay({ RELAY_WIP_LIMIT: '5', CLAUDE_CONFIG_DIR: dir });
  t.after(async () => { await R.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = makeRepo(R.home);
  const brief = async (title) => {
    const task = (await R.call('POST', '/tasks', { title, repo })).body.task;
    const screen = await until(async () => { const s = await R.screen(task.owner.terminal); return /GOT\[[^\]\r\n]*Your task is to build[^\]\r\n]*\]/.test(s) && s; }, 'the whole brief');
    return briefOn(screen);
  };
  const office = async () => (await R.call('GET', '/chat/office')).body.posts.map((p) => p.text);

  // Settings marks each skill on a list as installed or not found.
  const dev = (await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'devExtraSkills');
  assert.strictEqual(dev.kind, 'skills');
  assert.deepStrictEqual(dev.skills.map((s) => s.name + ' ' + s.installed), ['mattpocock-skills:codebase-design true', 'pstack:principle-prove-it-works false']);
  assert.deepStrictEqual(dev.coded.map((s) => s.name + ' ' + s.installed), ['mattpocock-skills:implement true', 'mattpocock-skills:diagnosing-bugs true', 'mattpocock-skills:code-review true', 'pstack:blast-radius false', 'mattpocock-skills:pr true']);

  const first = await brief('First');
  assert.ok(first.startsWith('/mattpocock-skills:implement Your task is to build this now: First.'), 'a person-only implement starts the session as a slash command: ' + first.slice(0, 120));
  assert.ok(!first.includes('For the whole build') && !first.includes('SKILL.md'), 'and the paragraph no longer sends the session to read its file');
  assert.ok(first.includes('Start another PR body line "Self-review: "'), 'a Dev with code-review is told to write the line');
  assert.ok(first.includes('When a test fails and the cause is not clear, run mattpocock-skills:diagnosing-bugs. Why: finds the cause of a failing or flaky test instead of a retry, which the house rules forbid. Before you open the PR, run mattpocock-skills:code-review on your own diff against the ticket and CODING_STANDARDS.md. Why: catches what breaks the coding standards or misses the ticket before the reviewer does, which saves a review round. Before you open the PR, run mattpocock-skills:pr for the PR body. Why: writes the PR body in the house form, with the evidence and the Skills run line. Use these skills where they fit: mattpocock-skills:codebase-design (for a change of structure).'), first);
  assert.ok(first.includes('Put a line in the PR body that starts "Skills run: " and lists the skills you ran, or says "Skills run: none".'), first);
  assert.ok(first.includes('Where a skill and CLAUDE.md or the constitution differ, the repo\'s rules win.'));
  assert.ok(!first.includes('pstack:'), 'a skill that is not installed stays out of the brief');
  assert.ok(first.includes('Do not merge it.'), 'the brief still says the role\'s limits (article 6)');
  await brief('Second');
  const notices = (await office()).filter((x) => x.startsWith('Skills in Settings that are not installed'));
  assert.strictEqual(notices.length, 1, 'said once, not at every start: ' + JSON.stringify(notices));
  assert.match(notices[0], /pstack:blast-radius/);
  assert.match(notices[0], /\/plugin marketplace add cursor\/plugins, then \/plugin install pstack@cursor-plugins/);

  // A bad list is refused, and an empty one leaves the paragraph out.
  const bad = await R.call('POST', '/settings', { values: { devExtraSkills: 'tdd; rm -rf /' } });
  assert.deepStrictEqual([bad.status, bad.body.error], [400, 'bad_value']);
  assert.strictEqual((await R.call('POST', '/settings', { values: { devExtraSkills: '' } })).status, 200);
  const third = await brief('Third');
  assert.ok(third.startsWith('/mattpocock-skills:implement ') && third.includes('mattpocock-skills:diagnosing-bugs') && !third.includes('Use these skills'), 'empty extras leave the coded skills and no others');
});

test('a skill only a person can run is named with its SKILL.md to read, and a callable one is not', async (t) => {
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': MATT, 'pstack@cursor-plugins': { skills: { 'blast-radius': 'disable-model-invocation: true\n' } } });
  const R = await relay({ CLAUDE_CONFIG_DIR: dir });
  t.after(async () => { await R.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = makeRepo(R.home);
  const file = path.join(dir, 'plugins', 'cache', 'cursor-plugins', 'pstack', '1.0.0', 'skills', 'blast-radius', 'SKILL.md');
  const task = (await R.call('POST', '/tasks', { title: 'Build it', repo })).body.task;
  const screen = await until(async () => { const s = await R.screen(task.owner.terminal); return /GOT\[[^\]\r\n]*Your task is to build[^\]\r\n]*\]/.test(s) && s; }, 'the whole brief');
  const brief = briefOn(screen);
  assert.ok(brief.includes('Before you open the PR, run mattpocock-skills:code-review on your own diff against the ticket and CODING_STANDARDS.md. Why: catches what breaks the coding standards or misses the ticket before the reviewer does, which saves a review round. Before you open the PR, run pstack:blast-radius (it cannot be called, so read ' + file + ' and follow it). Why: lists what else the change can break, which the PR\'s evidence must name. Before you open the PR, run mattpocock-skills:pr for the PR body.'), brief);
  assert.ok(brief.startsWith('/mattpocock-skills:implement Your task'), brief.slice(0, 80));
  assert.strictEqual(brief.split('SKILL.md').length, 2, 'only blast-radius gets a path: implement is typed as its slash command');
  // The path is local: it stays out of Settings and #office.
  const settings = JSON.stringify((await R.call('GET', '/settings')).body.settings);
  assert.ok(!settings.includes(file), 'no path in Settings');
  assert.match(settings, /"name":"pstack:blast-radius","installed":true,"manual":true/);
  const office = (await R.call('GET', '/chat/office')).body.posts.map((p) => p.text).join(' ');
  assert.match(office, /pstack:principle-prove-it-works/, 'the one still missing is said');
  assert.ok(!office.includes(dir), 'no path in #office');
});

test('an idea reaches the PM as the to-tickets slash command when that skill is person-only, and as plain text when it is not installed', async (t) => {
  const seen = async (R, id) => { const s = await until(async () => { const x = await R.screen(id); return /GOT\[[^\]\r\n]*You are the product manager[^\]\r\n]*\]/.test(x) && x; }, 'the PM brief'); return s.match(/GOT\[([^\]\r\n]*You are the product manager[^\]\r\n]*)\]/)[1]; };
  const have = fakeClaude({ 'mattpocock-skills@claude-plugins-official': { skills: { 'engineering/to-tickets': 'disable-model-invocation: true\n' } } });
  const R = await relay({ CLAUDE_CONFIG_DIR: have });
  t.after(async () => { await R.stop(); fs.rmSync(have, { recursive: true, force: true }); });
  const repo = makeRepo(R.home);
  const ask = await R.call('POST', '/tickets/ask', { idea: 'A radio', repo });
  assert.strictEqual(ask.status, 201, JSON.stringify(ask.body));
  const brief = await seen(R, ask.body.terminal);
  assert.ok(brief.startsWith('/mattpocock-skills:to-tickets You are the product manager'), brief.slice(0, 100));
  assert.ok(!brief.includes('When an idea becomes tickets'), 'the paragraph does not tell it to read the file as well');

  const none = fakeClaude({ 'other@somewhere': { skills: { thing: '' } } });
  const R2 = await relay({ CLAUDE_CONFIG_DIR: none });
  t.after(async () => { await R2.stop(); fs.rmSync(none, { recursive: true, force: true }); });
  const ask2 = await R2.call('POST', '/tickets/ask', { idea: 'A radio', repo: makeRepo(R2.home) });
  assert.ok((await seen(R2, ask2.body.terminal)).startsWith('You are the product manager'), 'with the skill not installed the text goes in as before');
});

test('a Dev without the code-review skill installed is not told to write a Self-review line', (t) => {
  const { 'engineering/code-review': gone, ...rest } = MATT.skills;
  const dir = fakeClaude({ 'mattpocock-skills@claude-plugins-official': { skills: rest } });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }); });
  const dev = require('../skills.ts').brief('dev');
  assert.ok(dev.includes('Skills run: '), dev);
  assert.ok(!dev.includes('Self-review') && !dev.includes('code-review'), dev);
});
