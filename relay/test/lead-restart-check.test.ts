// Jam: after a relay restart a resumed Lead or manager was counted as "spoken to with no hook heard", so every saved
// delivery to it (a gated finding) waited for a hook that an idle resumed session never sends. Same as the PM (2369).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until } = require('./helpers.ts');

const talk = (R, sid) => R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sid.slice(0, 12) });
const idle = (R, sid) => R.hook({ hook_event_name: 'Stop', session_id: sid.slice(0, 12) });
const terminals = async (R) => (await R.call('GET', '/terminals')).body.terminals;

for (const seat of ['lead', 'manager']) {
  test('after a restart a resumed ' + seat + ' takes a saved message, and a session typed to with no hook still does not', async (t) => {
    let R = await relay({ RELAY_RESUME: '1', RELAY_WIP_LIMIT: '5' });
    const home = R.home, repo = makeRepo(home);
    t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
    const made = seat === 'lead' ? await R.call('POST', '/terminals', { cwd: repo }) : await R.call('POST', '/terminals', { cwd: repo, role: 'manager', title: 'Manager' });
    const s = made.body;
    if (seat === 'lead') assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: s.id })).body.lead, true);
    await talk(R, s.sessionId); await idle(R, s.sessionId);
    const quiet = (await R.call('POST', '/terminals', { cwd: home })).body;
    await R.call('POST', '/terminals/' + quiet.id + '/input', { data: 'hello\r' });
    await until(async () => (await terminals(R)).find((x) => x.id === quiet.id).hooksSilent, 'control: typed to in this run with no hook, it is silent');
    assert.strictEqual((await terminals(R)).find((x) => x.id === s.id).hooksSilent, false, 'and the ' + seat + ', which hooks reached, is not');
    await R.kill();
    R = await relay({ RELAY_RESUME: '1', RELAY_WIP_LIMIT: '5' }, home);
    const after = await until(async () => { const l = await terminals(R); return l.find((x) => x.sessionId === s.sessionId) && l; }, 'the ' + seat + ' back');
    const back = after.find((x) => x.sessionId === s.sessionId);
    if (seat === 'lead') assert.strictEqual(back.lead, true, 'it is still the Lead');
    assert.strictEqual(back.hooksSilent, false, 'a resumed ' + seat + ' nobody has typed to since the restart is not silent');
  });
}
