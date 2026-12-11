// POST /floor/move-copies (relay/floor.ts) through a real relay: Move them away on a Needs you line moves the
// iCloud copies out of a task's checkout, and only for the person.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, sessionToken } = require('./helpers.ts');

test('the person moves the copies out of a task checkout, a session token is refused, and a bad task is 404', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '8' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const made = await R.call('POST', '/tasks', { title: 'A task', repo });
  const wt = made.body.task.worktree;
  const tracked = fs.readdirSync(wt).find((f) => /^[\w-]+\.\w+$/.test(f) && f !== '.git');
  const copy = tracked.replace(/(\.\w+)$/, ' 2$1');
  fs.writeFileSync(path.join(wt, copy), 'copy\n');
  fs.writeFileSync(path.join(wt, 'mine.txt'), 'work\n');

  assert.strictEqual((await R.call('POST', '/floor/move-copies', { task: 'nope' })).status, 404);
  const token = await until(() => { try { return { 'X-Office-Token': sessionToken(made.body.task.owner.sessionId) }; } catch (e) { return null; } }, 'the token');
  assert.strictEqual((await R.call('POST', '/floor/move-copies', { task: made.body.task.id }, token)).status, 401, 'not for a session');
  assert.ok(fs.existsSync(path.join(wt, copy)));

  const r = await R.call('POST', '/floor/move-copies', { task: made.body.task.id });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual(r.body.moved, [copy]);
  assert.ok(!fs.existsSync(path.join(wt, copy)));
  assert.strictEqual(fs.readFileSync(path.join(r.body.to, copy), 'utf8'), 'copy\n');
  assert.ok(fs.existsSync(path.join(wt, 'mine.txt')), 'other work stays');
});
