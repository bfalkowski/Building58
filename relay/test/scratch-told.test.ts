// tellDirty (relay/autopilot.ts): a merge held for a changed source file tells the Dev once which file; a deleted scratch file tells it nothing.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-told-dirty-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json') });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const autopilot = await import('../autopilot.ts');
const delivery = await import('../delivery.ts');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();

test('a changed source file is told to the Dev once; a deleted scratch file is not told, and a clean checkout lets it be told again', () => {
  const repo = path.join(home, 'repo');
  sh(home, 'init', '-q', '-b', 'main', repo);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  fs.writeFileSync(path.join(repo, '.reply.md'), 'old\n');
  sh(repo, 'add', '-f', '-A'); sh(repo, 'commit', '-qm', 'one');
  const task = { id: 't1', pr: 'https://github.com/acme/widgets/pull/9', worktree: repo };
  const dev = { id: 'term-1', sessionId: 's1', exited: false };
  const sent = () => delivery.pending('c').filter((d) => d.key === 'autopilot-dirty t1');
  fs.rmSync(path.join(repo, '.reply.md'));
  autopilot.tellDirty('c', task, dev);
  assert.strictEqual(sent().length, 0, 'a deleted scratch file');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  autopilot.tellDirty('c', task, dev);
  autopilot.tellDirty('c', task, dev);
  assert.strictEqual(sent().length, 1, 'told once');
  delivery.dropWhere((key) => key === 'autopilot-dirty t1');
  autopilot.tellDirty('c', task, dev);
  assert.strictEqual(sent().length, 0, 'the same files are not told again');
  sh(repo, 'checkout', '--', 'a.txt');
  autopilot.tellDirty('c', task, dev);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'three\n');
  autopilot.tellDirty('c', task, dev);
  assert.strictEqual(sent().length, 1, 'told again after a clean look');
});
