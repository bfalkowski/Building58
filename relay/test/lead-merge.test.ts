// The person's switch for the merge rung (T-50), through a real relay with a fake `claude`. The relay
// checks nothing before a merge, so the switch is what the Lead's brief says.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, sessionToken } = require('./helpers.ts');

const NEVER = 'Never merge a pull request: merging stays with the person.';
// The second condition asks for no merge hold on the floor too (relay/merge-hold.ts, T-203).
const RUNG = 'Read the merge rung in docs/constitution.md, in the folder above ticket.ts\'s folder; merge only if: ' +
  'the head has a posted review, blocking findings are fixed and checked in code with no floor merge hold, its pipeline is green, ' +
  'base main merges cleanly, no decision is left to the person.';
// Each brief the fake echoed, in order, from the screen.
const briefs = (screen) => screen.split('GOT[You are the Lead of this room.').slice(1).map((x) => x.split(']')[0]);
const merging = (brief) => (brief.includes(RUNG) ? 'on' : brief.includes(NEVER) ? 'off' : 'neither');

test('the brief says never merge unless the switch is on, and names the five conditions when it is', () => {
  const { leadBrief } = require('../lead-brief.ts');
  const relayDir = path.join('/', 'r'.repeat(119), 'relay');
  const off = leadBrief(relayDir), on = leadBrief(relayDir, { merge: true });
  assert.strictEqual(merging(off), 'off');
  assert.ok(!/merge rung|Merge only/.test(off), 'off, it does not point to the rung at all');
  assert.strictEqual(merging(on), 'on');
  assert.ok(!on.includes(NEVER));
  assert.ok(on.includes('ticket.ts fix'), 'on, it names ticket.ts fix for a hold the Lead agrees with');
  assert.ok(!off.includes('ticket.ts fix'), 'off, it does not name ticket.ts fix');
  for (const b of [off, on]) assert.ok(Buffer.byteLength(b) < 1570, Buffer.byteLength(b) + ' bytes, from a checkout root of 120 characters');
});

test('Let the Lead merge', async (t) => {
  // The relay presses Enter RELAY_TYPE_SETTLE_MS after it types a brief. 1500 ms (T-183) gives the second
  // press below room to land before Enter, so the half-typed brief is taken out most runs.
  let R = await relay({ RELAY_WIP_LIMIT: '5', RELAY_TYPE_SETTLE_MS: '1500' });
  const home = R.home, repo = makeRepo(home), file = path.join(home, '.office-world', 'lead.json');
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).t;
  const start = (extra?) => R.start({ cwd: repo, ...extra });
  const STATE = { UserPromptSubmit: 'working', Stop: 'idle' };
  const hook = async (s, event) => {
    await R.hook({ session_id: s.slice(0, 12), ...event });
    const want = STATE[event.hook_event_name];
    if (want) await until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.sessionId && x.sessionId.startsWith(s.slice(0, 12))).state === want, 'the session to be ' + want);
  };
  const deliveries = () => { try { return Object.values<any>(JSON.parse(fs.readFileSync(path.join(home, '.office-world', 'deliveries.json'), 'utf8'))).flat(); } catch (e) { return []; } };
  const briefsWaiting = () => deliveries().filter((d) => d.key === 'lead-brief');
  const settled = () => until(() => briefsWaiting().length === 0, 'the relay to have no brief left to type');
  const talk = async (s) => { await hook(s, { hook_event_name: 'UserPromptSubmit', title: '' }); await hook(s, { hook_event_name: 'Stop' }); };
  const terminal = async (id) => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === id);
  const told = async (id, list) => {
    let seen = [], read = false;
    try {
      await until(async () => { seen = briefs(await R.screen(id)).map(merging); read = true; return JSON.stringify(seen) === JSON.stringify(list); }, 'briefs ' + list.join(', '));
    } catch (e) { if (read && e.message.startsWith('Timed out')) e.message += '; the screen showed ' + (seen.join(', ') || 'none'); throw e; }
  };
  const lead = (id, body?) => R.call('POST', '/terminals/lead', { terminal: id, ...body });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });

  const a = await start(), b = await start();
  await talk(a.sessionId); await talk(b.sessionId);
  await t.test('it is off by default: a new Lead is told never to merge', async () => {
    const r = await lead(a.id);
    assert.strictEqual(r.body.merge, false);
    await told(a.id, ['off']);
    assert.strictEqual(saved().merge, false);
    assert.strictEqual((await terminal(a.id)).merge, false);
  });
  await t.test('a session cannot turn it on for itself', async () => {
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(a.sessionId); } catch (e) { return null; } }, 'the token') };
    const r = await R.call('POST', '/terminals/lead', { terminal: a.id, merge: true }, token);
    assert.strictEqual(r.status, 401);
    assert.strictEqual((await terminal(a.id)).merge, false);
  });
  await t.test('only the Lead can have it', async () => {
    assert.strictEqual((await terminal(b.id)).merge, false);
    const reviewer = await start({ role: 'reviewer' });
    assert.strictEqual((await lead(reviewer.id, { merge: true })).body.error, 'task');
    await R.call('POST', '/terminals/' + reviewer.id + '/stop', {});
  });
  await t.test('turning it on types the brief again, with the five conditions, and saves it', async () => {
    const r = await lead(a.id, { merge: true });
    assert.strictEqual(r.body.merge, true);
    assert.strictEqual(r.body.board, false, 'it is separate from moving the board');
    await told(a.id, ['off', 'on']);
    assert.strictEqual(saved().merge, true);
    assert.strictEqual((await terminal(a.id)).merge, true);
    await lead(a.id, { merge: true });
    await settled();
    assert.strictEqual(briefs(await R.screen(a.id)).length, 2, 'turning it on again tells it nothing new');
  });
  await t.test('moving the board leaves it on', async () => {
    await lead(a.id, { board: true });
    await lead(a.id, { board: false });
    assert.strictEqual((await terminal(a.id)).merge, true);
    assert.strictEqual(saved().merge, true);
  });
  await t.test('turning it off, whichever session is named, types the brief again with never merge', async () => {
    const r = await lead(b.id, { merge: false });
    assert.strictEqual(r.body.merge, false);
    await told(a.id, ['off', 'on', 'off']);
    assert.strictEqual(saved().merge, false);
    assert.strictEqual((await terminal(a.id)).merge, false);
  });
  await t.test('a brief waiting on a busy Lead says what the switch says when it goes in', async () => {
    await hook(a.sessionId, { hook_event_name: 'UserPromptSubmit', title: '' });
    await lead(a.id, { merge: true });
    await lead(a.id, { merge: false });
    await lead(a.id, { merge: true });
    assert.deepStrictEqual(briefsWaiting().map((d) => merging(d.text)), ['on'], 'one brief waits, and it says what the switch says');
    assert.strictEqual(briefs(await R.screen(a.id)).length, 3, 'nothing typed during a turn');
    await hook(a.sessionId, { hook_event_name: 'Stop' });
    await told(a.id, ['off', 'on', 'off', 'on']);
  });
  // The brief is a saved delivery (relay/delivery.ts): a press while it is being typed saves the new
  // words in its place, so the half-typed one is taken back out and only the new one goes in. Whether the
  // second press lands before the relay presses Enter is a race here, so this step holds for either
  // order, and relay/test/lead-brief-typing.test.ts holds the typing to test the press before Enter (T-233).
  let sofar = ['off', 'on', 'off', 'on'];
  await t.test('a press while the brief is being typed: the last one goes in, and each brief whole and once', async (step) => {
    const shown = (sc) => sc.split('You are the Lead of this room.').length - 1;
    const before = shown(await R.screen(a.id));
    await lead(a.id, { merge: false });
    await until(async () => shown(await R.screen(a.id)) > before, 'the brief to be typed');
    await lead(a.id, { merge: true });
    const after = (sc) => briefs(sc).map(merging).slice(sofar.length);
    await until(async () => after(await R.screen(a.id)).slice(-1)[0] === 'on', 'the last brief to say on');
    await settled();
    const sc = await R.screen(a.id);
    const now = after(sc);
    assert.ok(['on', 'off,on'].includes(now.join()), 'the new briefs are ' + now.join());
    const lines = [...sc.matchAll(/GOT\[([^\]]*)\]/g)].map((m) => m[1]).filter((x) => x.includes('Lead of this room.'));
    for (const line of lines) assert.strictEqual(line.split('You are the Lead of this room.').length, 2, 'a brief went in whole, with no half-typed one before it: ' + line.slice(0, 80));
    step.diagnostic(now.join() === 'on' ? 'the press landed before Enter' : 'the press landed after Enter');
    sofar = sofar.concat(now);
  });
  const fresh = crypto.randomUUID();
  await t.test('/clear keeps it, and the brief after it still has the conditions', async () => {
    await R.hook({ hook_event_name: 'SessionStart', source: 'clear', session_id: fresh.slice(0, 12), full_session_id: fresh, terminal: a.id });
    await told(a.id, sofar.concat(['on']));
    assert.strictEqual((await terminal(a.id)).merge, true);
    await until(() => saved().sessionId === fresh && saved().merge === true, 'it to be saved under the new id');
    await talk(fresh);
  });

  await R.kill();
  R = await relay({ RELAY_WIP_LIMIT: '5' }, home);
  let back;
  await t.test('Bring back keeps it, like moving the board', async () => {
    const offered = (await R.call('GET', '/terminals')).body.restore;
    assert.strictEqual(offered.sessionId, fresh);
    back = await start({ resume: fresh, lead: true });
    assert.strictEqual((await terminal(back.id)).merge, true);
    await hook(fresh, { hook_event_name: 'SessionStart', source: 'resume', full_session_id: fresh, terminal: back.id });
    await told(back.id, ['on']);
  });
  await t.test('a new Lead does not get it, and the old one loses it', async () => {
    const c = await start();
    await talk(c.sessionId);
    const r = await lead(c.id);
    assert.strictEqual(r.body.merge, false);
    await told(c.id, ['off']);
    await until(async () => (await R.screen(back.id)).includes('GOT[You are no longer the Lead of this room. Never merge a pull request: merging stays with the person.]'), 'the old Lead to be told it may not merge');
    const terms = (await R.call('GET', '/terminals')).body.terminals;
    assert.deepStrictEqual(terms.filter((x) => x.merge), []);
    assert.strictEqual(saved().merge, false);
  });

  await R.kill();
  const old = crypto.randomUUID();
  fs.writeFileSync(file, JSON.stringify({ t: { sessionId: old, cwd: repo, title: null, board: true, savedAt: '2026-11-03T00:00:00.000Z' } }));
  R = await relay({ RELAY_WIP_LIMIT: '5' }, home);
  await t.test('a Lead saved before the switch existed comes back with it off', async () => {
    const back = await start({ resume: old, lead: true });
    const now = await terminal(back.id);
    assert.strictEqual(now.lead, true);
    assert.strictEqual(now.board, true);
    assert.strictEqual(now.merge, false);
    await hook(old, { hook_event_name: 'SessionStart', source: 'resume', full_session_id: old, terminal: back.id });
    await told(back.id, ['off']);
  });
});

test('the relay restarting brings the Lead back with the switch as it was', async (t) => {
  let R = await relay({ RELAY_RESUME: '1', RELAY_WIP_LIMIT: '5' });
  const home = R.home, repo = makeRepo(home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const state = (want) => until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === s.id).state === want, 'the session to be ' + want);
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: s.sessionId.slice(0, 12), title: '' }); await state('working');
  await R.hook({ hook_event_name: 'Stop', session_id: s.sessionId.slice(0, 12) }); await state('idle');
  await R.call('POST', '/terminals/lead', { terminal: s.id, merge: true });
  await until(async () => briefs(await R.screen(s.id)).map(merging).join() === 'on', 'the brief');
  await R.kill();
  R = await relay({ RELAY_RESUME: '1', RELAY_WIP_LIMIT: '5' }, home);
  const back = await until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.sessionId === s.sessionId), 'it to come back');
  assert.strictEqual(back.lead, true);
  assert.strictEqual(back.merge, true);
});
