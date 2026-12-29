// When open tasks reach Tickets at once, Autopilot starts nothing and says why: one idle line that names the
// setting and the tickets that hold the slots, and one note. With one fewer open task the line is gone and it
// starts the next ticket. Through a real relay, with the tasks written to its state file before it starts.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const seeded = (n) => ({ id: 'a0000' + n, ticket: 'S-' + n, title: 'Seed ' + n, state: 'working', by: 'Autopilot', repo: '/nowhere', worktree: '/nowhere', base: 'main', owner: { terminal: 'gone-' + n }, history: [] });

async function office(t, seeds) {
  const env = { RELAY_AUTOPILOT_TICK_MS: '200', RELAY_WIP_LIMIT: '8' };
  const first = await relay(env);
  let R = first;
  t.after(async () => { await R.stop(); await first.stop(); });
  const repo = makeRepo(R.home);
  await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo });
  await R.kill();
  const file = path.join(R.home, '.office-world', 'tasks.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ t: Array.from({ length: seeds }, (_, i) => seeded(i + 1)) }));
  R = await relay(env, first.home);
  assert.strictEqual((await R.call('POST', '/settings', { values: { autopilotAtOnce: 4 } })).status, 200);
  await R.call('POST', '/autopilot', { on: true });
  return { R, ap: async () => (await R.call('GET', '/autopilot')).body, count: async () => (await R.call('GET', '/tasks')).body.tasks.length };
}

test('four open tasks fill Tickets at once: the idle line names the setting and the tickets, once', async (t) => {
  const o = await office(t, 4);
  const line = await until(async () => /^Tickets at once is full/.test((await o.ap()).idle || '') && (await o.ap()).idle, 'the idle line');
  assert.match(line, /S-1, S-2, S-3, S-4/);
  assert.match(line, /waits for the person or is done frees one/);
  assert.strictEqual((await o.ap()).notes.filter((n) => n.text === line).length, 1);
  assert.strictEqual(await o.count(), 4, 'no ticket started');
});

test('two open tasks leave slots: no such line, and the next ticket starts', async (t) => {
  const o = await office(t, 2);
  await until(async () => (await o.count()) === 3, 'Autopilot to start the ticket');
  await until(async () => !/Tickets at once is full/.test((await o.ap()).idle || ''), 'the idle line to be clear');
  assert.strictEqual(await o.count(), 3);
});

test('the line follows the open tasks when one of the four is done, and the next ticket starts', async (t) => {
  const o = await office(t, 4);
  const before = await until(async () => /^Tickets at once is full/.test((await o.ap()).idle || '') && (await o.ap()).idle, 'the idle line');
  assert.match(before, /S-1, S-2, S-3, S-4/);
  const first = (await o.R.call('GET', '/tasks')).body.tasks[0];
  const moved = await o.R.call('POST', '/tasks/' + first.id + '/move', { to: 'done' });
  assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
  await until(async () => (await o.count()) === 5, 'Autopilot to start the ticket');
  await until(async () => { const idle = (await o.ap()).idle || ''; return !idle.includes('S-1') && (!idle || /^Tickets at once is full: 4 open tasks hold the 4 slots/.test(idle)); }, 'the line to drop the done task');
});
