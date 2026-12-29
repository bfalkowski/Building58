// The Update record (relay/updates.ts): what an entry holds, read from a real git folder, and what is kept.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-updates-')));
process.env.RELAY_UPDATES_FILE = path.join(home, 'updates.json');
const updates = await import('../updates.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: Object.assign({}, process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }) }).trim();
const dated = (date) => ({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
function commit(cwd, name, date, message) {
  fs.writeFileSync(path.join(cwd, name), name);
  sh(cwd, 'add', name);
  execFileSync('git', ['commit', '-qm', message], { cwd, env: Object.assign({}, process.env, dated(date), { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }) });
}

test('an entry holds the commits it came from and went to, and each merged PR with its first commit', async () => {
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'a', '2026-11-29T08:00:00Z', 'start');
  const from = sh(repo, 'rev-parse', 'HEAD');
  sh(repo, 'checkout', '-q', '-b', 'task/x');
  commit(repo, 'b', '2026-11-29T09:00:00Z', 'first commit');
  commit(repo, 'c', '2026-11-29T10:00:00Z', 'second commit');
  sh(repo, 'checkout', '-q', 'main');
  execFileSync('git', ['merge', '--no-ff', '-m', 'Merge pull request #696 from o/task/x', '-m', 'Baked look test', 'task/x'], { cwd: repo, env: Object.assign({}, process.env, dated('2026-11-29T14:20:40Z'), { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }) });
  const to = sh(repo, 'rev-parse', 'HEAD');

  const entry = await updates.note(repo, { startedAt: Date.parse('2026-11-29T14:50:00Z'), endedAt: Date.parse('2026-11-29T15:10:00Z'), from, to, waitedMs: 120000, result: 'done' });
  assert.strictEqual(entry.result, 'done');
  assert.strictEqual(entry.from, from);
  assert.strictEqual(entry.to, to);
  assert.strictEqual(entry.waitedMs, 120000);
  assert.deepStrictEqual(entry.commits, [to]);
  assert.deepStrictEqual(entry.prs, [{ pr: 696, sha: to, mergedAt: '2026-11-29T14:20:40.000Z', firstCommitAt: '2026-11-29T09:00:00.000Z', revert: null }]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(updates.FILE, 'utf8')).updates, [entry], 'it is kept in the state folder');
});

test('a refused Update is kept with its result, and a bad result is not kept', async () => {
  const before = updates.updatesList().length;
  const refused = await updates.note(home, { startedAt: Date.now() - 1000, result: 'refused' });
  assert.strictEqual(refused.result, 'refused');
  assert.strictEqual(refused.from, null);
  assert.strictEqual(await updates.note(home, { startedAt: Date.now(), result: 'maybe' }), null);
  assert.strictEqual(updates.updatesList().length, before + 1);
});

test('an Update that pulled nothing new, from and to the same commit, is not kept as done', async () => {
  const before = updates.updatesList().length;
  const same = 'c'.repeat(40);
  assert.strictEqual(await updates.note(home, { startedAt: Date.now() - 1000, from: same, to: same, result: 'done' }), null);
  assert.strictEqual(updates.updatesList().length, before);
});

test('entries older than 90 days go', async () => {
  const old = Date.now() - 91 * 24 * 3600000;
  await updates.note(home, { startedAt: old - 1000, endedAt: old, result: 'refused' });
  assert.ok(updates.updatesList().every((u) => Date.parse(u.endedAt) > Date.now() - 90 * 24 * 3600000));
});

test('main\'s red and green are kept, one failure for each red spell', () => {
  updates.noteMain('/r', 'main', { state: 'red', run: { sha: 's1', at: '2026-11-29T14:20:41Z' } });
  updates.noteMain('/r', 'main', { state: 'red', run: { sha: 's1', at: '2026-11-29T14:20:41Z' } });
  updates.noteMain('/r', 'main', { state: 'green', at: '2026-11-29T15:04:49Z' });
  assert.deepStrictEqual(updates.redsList(['/r']), [{ repo: '/r', branch: 'main', sha: 's1', since: '2026-11-29T14:20:41.000Z', restoredAt: '2026-11-29T15:04:49.000Z' }]);
  assert.deepStrictEqual(updates.redsList(['/other']), []);
});

test('markRed marks the red of its commit once, and no other', () => {
  updates.noteMain('/m', 'main', { state: 'red', run: { sha: 'm1', at: '2026-11-29T14:20:41Z' } });
  updates.markRed('/m', 'main', 'other', true);
  assert.strictEqual(updates.redsList(['/m'])[0].timeout, undefined);
  updates.markRed('/m', 'main', 'm1', true);
  updates.markRed('/m', 'main', 'm1', false);
  assert.strictEqual(updates.redsList(['/m'])[0].timeout, true);
});
