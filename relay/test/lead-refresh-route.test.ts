// Refresh the Lead, run by the relay: POST /terminals/lead { refresh: true }. Each step is typed with the
// relay's safe typing, and only once the Lead's turn has ended, as its hooks say.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, sleep, until, sessionToken } from './helpers.ts';

const BRIEF = 'GOT[You are the Lead of this room.', NOTES = 'GOT[Your conversation is about to be cleared', CLEAR = 'GOT[/clear]', READ = 'GOT[You were just cleared';
const count = (text, what) => text.split(what).length - 1;

test('Refresh the Lead', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const hook = (event, sid) => R.hook({ hook_event_name: event, session_id: sid.slice(0, 12) });
  const lead = async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === a.id);
  const refresh = () => R.call('POST', '/terminals/lead', { refresh: true });
  let sid = a.sessionId;

  await t.test('there is nothing to refresh until a Lead runs', async () => {
    const r = await refresh();
    assert.strictEqual(r.status, 409);
    assert.match(r.body.message, /no Lead/);
  });
  await R.call('POST', '/terminals/lead', { terminal: a.id });
  await until(async () => (await R.screen(a.id)).includes(BRIEF), 'the brief');
  await hook('UserPromptSubmit', sid); await hook('Stop', sid); await sleep(200);
  await R.call('POST', '/terminals/lead', { terminal: a.id, board: true });

  await t.test('it will not start while the Lead is busy, or while the person has text in its prompt', async () => {
    await hook('UserPromptSubmit', sid); await sleep(100);
    let r = await refresh();
    assert.strictEqual(r.status, 409); assert.match(r.body.message, /busy/);
    await hook('Stop', sid); await sleep(1600);  // the screen settles
    await R.call('POST', '/terminals/' + a.id + '/input', { data: 'half a thought' });
    r = await refresh();
    assert.strictEqual(r.status, 409); assert.match(r.body.message, /typed/);
    await R.call('POST', '/terminals/' + a.id + '/input', { data: '\x15' });  // Ctrl+U takes it back
    await sleep(1600);
  });
  await t.test('notes first, and /clear only once that turn has ended', async () => {
    const r = await refresh();
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual((await refresh()).status, 409, 'one refresh at a time, whichever tab asks');
    await until(async () => (await R.screen(a.id)).includes(NOTES), 'the notes prompt');
    assert.strictEqual((await lead()).refresh, 'notes');
    await sleep(2000);
    assert.ok(!(await R.screen(a.id)).includes(CLEAR), 'not before the notes turn has even started');
    await hook('UserPromptSubmit', sid); await sleep(500);
    assert.ok(!(await R.screen(a.id)).includes(CLEAR), 'not while the notes turn runs');
    await hook('Stop', sid);
    await until(async () => (await R.screen(a.id)).includes(CLEAR), '/clear');
  });
  await t.test('after /clear, the relay briefs it, and the read prompt waits for that turn to end', async () => {
    sid = '11111111-2222-4333-8444-555555555555';
    await R.hook({ hook_event_name: 'SessionStart', source: 'clear', session_id: sid.slice(0, 12), full_session_id: sid, terminal: a.id });
    await until(async () => count(await R.screen(a.id), BRIEF) === 2, 'the brief again');
    await sleep(1000);
    assert.ok(!(await R.screen(a.id)).includes(READ), 'not before the brief\'s turn');
    await hook('UserPromptSubmit', sid); await sleep(300); await hook('Stop', sid);
    await until(async () => (await R.screen(a.id)).includes(READ), 'the read prompt');
    const l = await lead();
    assert.strictEqual(l.refresh, null);
    assert.ok(l.lead, 'still the Lead'); assert.ok(l.board, 'still allowed to move the board');
    assert.match(l.refreshNote.text, /fresh/);
  });
  await t.test('a refresh stops when the Lead goes away', async () => {
    await hook('UserPromptSubmit', sid); await hook('Stop', sid); await sleep(3200);  // the read prompt's turn, and Enter settles
    assert.strictEqual((await refresh()).status, 200);
    await R.call('POST', '/terminals/' + a.id + '/stop', { lead: true });
    await until(() => /Refresh the Lead: The Lead's session ended before the refresh finished/.test(R.output()), 'the refresh to end with the session');
    const l = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === a.id);
    assert.ok(!l || l.refresh === null);
  });
});

test('a refresh ends when another session is made the Lead, and the person can stop one', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body, b = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const hook = (event, sid) => R.hook({ hook_event_name: event, session_id: sid.slice(0, 12) });
  const term = async (id) => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === id);
  const ready = async (s) => {
    await R.call('POST', '/terminals/lead', { terminal: s.id });
    await until(async () => (await R.screen(s.id)).includes(BRIEF), 'the brief');
    await hook('UserPromptSubmit', s.sessionId); await hook('Stop', s.sessionId); await sleep(3200);  // past ENTER_SETTLES after the brief's Enter
  };
  await ready(a);

  await t.test('a new Lead takes over: the old one gets no /clear', async () => {
    assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: true })).status, 200);
    await until(async () => (await R.screen(a.id)).includes(NOTES), 'the notes prompt');
    await hook('UserPromptSubmit', a.sessionId); await sleep(200);
    await R.call('POST', '/terminals/' + a.id + '/input', { data: 'a draft' });  // /clear has to wait for this
    await hook('Stop', a.sessionId); await sleep(800);
    assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: b.id })).status, 200);
    await R.call('POST', '/terminals/' + a.id + '/input', { data: '\x15' });
    await sleep(3500);
    assert.ok(!(await R.screen(a.id)).includes(CLEAR), 'nothing more is typed into a session that is no longer the Lead');
    const A = await term(a.id);
    assert.strictEqual(A.refresh, null);
    assert.match(A.refreshNote.text, /another session/i);
  });
  await t.test('Stop the refresh ends it before /clear', async () => {
    await until(async () => (await R.screen(b.id)).includes(BRIEF), 'the brief for b');
    await hook('UserPromptSubmit', b.sessionId); await hook('Stop', b.sessionId); await sleep(3200);  // past ENTER_SETTLES after the brief's Enter
    assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: true })).status, 200);
    await until(async () => (await R.screen(b.id)).includes(NOTES), 'the notes prompt');
    const stop = await R.call('POST', '/terminals/lead', { refresh: false });
    assert.strictEqual(stop.status, 200);
    await hook('UserPromptSubmit', b.sessionId); await hook('Stop', b.sessionId); await sleep(2500);
    assert.ok(!(await R.screen(b.id)).includes(CLEAR), 'no /clear after it was stopped');
    const B = await term(b.id);
    assert.strictEqual(B.refresh, null);
    assert.match(B.refreshNote.text, /stopped/);
    assert.match(B.refreshNote.text, /before \/clear/, 'it says /clear never went in');
    assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: false })).status, 409, 'nothing to stop');
  });
  await t.test('stop and start again at once: the old run types nothing into the new one', async () => {
    await sleep(3200);  // the last turn's Enter settles
    const before = count(await R.screen(b.id), NOTES);
    assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: true })).status, 200);
    assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: false })).status, 200);
    assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: true })).status, 200);
    await until(async () => count(await R.screen(b.id), NOTES) > before, 'the notes prompt');
    await sleep(4500);  // long enough for a second copy, if one were coming
    assert.strictEqual(count(await R.screen(b.id), NOTES), before + 1, 'one notes prompt, from the new run only');
    await R.call('POST', '/terminals/lead', { refresh: false });
  });
});

test('a refresh stopped after /clear says so, and types no read prompt', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const hook = (event, sid) => R.hook({ hook_event_name: event, session_id: sid.slice(0, 12) });
  await R.call('POST', '/terminals/lead', { terminal: a.id });
  await until(async () => (await R.screen(a.id)).includes(BRIEF), 'the brief');
  await hook('UserPromptSubmit', a.sessionId); await hook('Stop', a.sessionId); await sleep(3200);  // past ENTER_SETTLES after the brief's Enter
  assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: true })).status, 200);
  await until(async () => (await R.screen(a.id)).includes(NOTES), 'the notes prompt');
  await hook('UserPromptSubmit', a.sessionId); await hook('Stop', a.sessionId);
  await until(async () => (await R.screen(a.id)).includes(CLEAR), '/clear');
  const sid = '11111111-2222-4333-8444-555555555555';
  await R.hook({ hook_event_name: 'SessionStart', source: 'clear', session_id: sid.slice(0, 12), full_session_id: sid, terminal: a.id });
  await until(async () => count(await R.screen(a.id), BRIEF) === 2, 'the brief again');
  await hook('UserPromptSubmit', sid); await sleep(200);
  await R.call('POST', '/terminals/' + a.id + '/input', { data: 'a draft' });  // the read prompt has to wait for this
  await hook('Stop', sid); await sleep(800);
  assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: false })).status, 200);
  const A = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === a.id);
  assert.match(A.refreshNote.text, /after \/clear/, 'the conversation was cleared');
  assert.doesNotMatch(A.refreshNote.text, /old conversation/);
  await R.call('POST', '/terminals/' + a.id + '/input', { data: '\x15' }); await sleep(3000);
  assert.ok(!(await R.screen(a.id)).includes(READ), 'no read prompt after the stop');
});

// RELAY_DELIVERY_EVERY_MS holds the round that types saved messages for ten minutes, so the brief goes
// in only when Refresh the Lead types it. FAKE_CLAUDE_SLOW_START keeps the prompt off the screen at first.
test('Refresh the Lead types a brief the Lead still owes, and says why when it cannot', async (t) => {
  const R = await relay({ RELAY_DELIVERY_EVERY_MS: '600000', FAKE_CLAUDE_SLOW_START: '8' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const lead = async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === a.id);
  const refresh = () => R.call('POST', '/terminals/lead', { refresh: true });
  await R.call('POST', '/terminals/lead', { terminal: a.id });
  assert.strictEqual((await lead()).owesBrief, true);

  await t.test('no prompt on its screen: it types nothing, and says so', async () => {
    let r;
    await until(async () => { r = await refresh(); return r.body.reason !== 'settling'; }, 'the start lines to settle', 60);  // the prompt comes 8 seconds in
    assert.strictEqual(r.status, 409, JSON.stringify(r.body));
    assert.strictEqual(r.body.reason, 'no_prompt');
    assert.match(r.body.message, /has not had its brief, and the relay cannot type it now: its screen shows no prompt\./);
  });
  await until(async () => (await R.screen(a.id)).includes('❯'), 'the prompt');
  await t.test('text in its prompt: it types nothing, and says so', async () => {
    await R.call('POST', '/terminals/' + a.id + '/input', { data: 'half a thought' });
    const r = await refresh();
    assert.strictEqual(r.status, 409);
    assert.match(r.body.message, /someone has text in its prompt/);
    await R.call('POST', '/terminals/' + a.id + '/input', { data: '\x15' });
    await sleep(1600);
  });
  await t.test('once it is safe, Refresh types the brief now, and stops there', async () => {
    assert.ok(!(await R.screen(a.id)).includes(BRIEF), 'the brief has not gone in by itself');
    const r = await refresh();
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.brief, true);
    assert.match(r.body.message, /typing it now/);
    await until(async () => (await R.screen(a.id)).includes(BRIEF), 'the brief');
    await until(async () => !(await lead()).owesBrief, 'the brief to count as had');
    const l = await lead();
    assert.strictEqual(l.refresh, null, 'no refresh runs');
    assert.ok(!(await R.screen(a.id)).includes(NOTES), 'no notes prompt');
    assert.strictEqual(count(await R.screen(a.id), BRIEF), 1, 'typed once');
  });
});

test('the relay refreshes an idle Lead past the setting, and never a busy one', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const hook = (event, sid) => R.hook({ hook_event_name: event, session_id: sid.slice(0, 12) });
  const lead = async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === a.id);
  await R.call('POST', '/terminals/lead', { terminal: a.id });
  await until(async () => (await R.screen(a.id)).includes(BRIEF), 'the brief');
  await hook('UserPromptSubmit', a.sessionId); await hook('Stop', a.sessionId); await sleep(3200);
  const token = await until(() => { try { return sessionToken(a.sessionId); } catch (e) { return null; } }, 'the Lead\'s token');
  const reading = (percent) => fetch(R.base + '/terminals/context', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Office-Token': token }, body: JSON.stringify({ session_id: a.sessionId, percent, size: 200000 }) });

  await t.test('below the setting, nothing happens', async () => {
    assert.strictEqual((await reading(30)).status, 200);
    await hook('Stop', a.sessionId); await sleep(500);
    assert.strictEqual((await lead()).refresh, null);
    assert.ok(!(await R.screen(a.id)).includes(NOTES));
  });
  await t.test('past the setting but in a turn, nothing happens', async () => {
    await hook('UserPromptSubmit', a.sessionId);
    assert.strictEqual((await reading(55)).status, 200);
    await sleep(500);
    assert.strictEqual((await lead()).refresh, null);
    assert.ok(!(await R.screen(a.id)).includes(NOTES));
  });
  await t.test('when the turn ends, the idle Lead is refreshed: its notes first', async () => {
    await sleep(1600);
    await hook('Stop', a.sessionId);
    await until(async () => (await R.screen(a.id)).includes(NOTES), 'the notes prompt');
    assert.strictEqual((await lead()).refresh, 'notes');
    await until(() => /Refresh the Lead: it is idle with 55% of its context used, past 40%/.test(R.output()), 'the relay to say why');
  });
});

test('the relay refreshes an idle PM: notes, /clear, then the standing brief again, and the refresh ends with that turn', async (t) => {
  const R = await relay({ RELAY_PM_SEAT: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const CHANNEL = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'office', 'world.json'), 'utf8')).channel;
  const room = 'http://127.0.0.1:' + R.port + '/channels/' + CHANNEL;
  const KEY = { Authorization: 'Bearer test-key-for-the-relay-tests', 'Content-Type': 'application/json' };
  const post = (p, body, headers?) => fetch(room + p, { method: 'POST', headers: headers || KEY, body: JSON.stringify(body || {}) });
  const PM_BRIEF = 'GOT[You are the product manager for this repo, and the room keeps you at your desk', PM_NOTES = 'GOT[Your conversation is about to be cleared to keep it small. First rewrite your PM notes';
  const list = async () => (await (await fetch(room + '/terminals', { headers: KEY })).json()).terminals.filter((x) => x.running && x.role === 'pm' && x.standing);
  const pm = await until(async () => (await list())[0], 'the PM');
  const me = async () => (await list())[0];
  const screen = async () => {
    const r = await fetch(room + '/terminals/' + pm.id + '/stream', { headers: KEY, signal: AbortSignal.timeout(300) });
    let text = '';
    const reader = r.body.getReader(), dec = new TextDecoder();
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch (e) { /* cut off on purpose */ }
    return [...text.matchAll(/event: out\ndata: "([^"]+)"/g)].map((m) => Buffer.from(m[1], 'base64').toString()).join('');
  };
  let sid = pm.sessionId;
  const hook = (event, s, more?) => post('/commands', { action: 'hook', wait: false, event: { hook_event_name: event, session_id: s.slice(0, 12), ...more } });
  await until(async () => (await screen()).includes(PM_BRIEF), 'the PM brief');
  await hook('UserPromptSubmit', sid); await hook('Stop', sid); await sleep(3200);
  const token = await until(() => { try { return sessionToken(pm.sessionId); } catch (e) { return null; } }, 'the PM token');
  const reading = (percent) => post('/terminals/context', { session_id: sid, percent, size: 200000 }, { 'X-Office-Token': token, 'Content-Type': 'application/json' });

  await t.test('in a turn, nothing happens; when it ends, the PM is asked for its notes', async () => {
    await hook('UserPromptSubmit', sid);
    assert.strictEqual((await reading(55)).status, 200);
    await sleep(500);
    assert.strictEqual((await me()).refresh, null);
    assert.ok(!(await screen()).includes(PM_NOTES));
    await sleep(1600);
    await hook('Stop', sid);
    await until(async () => (await screen()).includes(PM_NOTES), 'the PM notes prompt');
    assert.strictEqual((await me()).refresh, 'notes');
  });
  await t.test('after the notes turn, /clear; after /clear, the brief is owed at once and typed again', async () => {
    await hook('UserPromptSubmit', sid); await sleep(300); await hook('Stop', sid);
    await until(async () => (await screen()).includes('GOT[/clear]'), '/clear');
    sid = '11111111-2222-4333-8444-555555555555';
    await hook('SessionStart', sid, { source: 'clear', full_session_id: sid, terminal: pm.id });
    await until(async () => ((await screen()).split(PM_BRIEF).length - 1) === 2, 'the brief again');
    assert.strictEqual((await me()).refresh, 'clear', 'the refresh runs on until the brief\'s turn ends');
  });
  await t.test('the refresh ends when the brief\'s turn does, and the PM stays the PM', async () => {
    await sleep(3200);
    await hook('UserPromptSubmit', sid); await sleep(300); await hook('Stop', sid);
    await until(async () => { const x = await me(); return x.refresh === null && x.refreshNote; }, 'the refresh to end');
    const x = await me();
    assert.match(x.refreshNote.text, /The PM is fresh/); assert.ok(x.refreshNote.ok);
    assert.ok(x.standing);
  });
});
