// Ticket 1260 gave a Dev and a reviewer their own gh folder (relay/gh-roles.ts). This starts real sessions in a room that is a
// GitHub App and reads GH_CONFIG_DIR off what terminal.start gave each one: the fake claude (relay/test/fake-claude.sh) writes it
// to a file in the relay's home. A Dev and a reviewer get their role's folder, and a Lead, a PM and a plain session get none, so
// theirs is the relay's own gh login only if the person set GH_CONFIG_DIR for the room.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';
import { dirOf } from '../gh-roles.ts';

test('terminal.start gives a Dev and a reviewer their role\'s GH_CONFIG_DIR, and a Lead, a PM and a plain session none', async (t) => {
  const own = '/room-test/config/gh';
  const env = { GITHUB_APP_ID: '1', GH_CONFIG_DIR: own, ROOM_REPOS: 'acme/widgets', RELAY_RESUME: '1', RELAY_LEAD: '1', RELAY_WIP_LIMIT: '5' };
  for (const name of Object.keys(process.env)) if (name.startsWith('ROOM_SESSION_')) env[name] = '';
  const R = await relay(env);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home), file = path.join(R.home, '.fake-claude-gh');
  const given = () => { try { return Object.fromEntries(fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => l.split(' '))); } catch (e) { return {}; } };
  const started = async (s) => until(() => given()[s.sessionId], 'the GH_CONFIG_DIR of ' + s.sessionId);
  const dev = (await R.call('POST', '/tasks', { title: 'Build it', repo })).body.task.owner;
  const reviewer = (await R.call('POST', '/terminals', { cwd: repo, role: 'reviewer' })).body;
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm' })).body;
  const plain = (await R.call('POST', '/terminals', { cwd: repo })).body;
  assert.strictEqual(await started(dev), dirOf('dev', env));
  assert.strictEqual(await started(reviewer), dirOf('reviewer', env));
  assert.strictEqual(dirOf('dev', env), '/room-test/config/gh-dev');
  for (const s of [pm, plain]) assert.strictEqual(await started(s), own, 'a session with no gh role keeps the room\'s own GH_CONFIG_DIR');
  const lead = await until(async () => { const all = Object.keys(given()); return all.find((id) => ![dev, reviewer, pm, plain].some((s) => s.sessionId === id)); }, 'the Lead\'s session');
  assert.strictEqual(given()[lead], own, 'the Lead keeps the room\'s own GH_CONFIG_DIR');
});
