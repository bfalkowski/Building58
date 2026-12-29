// The usage hold through a real relay: with Hold new starts above a usage level on and the 5-hour usage reported above the level, Autopilot
// starts nothing and its idle line says so; with the switch off the same ticket starts.
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import path from 'path';
import { relay, makeRepo, until, sessionToken, ROOT } from './helpers.ts';

const STATUS_LINE = path.join(ROOT, 'relay', 'status-line.ts');

test('a known usage above the level holds Autopilot, and the switch off lets the ticket start', async (t) => {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await until(() => { try { return sessionToken(a.sessionId); } catch (e) { return null; } }, 'the session\'s token');
  const resets = Date.parse('2100-01-01T05:00:00Z') / 1000;
  spawnSync(process.execPath, [STATUS_LINE], { input: JSON.stringify({ session_id: a.sessionId, context_window: { used_percentage: null }, rate_limits: { five_hour: { used_percentage: 85, resets_at: resets } } }), encoding: 'utf8', timeout: 5000, env: { ...process.env, OFFICE_HOOK_URL: R.base + '/commands', OFFICE_TICKET_TOKEN: token } });
  await until(async () => (await R.call('GET', '/terminals/usage')).body.fiveHour.known, 'the reading');
  assert.strictEqual((await R.call('POST', '/settings', { values: { usageHold: true, usageHoldPercent: 80 } })).status, 200);
  const made = await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const count = async () => (await R.call('GET', '/tasks')).body.tasks.length;

  await R.call('POST', '/autopilot', { on: true });
  const idle = await until(async () => { const i = (await R.call('GET', '/autopilot')).body.idle || ''; return /Not starting: .*5-hour usage limit is 85% used/.test(i) && i; }, 'the idle line');
  assert.match(idle, /above the 80%/);
  assert.strictEqual(await count(), 0, 'nothing started');

  assert.strictEqual((await R.call('POST', '/settings', { values: { usageHold: false } })).status, 200);
  await until(async () => (await count()) === 1, 'Autopilot to start the ticket');
});
