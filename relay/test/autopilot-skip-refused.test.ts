// The start loop through a real relay (relay/autopilot.ts maybeStart): the first ticket in the order is refused by the room for its own reason (its base branch is gone, no_base), Autopilot stays on,
// says so once, and starts the next ticket in the same pass. With no other ticket it stays on and starts nothing.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import { relay, makeRepo, until } from './helpers.ts';

async function office(t) {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const make = async (title, extra?) => (await R.call('POST', '/tickets', Object.assign({ title, body: 'Do it.', repo }, extra))).body.ticket;
  return { R, make, repo };
}

test('a start refused for the ticket\'s own reason is skipped: Autopilot stays on and starts the next ticket', async (t) => {
  const { R, make, repo } = await office(t);
  const bad = await make('Gone base', { priority: 'high' });
  execFileSync('git', ['branch', 'soon-gone'], { cwd: repo });
  const edit = await R.call('POST', '/tickets/' + bad.id + '/edit', { base: 'soon-gone' });
  assert.strictEqual(edit.status, 200, JSON.stringify(edit.body));
  execFileSync('git', ['branch', '-D', 'soon-gone'], { cwd: repo });
  const next = await make('Next work');
  await R.call('POST', '/autopilot', { on: true });
  const tasks = await until(async () => { const l = (await R.call('GET', '/tasks')).body.tasks; return l.length ? l : null; }, 'the next ticket to start');
  assert.strictEqual(tasks[0].ticket, next.id);
  const ap = (await R.call('GET', '/autopilot')).body;
  assert.strictEqual(ap.on, true, 'still on');
  const items = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'autopilot-off');
  assert.deepStrictEqual(items, []);
  assert.strictEqual(ap.notes.filter((n) => /Did not start /.test(n.text || n)).length, 1, 'said once');
});
