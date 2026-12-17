// 1735: open PRs whose Dev is gone and is owed (task.needsDev) count toward the build limit, so Autopilot
// starts no new ticket while three wait. Three PRs that wait only on a review add nothing, so it starts one.
// Through a real relay, with the tasks written to its state file before it starts.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until, sleep } from './helpers.ts';

const PR = (n) => 'https://github.com/acme/widgets/pull/' + n;
const seeded = (n, extra?) => Object.assign({ id: 'seed' + n, ticket: 'T-' + n, title: 'Seed ' + n, state: 'in_review', by: 'Autopilot', pr: PR(n), repo: '/nowhere', worktree: '/nowhere', base: 'main', owner: { terminal: 'gone-' + n }, history: [] }, extra);

async function office(t, mark, seeds = 3) {
  const env = { RELAY_AUTOPILOT_TICK_MS: '200', RELAY_WIP_LIMIT: '3' };
  const first = await relay(env);
  let R = first;
  t.after(async () => { await R.stop(); await first.stop(); });
  const repo = makeRepo(R.home);
  await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo });
  await R.kill();
  const file = path.join(R.home, '.office-world', 'tasks.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ t: Array.from({ length: seeds }, (_, i) => i + 1).map((n) => seeded(n, mark ? { needsDev: { at: n, for: 'news' } } : {})) }));
  R = await relay(env, first.home);
  assert.strictEqual((await R.call('POST', '/settings', { values: { autopilotAtOnce: 5 } })).status, 200);
  await R.call('POST', '/autopilot', { on: true });
  return { R, repo, ap: async () => (await R.call('GET', '/autopilot')).body, count: async () => (await R.call('GET', '/tasks')).body.tasks.length };
}

test('three open PRs that wait for their Devs hold Autopilot back from a new ticket', async (t) => {
  const o = await office(t, true);
  await until(async () => /limit is 3/.test((await o.ap()).idle || ''), 'the idle line to name the limit');
  await sleep(600);
  assert.strictEqual(await o.count(), 3, 'no ticket started');
});

test('three open PRs that wait only on a review leave Autopilot free to start a ticket', async (t) => {
  const o = await office(t, false);
  await until(async () => (await o.count()) === 4, 'Autopilot to start the ticket');
});
