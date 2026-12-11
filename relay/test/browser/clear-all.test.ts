// One button per pile of overnight rows (T-420), in a browser (relay/test/browser/page.ts), with WebGL off:
// OK all marks every finished reviewer row as seen, and Clean up all cleans every leftover checkout and
// every done task with the call each row's own button uses. A checkout or task that holds files git
// ignores is deleted too, with no question, and the one line says how many. One that git refuses to remove is
// named in that line with the relay's reason.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { makeRepo, until } from '../helpers.ts';
const { office, pageTest, errorsBut } = require('./page.ts');

let o;
test.before(async () => { o = await office({ env: { RELAY_WIP_LIMIT: '5' } }); });
test.after(() => o && o.stop());
const get = () => o;

const commit = (cwd, file) => {
  fs.writeFileSync(path.join(cwd, file), 'x\n');
  execFileSync('git', ['add', file], { cwd });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', file], { cwd });
};
const running = async (id) => (await o.R.call('GET', '/terminals')).body.terminals.some((x) => x.id === id && x.running);
async function stopped(id) {
  await o.R.call('POST', '/terminals/' + id + '/stop', {});
  await until(async () => !(await running(id)), 'the session to stop');
}
// What a checkout holds besides its work: an ignored file, which Clean up deletes, or an uncommitted
// change to a tracked file, which git refuses to remove.
function leave(cwd, what) {
  if (what === 'ignored') fs.writeFileSync(path.join(cwd, 'secret.env'), 'A=1\n');
  if (what === 'dirty') fs.writeFileSync(path.join(cwd, 'a.txt'), 'changed\n');
}
// A checkout of repo with a commit in it and nobody in it, so it stays as a row.
async function leftover(repo, what?) {
  const r = await o.R.call('POST', '/checkouts', { from: repo });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  commit(r.body.cwd, 'work.txt');
  leave(r.body.cwd, what);
  await stopped(r.body.id);
  return { cwd: r.body.cwd, id: r.body.checkout.id };
}
async function doneTask(repo, title, what?) {
  const task = (await o.R.call('POST', '/tasks', { title, repo })).body.task;
  assert.ok(task, 'the task started');
  assert.strictEqual((await o.R.call('POST', '/tasks/' + task.id + '/move', { to: 'done' })).status, 200);
  await stopped(task.owner.terminal);
  leave(task.worktree, what);
  return task;
}

pageTest('one click clears each pile, rows with ignored files go with no question, and a refused row is named', get, async (p) => {
  const repo = makeRepo(o.R.home, 'pile-repo');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'secret.env\n');
  execFileSync('git', ['add', '.gitignore'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore'], { cwd: repo });
  const plain = [await leftover(repo), await leftover(repo)], kept = await leftover(repo, 'ignored'), dirty = await leftover(repo, 'dirty');
  const tasks = [await doneTask(repo, 'Night task one'), await doneTask(repo, 'Night task two'), await doneTask(repo, 'Night task three')];
  const keptTask = await doneTask(repo, 'Night task with secrets', 'ignored'), dirtyTask = await doneTask(repo, 'Night task half done', 'dirty');

  // Three reviews that finished in the night. Only a reviewer's real end makes one, so the page reads them
  // from the relay's answer with these added.
  const finished = [1, 2, 3].map((n) => ({ id: 'rev' + n, title: 'Review PR #' + n, pr: 'https://github.com/o/r/pull/' + n, kind: 'comment', url: 'https://github.com/o/r/pull/' + n, at: '2026-11-22T0' + n + ':00:00.000Z' }));
  await p.page.route((u) => u.pathname === '/channels/t/terminals', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch(), body = await res.json();
    if (body.enabled) body.finished = finished.concat(body.finished || []);
    return route.fulfill({ response: res, json: body });
  });
  await p.open();
  const b = p.page.locator('#tasks > header h2 .fold');
  if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click();

  // Finished rows: OK all marks the three as seen at once, and keeps each as seen in this browser.
  const finishedRow = p.page.locator('.cc-ask', { hasText: /finished Review PR #\d/ });
  await until(async () => (await finishedRow.count()) === 3, 'three finished rows');
  await p.page.getByRole('button', { name: 'OK all' }).click();
  await finishedRow.first().waitFor({ state: 'detached' });
  assert.strictEqual(await p.page.getByRole('button', { name: 'OK all' }).count(), 0, 'no OK all with nothing to OK');
  const seen = JSON.parse(await p.page.evaluate(() => localStorage.getItem('office.finishedSeen')));
  assert.deepStrictEqual(finished.map((f) => f.id + f.at).filter((x) => !seen.includes(x)), [], 'each is kept as seen');

  // Leftover checkouts: three go, the ignored file with them, and the one git refuses is named.
  const leftRow = (cwd) => p.page.locator('.cc-ask', { hasText: 'with nobody in it: ' + cwd });
  for (const c of plain.concat(kept, dirty)) await leftRow(c.cwd).waitFor();
  await p.page.locator('#office-notes').getByRole('button', { name: 'Clean up all' }).click();
  await p.page.locator('#cc-status', { hasText: 'Clean up all removed 3 checkouts, 1 of them with files git ignores. Could not clean up: ' + dirty.cwd + ' (Git kept the checkout: ' }).waitFor();
  assert.strictEqual(await p.page.getAttribute('#cc-status', 'data-state'), 'off', 'a refused row makes the line a warning');
  assert.ok(fs.existsSync(path.join(dirty.cwd, 'a.txt')), 'the refused checkout is still there');
  await leftRow(dirty.cwd).getByRole('button', { name: 'Clean up' }).waitFor();
  for (const c of plain.concat(kept)) { await leftRow(c.cwd).waitFor({ state: 'detached' }); assert.strictEqual(fs.existsSync(c.cwd), false, c.cwd + ' is gone'); }
  assert.strictEqual(await p.page.getByRole('button', { name: 'Delete them too' }).count(), 0, 'no Delete them too row');

  // Done tasks: one click removes the three, the one with ignored files goes too, and the one git
  // refuses is named.
  const taskRow = (t) => p.page.locator('#task-rows li', { hasText: t.title });
  for (const t of tasks.concat(keptTask, dirtyTask)) await taskRow(t).getByRole('button', { name: 'Clean up' }).waitFor();
  await p.page.locator('#tasks').getByRole('button', { name: 'Clean up all' }).click();
  await p.page.locator('#task-note', { hasText: 'Clean up all removed 4 tasks, 1 of them with files git ignores. Their branches are still there. Could not clean up: Night task half done (Git kept the checkout: ' }).waitFor();
  assert.strictEqual(await p.page.getAttribute('#task-note', 'data-bad'), '1', 'a refused row makes the line a warning');
  for (const t of tasks.concat(keptTask)) { await taskRow(t).waitFor({ state: 'detached' }); assert.strictEqual(fs.existsSync(t.worktree), false, t.title + ' checkout is gone'); }
  assert.strictEqual(await p.page.getByRole('button', { name: 'Delete them too' }).count(), 0, 'no Delete them too row');
  await taskRow(dirtyTask).getByRole('button', { name: 'Clean up' }).waitFor();
  assert.ok(fs.existsSync(dirtyTask.worktree), 'the refused task keeps its checkout');
  assert.deepStrictEqual((await o.R.call('GET', '/tasks')).body.tasks.map((t) => t.id).sort(), [dirtyTask.id]);
  assert.deepStrictEqual((await o.R.call('GET', '/checkouts')).body.checkouts.map((c) => c.id), [dirty.id]);
  const allowed = ['/checkouts/' + kept.id, '/checkouts/' + dirty.id, '/tasks/' + keptTask.id, '/tasks/' + dirtyTask.id].map((r) => '/channels/t' + r + '/clean');
  assert.deepStrictEqual(allowed.reduce((errors, route) => errorsBut({ errors }, 409, route), p.errors), [], 'only the 409s for ignored files and for git refusing');
  // Leave the relay empty for the next test.
  for (const cwd of [dirty.cwd, dirtyTask.worktree]) execFileSync('git', ['checkout', '--', 'a.txt'], { cwd });
  assert.strictEqual((await o.R.call('POST', '/checkouts/' + dirty.id + '/clean', {})).status, 200);
  assert.strictEqual((await o.R.call('POST', '/tasks/' + dirtyTask.id + '/clean', {})).status, 200);
});

pageTest('Clean up all says nothing about branches when it removed no task', get, async (p) => {
  const repo = makeRepo(o.R.home, 'none-repo');
  const both = [await doneTask(repo, 'Refused one', 'dirty'), await doneTask(repo, 'Refused two', 'dirty')];
  await p.open();
  const b = p.page.locator('#tasks > header h2 .fold');
  if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click();
  await p.page.locator('#tasks').getByRole('button', { name: 'Clean up all' }).click();
  await p.page.locator('#task-note', { hasText: /^Clean up all removed 0 tasks\. Could not clean up: Refused one \(Git kept the checkout: .*; Refused two \(Git kept the checkout: / }).waitFor();
  for (const t of both) assert.ok(fs.existsSync(t.worktree));
  for (const t of both) { execFileSync('git', ['checkout', '--', 'a.txt'], { cwd: t.worktree }); assert.strictEqual((await o.R.call('POST', '/tasks/' + t.id + '/clean', {})).status, 200); }
});

pageTest('Clean up on one task with ignored files removes it with no question', get, async (p) => {
  const repo = makeRepo(o.R.home, 'single-repo');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'secret.env\n');
  execFileSync('git', ['add', '.gitignore'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore'], { cwd: repo });
  const t = await doneTask(repo, 'Lone secret task', 'ignored');
  await p.open();
  const b = p.page.locator('#tasks > header h2 .fold');
  if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click();
  await p.page.locator('#task-rows li', { hasText: t.title }).getByRole('button', { name: 'Clean up' }).click();
  await p.page.locator('#task-note', { hasText: 'Removed its checkout. Branch ' + t.branch + ' is still there.' }).waitFor();
  assert.strictEqual(fs.existsSync(t.worktree), false);
  assert.strictEqual(await p.page.getByRole('button', { name: 'Delete them too' }).count(), 0);
});
