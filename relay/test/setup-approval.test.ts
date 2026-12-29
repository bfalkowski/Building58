// A setup change a person already chose is pulled, and one no person chose is held (relay/setup-approval.ts): through
// a real git repo and a fake gh that answers GET pulls/N and pulls/N/reviews from a table in the test.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-'));
const table = path.join(dir, 'table.json');
const fake = path.join(dir, 'gh');
fs.writeFileSync(fake, '#!/usr/bin/env bun\nconst fs = require("fs");\nconst t = JSON.parse(fs.readFileSync(' + JSON.stringify(table) + ', "utf8"));\nconst route = process.argv[3];\nconst m = /pulls\\/(\\d+)(\\/reviews)?/.exec(route);\nconst e = m && t[m[1]];\nif (!e) { process.stderr.write("not found"); process.exit(1); }\nprocess.stdout.write(JSON.stringify(m[2] ? e.reviews : e.pr));\n', { mode: 0o755 });
process.env.GH_CMD = fake;
const approval = await import('../setup-approval.ts');

const sh = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
sh('init', '-q', '-b', 'main');
fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
sh('add', '.'); sh('commit', '-qm', 'start');
const head = () => sh('rev-parse', 'HEAD');
const change = (file, subject) => { fs.appendFileSync(path.join(dir, file), 'x\n'); sh('add', file); sh('commit', '-qm', subject); return sh('rev-parse', 'HEAD'); };
const user = (login) => ({ login, type: 'User' });
const app = { login: 'room[bot]', type: 'Bot' };

test('a setup change in a PR a person merged is pulled, and the PR is named', async () => {
  const start = head();
  const sha = change('package.json', 'Merge pull request #1613 from x/y');
  fs.writeFileSync(table, JSON.stringify({ 1613: { pr: { merged: true, merge_commit_sha: sha, merged_by: user('boss') }, reviews: [] } }));
  const out = await approval.judge(dir, start, sha, ['package.json']);
  assert.deepStrictEqual(out.held, []);
  assert.deepStrictEqual(out.approved.map((a) => [a.file, a.pr, a.by, a.how]), [['package.json', '1613', 'boss', 'merged']]);
});

test('a setup change the App merged is pulled only with a person\'s approval; with none it is held', async () => {
  const start = head();
  const sha = change('bun.lock', 'Merge pull request #1700 from x/y');
  fs.writeFileSync(table, JSON.stringify({ 1700: { pr: { merged: true, merge_commit_sha: sha, merged_by: app }, reviews: [{ state: 'APPROVED', user: app }, { state: 'COMMENTED', user: user('boss') }] } }));
  const held = await approval.judge(dir, start, sha, ['bun.lock']);
  assert.deepStrictEqual(held.held, ['bun.lock']);
  assert.deepStrictEqual(held.approved, []);
  fs.writeFileSync(table, JSON.stringify({ 1700: { pr: { merged: true, merge_commit_sha: sha, merged_by: app }, reviews: [{ state: 'APPROVED', user: user('owner') }] } }));
  const pulled = await approval.judge(dir, start, sha, ['bun.lock']);
  assert.deepStrictEqual(pulled.held, []);
  assert.strictEqual(pulled.approved[0].how, 'approved');
});

test('a push with no PR, a PR number that is not this commit, and a gh failure all stay held', async () => {
  const start = head();
  const direct = change('bunfig.toml', 'push by the app');
  fs.writeFileSync(table, '{}');
  assert.deepStrictEqual((await approval.judge(dir, start, direct, ['bunfig.toml'])).held, ['bunfig.toml']);
  const forged = change('setup.sh', 'Merge pull request #1613 from x/y');
  fs.writeFileSync(table, JSON.stringify({ 1613: { pr: { merged: true, merge_commit_sha: 'other', merged_by: user('boss') }, reviews: [] } }));
  assert.deepStrictEqual((await approval.judge(dir, start, forged, ['setup.sh'])).held, ['setup.sh']);
  fs.writeFileSync(table, '{}');
  assert.deepStrictEqual((await approval.judge(dir, start, forged, ['setup.sh'])).held, ['setup.sh']);
});

test('one approved and one unapproved setup file in the same range: only the unapproved one is held', async () => {
  const start = head();
  const good = change('plugins.json', 'Merge pull request #1800 from x/y');
  const bad = change('compose.yaml', 'direct push');
  fs.writeFileSync(table, JSON.stringify({ 1800: { pr: { merged: true, merge_commit_sha: good, merged_by: user('boss') }, reviews: [] } }));
  const out = await approval.judge(dir, start, bad, ['plugins.json', 'compose.yaml']);
  assert.deepStrictEqual(out.held, ['compose.yaml']);
  assert.deepStrictEqual(out.approved.map((a) => a.file), ['plugins.json']);
});
