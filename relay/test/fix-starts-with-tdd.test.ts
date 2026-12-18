// A Dev's ticket of kind bug, flaky or jam starts with tdd typed in, a feature with implement (ticket 1272).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-fix-tdd-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const plugin = path.join(home, 'plugin');
for (const n of ['implement', 'tdd', 'code-review']) {
  fs.mkdirSync(path.join(plugin, 'skills', n), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'skills', n, 'SKILL.md'), '---\nname: ' + n + (n === 'code-review' ? '' : '\ndisable-model-invocation: true') + '\n---\n');
}
fs.mkdirSync(path.join(home, 'config', 'plugins'), { recursive: true });
fs.writeFileSync(path.join(home, 'config', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'mattpocock-skills@m': [{ scope: 'user', installPath: plugin }] } }));
process.env.CLAUDE_CONFIG_DIR = path.join(home, 'config');
const tasks = await import('../tasks.ts');

const briefOf = (kind) => tasks.briefing({ title: 'T', worktree: home, branch: 'task/t', base: 'main', ticket: '1', kind });

for (const kind of ['bug', 'flaky', 'jam']) {
  test('a ' + kind + ' ticket starts with the tdd command and carries the lines implement gave', () => {
    const { typed, rules } = briefOf(kind), text = rules;
    assert.ok(typed.startsWith('/mattpocock-skills:tdd Your task is to build this now'), typed.slice(0, 80));
    assert.ok(!typed.includes('mattpocock-skills:implement') && !text.includes('mattpocock-skills:implement'));
    assert.match(text, /Keep to the ticket\. .*the full test suite once at the end\. Once done, call the Skill tool with code-review/);
    assert.match(text, /The command typed for you counts as run: list it\./);
  });
}

for (const kind of ['feature', 'docs', undefined]) {
  test('a ' + kind + ' ticket keeps the implement command', () => {
    const { typed, rules } = briefOf(kind);
    assert.ok(typed.startsWith('/mattpocock-skills:implement Your task is to build this now'));
    assert.ok(!rules.includes('Keep to the ticket.'));
  });
}
