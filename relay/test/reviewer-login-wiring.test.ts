// A reviewer start in a GitHub App room with no gh-reviewer login leaves one Needs you item, and the item goes when the login is made.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, writeAnswers } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test('a reviewer that started with no gh login is on Needs you', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-'));
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-cfg-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, GITHUB_APP_ID: '1', GH_CONFIG_DIR: path.join(cfg, 'gh') });
  t.after(R.stop);
  const repo = makeRepo(R.home), PR = 'https://github.com/acme/widgets/pull/7';
  const upstream = path.join(R.home, 'upstream.git');
  sh(R.home, 'init', '-q', '--bare', upstream);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + upstream + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'checkout', '-q', '-b', 'feature');
  fs.writeFileSync(path.join(repo, 'pr.txt'), 'x\n'); sh(repo, 'add', 'pr.txt');
  sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'pr');
  const tip = sh(repo, 'rev-parse', 'HEAD');
  sh(repo, 'push', '-q', upstream, 'HEAD:refs/heads/feature');
  writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { headRefName: 'feature', headRefOid: tip, headRepository: { name: 'widgets' }, headRepositoryOwner: { login: 'acme' } } } }));
  const items = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'start-check' && /reviewer-login/.test(i.id));

  assert.strictEqual((await items()).length, 0, 'nothing before a reviewer starts');
  const r = await R.call('POST', '/checkouts', { from: repo, pr: PR });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const shown = await until(async () => { const i = await items(); return i.length ? i : null; }, 'the Needs you item');
  assert.match(shown[0].line, /cannot post/);

  const folder = path.join(cfg, 'gh-reviewer');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'hosts.yml'), 'github.com:\n    oauth_token: abc\n');
  await until(async () => ((await items()).length === 0), 'the item to go');
});
