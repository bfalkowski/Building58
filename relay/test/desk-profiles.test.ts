// Desk profiles (ticket 1378, part 1): a ticket starts at the desk its kind fits, with the desk's lines in the brief,
// and a desk changes nothing about who starts or merges.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until, sessionToken } from './helpers.ts';
import * as desks from '../desk-profiles.ts';
import { tokenReaches } from '../token-routes.ts';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-desk-profiles-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const plugin = path.join(home, 'plugin');
fs.mkdirSync(path.join(plugin, 'skills', 'implement'), { recursive: true });
fs.writeFileSync(path.join(plugin, 'skills', 'implement', 'SKILL.md'), '---\nname: implement\ndisable-model-invocation: true\n---\n');
fs.mkdirSync(path.join(home, 'config', 'plugins'), { recursive: true });
fs.writeFileSync(path.join(home, 'config', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'mattpocock-skills@m': [{ scope: 'user', installPath: plugin }] } }));
process.env.CLAUDE_CONFIG_DIR = path.join(home, 'config');
const tasks = await import('../tasks.ts');

const TEXT = 'docs = docs, readme = Change only docs and wording. Run no browser test. | threed = model art = Bake nothing by hand. | general-desk = = Keep to the ticket.';

test('the setting is read: good text gives desks, bad text is refused by name', () => {
  assert.ok(desks.ok(''));
  assert.deepStrictEqual(desks.parse(TEXT).desks.map((d) => [d.name, d.kinds]), [['docs', ['docs', 'readme']], ['threed', ['model', 'art']], ['general-desk', []]]);
  for (const bad of ['docs', 'docs = docs', 'docs = docs = a | docs = bug = b', 'a = x = 1 | b = = 2 | c = = 3', 'general = docs = x', 'a = Bad Kind = x', '1a = x = y', 'a = x = ' + 'z'.repeat(301), 'a = x = one\ntwo', Array.from({ length: 9 }, (_, i) => 'd' + i + ' = k = x').join(' | ')]) {
    assert.strictEqual(desks.ok(bad), false, bad.slice(0, 40));
    assert.strictEqual(desks.parse(bad).desks.length, 0);
  }
});

test('a kind picks its desk, else the default desk, else general', () => {
  assert.strictEqual(desks.pick(TEXT, 'docs').name, 'docs');
  assert.strictEqual(desks.pick(TEXT, 'art').name, 'threed');
  assert.strictEqual(desks.pick(TEXT, 'bug').name, 'general-desk', 'no kind fits: the default desk');
  assert.strictEqual(desks.pick(TEXT, null).name, 'general-desk');
  assert.deepStrictEqual(desks.pick('docs = docs = Docs only.', 'bug'), { name: 'general', kinds: [], lines: '', skills: [], model: '' }, 'no default desk: general');
  assert.deepStrictEqual(desks.pick('', 'docs'), { name: 'general', kinds: [], lines: '', skills: [], model: '' });
});

test('the brief carries the desk\'s lines, and nothing else changes', () => {
  const base = { title: 'T', worktree: home, branch: 'task/t', base: 'main', ticket: '1', kind: 'docs' };
  const at = (d) => tasks.briefing({ ...base, desk: d }).rules;
  const docs = at(desks.pick(TEXT, 'docs')), none = at(desks.pick('', 'docs'));
  assert.match(docs, /Your desk is docs\. Change only docs and wording\. Run no browser test\./);
  assert.doesNotMatch(none, /Your desk is/);
  assert.strictEqual(docs.replace(/ Your desk is docs\. Change only docs and wording\. Run no browser test\./, ''), none, 'the lines are the only difference');
});

test('a desk holds no right: it is a name, kinds and lines, and no token route reads it', () => {
  assert.deepStrictEqual(Object.keys(desks.pick(TEXT, 'docs')).sort(), ['kinds', 'lines', 'model', 'name', 'skills']);
  assert.strictEqual(tokenReaches({ role: 'dev' }, 'POST', '/merge'), false);
  assert.strictEqual(tokenReaches({ role: 'dev' }, 'POST', '/tickets/1/start'), false);
});

test('a docs ticket starts at the docs desk, and a full room still refuses the start', async (t) => {
  const R = await relay({ CLAUDE_CONFIG_DIR: path.join(home, 'config') }); t.after(R.stop);
  const repo = makeRepo(R.home);
  const bad = await R.call('POST', '/settings', { values: { deskProfiles: 'docs = docs' } });
  assert.deepStrictEqual([bad.status, bad.body.error], [400, 'bad_value']);
  assert.strictEqual((await R.call('POST', '/settings', { values: { deskProfiles: TEXT } })).status, 200);
  const made = await R.call('POST', '/tasks', { title: 'Fix the readme', repo, kind: 'docs' });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const docs = made.body.task;
  assert.deepStrictEqual(docs.desk, { name: 'docs', lines: 'Change only docs and wording. Run no browser test.', skills: [], model: '' });
  const bug = (await R.call('POST', '/tasks', { title: 'Fix a bug', repo, kind: 'bug' })).body.task;
  assert.strictEqual(bug.desk.name, 'general-desk');
  assert.strictEqual((await R.call('POST', '/tasks', { title: 'Three', repo, kind: 'docs' })).status, 201);
  const third = await R.call('POST', '/tasks', { title: 'Four', repo, kind: 'docs' });
  assert.deepStrictEqual([third.status, third.body.error], [409, 'wip_limit'], 'a desk does not lift the WIP limit');
});

const FULL = 'docs = docs = Change only docs. = mattpocock-skills:implement = sonnet | art = art = Keep to the art. = = haiku | plain = = Keep to the ticket.';
const started = async (R, id) => until(async () => { const s = await R.screen(id); return s.includes('child session:') && s.replace(/\s+/g, ''); }, 'the command');

test('a profile may name skills and a model: parsed, and unknown ones are refused with the name', () => {
  assert.deepStrictEqual(desks.parse(FULL).desks.map((d) => [d.name, d.skills, d.model]), [['docs', ['mattpocock-skills:implement'], 'sonnet'], ['art', [], 'haiku'], ['plain', [], '']]);
  assert.strictEqual(desks.parse('a = x = one = s1').problem === null, true, 'four parts: the lines hold an =');
  assert.match(desks.check('a = x = one = two = three = four = five') || '', /skill four for a/, 'the last two parts are the skills and model');
  assert.strictEqual(desks.parse('a = x = one = s1 s2 s3 s4 s5 = opus').problem === null, false, 'five skills');
  assert.strictEqual(desks.parse('a = x = one = = bad model').problem === null, false, 'a model with a space');
  assert.strictEqual(desks.check(FULL), null);
  assert.match(desks.check('a = x = l = mattpocock-skills:nope = sonnet') || '', /skill mattpocock-skills:nope for a, which this room does not have/);
  assert.match(desks.check('a = x = l = mattpocock-skills:implement = gpt-9') || '', /model gpt-9 for a, which this room does not know/);
  for (const good of ['opus', 'claude-sonnet-5-5', 'claude-opus-5-5[1m]', 'claude-fable-5-2']) assert.strictEqual(desks.check('a = x = l = = ' + good), null, good);
  assert.deepStrictEqual(desks.pick(FULL, 'docs').skills, ['mattpocock-skills:implement']);
  assert.deepStrictEqual(Object.keys(desks.pick(FULL, 'docs')).sort(), ['kinds', 'lines', 'model', 'name', 'skills'], 'still no right on a desk');
  assert.strictEqual(desks.named(FULL, 'art').model, 'haiku');
  assert.strictEqual(desks.named(FULL, 'nope'), null);
});

test('a ticket of a kind starts at its desk with its skills and model, and a person moves the desk', async (t) => {
  const R = await relay({ CLAUDE_CONFIG_DIR: path.join(home, 'config') }); t.after(R.stop);
  const repo = makeRepo(R.home);
  for (const bad of ['docs = docs = x = mattpocock-skills:nope = sonnet', 'docs = docs = x = = gpt-9']) {
    const r = await R.call('POST', '/settings', { values: { deskProfiles: bad } });
    assert.deepStrictEqual([r.status, r.body.error], [400, 'bad_value'], bad);
  }
  assert.strictEqual((await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'deskProfiles').value, '', 'a refused save changes nothing');
  assert.strictEqual((await R.call('POST', '/settings', { values: { deskProfiles: FULL } })).status, 200);
  const made = await R.call('POST', '/tasks', { title: 'Fix the readme', repo, kind: 'docs' });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const task = made.body.task;
  assert.deepStrictEqual(task.desk, { name: 'docs', lines: 'Change only docs.', skills: ['mattpocock-skills:implement'], model: 'sonnet' });
  const first = await started(R, task.owner.terminal);
  assert.match(first, /--modelsonnet/);
  assert.match(first, /Yourdeskisdocs\.Changeonlydocs\./);
  assert.match(first, /mattpocock-skills:implement\(itcannotbecalled/);

  const person = await R.call('POST', '/tasks/' + task.id + '/desk', { desk: 'nope' });
  assert.deepStrictEqual([person.status, person.body.error], [400, 'no_desk']);
  const moved = await R.call('POST', '/tasks/' + task.id + '/desk', { desk: 'art' });
  assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
  assert.deepStrictEqual([moved.body.task.desk.name, moved.body.task.desk.model, moved.body.task.state], ['art', 'haiku', 'building']);
  await R.call('POST', '/terminals/' + task.owner.terminal + '/stop', {});
  await until(async () => !(await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === task.owner.terminal), 'the Dev to stop');
  const back = await R.call('POST', '/tasks/' + task.id + '/resume', {});
  assert.strictEqual(back.status, 200, JSON.stringify(back.body));
  const next = await started(R, back.body.task.worker.terminal);
  assert.match(next, /--modelhaiku/);
  assert.match(next, /Yourdeskisart\.Keeptotheart\./);
  assert.doesNotMatch(next, /Changeonlydocs/);

  const general = await R.call('POST', '/tasks/' + task.id + '/desk', { desk: 'general' });
  assert.deepStrictEqual([general.status, general.body.task.desk], [200, { name: 'general', lines: '', skills: [], model: '' }]);
  const list = await R.call('GET', '/tasks');
  assert.deepStrictEqual(list.body.desks, ['general', 'docs', 'art', 'plain']);
});

test('the desk route refuses a done task and a session token, and a desk changes no right', async (t) => {
  const R = await relay({ CLAUDE_CONFIG_DIR: path.join(home, 'config') }); t.after(R.stop);
  const repo = makeRepo(R.home);
  await R.call('POST', '/settings', { values: { deskProfiles: FULL } });
  const task = (await R.call('POST', '/tasks', { title: 'Fix', repo, kind: 'docs' })).body.task;
  const agent = await R.call('POST', '/tasks/' + task.id + '/desk', { desk: 'art' }, { 'X-Office-Token': await until(() => { try { return sessionToken(task.owner.sessionId); } catch (e) { return null; } }, 'its token') });
  assert.ok(agent.status === 401 || agent.status === 403, String(agent.status));
  assert.strictEqual((await R.call('GET', '/tasks/' + task.id)).body.task.desk.name, 'docs', 'the session did not move it');
  assert.strictEqual((await R.call('POST', '/tasks/' + task.id + '/move', { to: 'done' })).status, 200);
  const done = await R.call('POST', '/tasks/' + task.id + '/desk', { desk: 'art' });
  assert.deepStrictEqual([done.status, done.body.error], [409, 'done']);
  assert.strictEqual(tokenReaches({ role: 'dev' }, 'POST', '/tasks/' + task.id + '/desk'), false);
  assert.strictEqual(tokenReaches({ role: 'dev' }, 'POST', '/merge'), false);
  assert.strictEqual(tokenReaches({ role: 'dev' }, 'POST', '/tickets/1/start'), false);
});
