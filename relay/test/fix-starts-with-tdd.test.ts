// A Dev's ticket of kind bug, flaky or jam starts with tdd typed in, a feature with implement (ticket 1272).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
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
const tasks = require('../tasks.ts');

const briefOf = (kind) => tasks.briefing({ title: 'T', worktree: home, branch: 'task/t', base: 'main', ticket: '1', kind });

for (const kind of ['bug', 'flaky', 'jam']) {
  test('a ' + kind + ' ticket starts with the tdd command and carries the lines implement gave', () => {
    const text = briefOf(kind);
    assert.ok(text.startsWith('/mattpocock-skills:tdd Your task is to build this now'), text.slice(0, 80));
    assert.ok(!text.includes('mattpocock-skills:implement'));
    assert.match(text, /Keep to the ticket\. .*the full test suite once at the end\. Once done, call the Skill tool with code-review/);
    assert.match(text, /The command typed for you counts as run: list it\./);
  });
}

for (const kind of ['feature', 'docs', undefined]) {
  test('a ' + kind + ' ticket keeps the implement command', () => {
    const text = briefOf(kind);
    assert.ok(text.startsWith('/mattpocock-skills:implement Your task is to build this now'));
    assert.ok(!text.includes('Keep to the ticket.'));
  });
}
