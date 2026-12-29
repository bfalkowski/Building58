// Autopilot turns itself on again when the cause of its own shut-off is gone (relay/autopilot.ts reviveOff, relay/autopilot-plan.ts offItem). The shut-off for a start the start check refused (start_check)
// is a cause the relay can check: each look it asks the start check again, and once the check passes Autopilot is on, the autopilot-off Needs you item is gone and the room chat says so.
// While the check still fails it stays off and the item stays. A shut-off for a cause the relay cannot check (a git fault) has no cause record and stays off for the person.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import { relay, makeRepo, until } from './helpers.ts';
import { offItem } from '../autopilot-plan.ts';

async function seeded(t, error) {
  const first = await relay({ RELAY_AUTOPILOT_TICK_MS: '200', RELAY_START_CHECK_REMOTE: '1' });
  let R = first;
  t.after(async () => { await R.stop(); await first.stop(); });
  const repo = makeRepo(R.home);
  execFileSync('git', ['remote', 'add', 'origin', path.join(R.home, 'no-such-remote')], { cwd: repo });
  await R.kill();
  const off = offItem('2338', { error, message: 'The start check failed.' }, 1, repo);
  const file = path.join(R.home, '.office-world', 'autopilot.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ t: { on: false, only: null, day: null, merged: 0, prs: {}, notes: [], off } }));
  R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200', RELAY_START_CHECK_REMOTE: '1' }, first.home);
  const items = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'autopilot-off');
  const clear = () => execFileSync('git', ['remote', 'set-url', 'origin', repo], { cwd: repo });
  return { R: () => R, items, clear };
}

test('the start check passes again: Autopilot turns on by itself, the Needs you item goes and the chat says so; while it still fails, it stays off', async (t) => {
  const o = await seeded(t, 'start_check');
  assert.strictEqual((await o.items()).length, 1);
  await o.R().settled('tick:autopilot', { fresh: true });
  await o.R().settled('tick:autopilot', { fresh: true });
  const still = (await o.R().call('GET', '/autopilot')).body;
  assert.strictEqual(still.on, false, 'the remote is still down');
  assert.strictEqual((await o.items()).length, 1, 'the item stays');
  o.clear();
  const on = await until(async () => { const a = (await o.R().call('GET', '/autopilot')).body; return a.on ? a : null; }, 'Autopilot to turn itself on');
  assert.deepStrictEqual(await o.items(), []);
  assert.strictEqual(on.notes.filter((n) => /turned on again/i.test(n.text || n)).length, 1);
});

test('a shut-off the relay cannot check stays off for the person', async (t) => {
  const o = await seeded(t, 'git');
  o.clear();
  await o.R().settled('tick:autopilot', { fresh: true });
  await o.R().settled('tick:autopilot', { fresh: true });
  assert.strictEqual((await o.R().call('GET', '/autopilot')).body.on, false);
  assert.strictEqual((await o.items()).length, 1);
});
