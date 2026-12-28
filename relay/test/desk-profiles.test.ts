// Desk profiles (ticket 1378, part 1): a ticket starts at the desk its kind fits, with the desk's lines in the brief,
// and a desk changes nothing about who starts or merges.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo } from './helpers.ts';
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
  assert.deepStrictEqual(desks.pick('docs = docs = Docs only.', 'bug'), { name: 'general', kinds: [], lines: '' }, 'no default desk: general');
  assert.deepStrictEqual(desks.pick('', 'docs'), { name: 'general', kinds: [], lines: '' });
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
  assert.deepStrictEqual(Object.keys(desks.pick(TEXT, 'docs')).sort(), ['kinds', 'lines', 'name']);
  assert.strictEqual(tokenReaches({ role: 'dev' }, 'POST', '/merge'), false);
  assert.strictEqual(tokenReaches({ role: 'dev' }, 'POST', '/tickets/1/start'), false);
});

test('a docs ticket starts at the docs desk, and a full room still refuses the start', async (t) => {
  const R = await relay(); t.after(R.stop);
  const repo = makeRepo(R.home);
  const bad = await R.call('POST', '/settings', { values: { deskProfiles: 'docs = docs' } });
  assert.deepStrictEqual([bad.status, bad.body.error], [400, 'bad_value']);
  assert.strictEqual((await R.call('POST', '/settings', { values: { deskProfiles: TEXT } })).status, 200);
  const made = await R.call('POST', '/tasks', { title: 'Fix the readme', repo, kind: 'docs' });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const docs = made.body.task;
  assert.deepStrictEqual(docs.desk, { name: 'docs', lines: 'Change only docs and wording. Run no browser test.' });
  const bug = (await R.call('POST', '/tasks', { title: 'Fix a bug', repo, kind: 'bug' })).body.task;
  assert.strictEqual(bug.desk.name, 'general-desk');
  assert.strictEqual((await R.call('POST', '/tasks', { title: 'Three', repo, kind: 'docs' })).status, 201);
  const third = await R.call('POST', '/tasks', { title: 'Four', repo, kind: 'docs' });
  assert.deepStrictEqual([third.status, third.body.error], [409, 'wip_limit'], 'a desk does not lift the WIP limit');
});
