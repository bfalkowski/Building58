// A review starts with the reviewer's first step typed in as a slash command, as a Dev starts with
// implement (relay/checkouts.ts, relay/terminal.ts, skills.startWith). With code-review installed the
// session's first line is /mattpocock-skills:code-review, then the prompt and the brief. With it not
// installed the review starts with the prompt and the brief alone. Both routes are checked: a review of a
// PR, and Get a review on a session with no PR. The brief keeps its verdict ask.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until } = require('./helpers.js');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';

function claudeWith(names) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-')));
  const at = path.join(dir, 'plugins', 'cache', 'claude-plugins-official', 'mattpocock-skills', '1.0.0');
  fs.mkdirSync(path.join(dir, 'plugins'), { recursive: true });
  for (const n of names) {
    fs.mkdirSync(path.join(at, 'skills', n), { recursive: true });
    fs.writeFileSync(path.join(at, 'skills', n, 'SKILL.md'), '---\nname: ' + n + '\ndescription: a skill\n---\n');
  }
  fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'mattpocock-skills@claude-plugins-official': [{ scope: 'user', installPath: at, version: '1.0.0' }] } }));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'mattpocock-skills@claude-plugins-official': true } }));
  return dir;
}

async function review(installed, body) {
  const dir = claudeWith(installed);
  const R = await relay({ CLAUDE_CONFIG_DIR: dir }), repo = makeRepo(R.home);
  const origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/pull/7/head');
  const r = await R.call('POST', body.pr ? '/checkouts' : '/terminals', Object.assign({ from: repo, cwd: repo }, body));
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const screen = await until(async () => { const s = await R.screen(r.body.id); return /GOT\[[^\]]*Please review it\.[^\]]*\]/.test(s) && s; }, 'the review prompt');
  await R.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  return screen.replace(/\s+/g, ' ');
}

test('a review of a PR starts with the first step typed in, and with its skill not installed starts with the brief alone', async () => {
  const typed = await review(['code-review', 'pr'], { pr: PR, prompt: 'Please review it.' });
  assert.ok(typed.includes('GOT[/mattpocock-skills:code-review Please review it.'), typed);
  assert.ok(typed.includes('Skills run: '), 'the brief is still there');
  const alone = await review(['pr'], { pr: PR, prompt: 'Please review it.' });
  assert.ok(alone.includes('GOT[Please review it.'), alone);
  assert.ok(!alone.includes('/mattpocock-skills:code-review'), alone);
});

test('Get a review on a session with no PR starts with the first step typed in too', async () => {
  const typed = await review(['code-review'], { role: 'reviewer', title: 'Review', prompt: 'Please review it.' });
  assert.ok(typed.includes('GOT[/mattpocock-skills:code-review Please review it.'), typed);
  const alone = await review([], { role: 'reviewer', title: 'Review', prompt: 'Please review it.' });
  assert.ok(alone.includes('GOT[Please review it.'), alone);
});
