// Jam: after a relay restart a resumed PM was counted as "spoken to with no hook heard", so every saved
// delivery to it (the PM check) waited for a hook that an idle resumed session never sends.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until } = require('./helpers.ts');

const talk = (R, sid) => R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sid.slice(0, 12) });
const idle = (R, sid) => R.hook({ hook_event_name: 'Stop', session_id: sid.slice(0, 12) });
const terminals = async (R) => (await R.call('GET', '/terminals')).body.terminals;

test('after a restart the PM takes a saved check, and a session typed to with no hook still does not', async (t) => {
  let R = await relay({ RELAY_RESUME: '1', RELAY_WIP_LIMIT: '5' });
  const home = R.home, repo = makeRepo(home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM: a radio' })).body;
  await talk(R, pm.sessionId); await idle(R, pm.sessionId);
  const quiet = (await R.call('POST', '/terminals', { cwd: home })).body;
  await R.call('POST', '/terminals/' + quiet.id + '/input', { data: 'hello\r' });
  await until(async () => (await terminals(R)).find((x) => x.id === quiet.id).hooksSilent, 'control: typed to in this run with no hook, it is silent');
  assert.strictEqual((await terminals(R)).find((x) => x.id === pm.id).hooksSilent, false, 'and the PM, which hooks reached, is not');
  await R.kill();
  R = await relay({ RELAY_RESUME: '1', RELAY_WIP_LIMIT: '5' }, home);
  const after = await until(async () => { const l = await terminals(R); return l.find((x) => x.sessionId === pm.sessionId) && l; }, 'the PM back');
  const back = after.find((x) => x.sessionId === pm.sessionId);
  assert.strictEqual(back.hooksSilent, false, 'a resumed PM nobody has typed to since the restart is not silent');
});
