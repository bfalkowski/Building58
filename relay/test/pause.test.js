// The room's Pause through a real relay (relay/pause.js): the routes are the person's only, the state
// survives a restart, Autopilot says so, and Pause now sends Esc to a session in a turn.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { relay, makeRepo, sessionToken, until, sleep } = require('./helpers.js');

test('pause and resume: the person only, kept in the state folder, shown in GET /autopilot, and a restart keeps it', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-pause-')));
  let R = await relay({}, home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(home);

  assert.deepStrictEqual((await R.call('GET', '/pause')).body.paused, false);
  assert.strictEqual((await R.call('POST', '/resume')).status, 409);
  assert.strictEqual((await R.call('POST', '/pause', { until: 'soon' })).status, 400);
  assert.strictEqual((await R.call('POST', '/pause', { now: 'yes' })).status, 400);

  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  const agent = { 'X-Office-Token': token };
  for (const [method, p] of [['POST', '/pause'], ['POST', '/resume'], ['GET', '/pause']]) assert.strictEqual((await R.call(method, p, null, agent)).status, 401, method + ' ' + p + ' with a session token');
  const other = await fetch(R.base + '/pause', { method: 'POST', headers: { Authorization: 'Bearer test-key', Host: 'example.com', Origin: 'https://evil.example' } });
  assert.strictEqual(other.status, 403, 'a page from another site cannot pause the room');

  const until18 = new Date(Date.now() + 3 * 3600000);
  const day = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const onDay = day(until18) === day(new Date()) ? '' : day(until18) + ' ';
  const r = await R.call('POST', '/pause', { until: until18.toISOString() });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([r.body.paused, r.body.why, r.body.now, r.body.until], [true, 'person', false, until18.toISOString()]);
  assert.match(r.body.reason, new RegExp('^Paused by the person at \\d\\d:\\d\\d, until ' + onDay + '\\d\\d:\\d\\d\\.$'));

  const ap = (await R.call('GET', '/autopilot')).body;
  assert.match(ap.idle, new RegExp('^Paused by the person at \\d\\d:\\d\\d, until ' + onDay + '\\d\\d:\\d\\d$'));
  assert.strictEqual(ap.pause.paused, true);
  assert.strictEqual(ap.on, false, 'Autopilot keeps its own on or off');

  const again = await R.call('POST', '/pause', { now: true });
  assert.deepStrictEqual([again.body.until, again.body.why], [until18.toISOString(), 'person'], 'Pause now on a timed pause keeps its time');

  const task = await R.call('POST', '/tasks', { title: 'Work', repo });
  assert.strictEqual(task.status, 409, 'a person cannot start a task either');
  assert.strictEqual(task.body.error, 'paused');
  assert.strictEqual((await R.call('POST', '/terminals', { cwd: repo })).status, 201, 'a plain session the person opens is theirs to start');

  await R.kill();
  R = await relay({}, home);
  const back = (await R.call('GET', '/pause')).body;
  assert.deepStrictEqual([back.paused, back.until], [true, until18.toISOString()], 'a restart keeps the room paused');
  assert.strictEqual((await R.call('GET', '/autopilot')).body.pause.paused, true);

  const done = await R.call('POST', '/resume');
  assert.deepStrictEqual([done.status, done.body.paused], [200, false]);
  assert.strictEqual((await R.call('GET', '/autopilot')).body.idle, null);
  assert.strictEqual((await R.call('POST', '/tasks', { title: 'Work', repo })).status, 201, 'after Resume a task starts');
  const state = JSON.parse(fs.readFileSync(path.join(home, '.office-world', 'pause.json'), 'utf8'));
  assert.strictEqual(state.on, null, 'kept in pause.json in the state folder');

  const jams = (await R.call('GET', '/jams?range=1d')).body.jams.filter((j) => /^pause:/.test(j.fix));
  assert.deepStrictEqual(jams.map((j) => j.kind), ['other', 'other', 'other']);
  assert.match(jams[0].fix, /^pause: paused by the person until/);
  assert.match(jams[1].fix, /^pause: stopped the working sessions at once/);
  assert.match(jams[2].fix, /^pause: resumed by the person after/);
});

test('Pause now sends Esc to a session in a turn, and a plain Pause does not', async (t) => {
  const R = await relay();
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await until(async () => (await R.screen(s.id)).includes('fake claude'), 'the session');
  await R.hook({ session_id: s.sessionId.slice(0, 12), hook_event_name: 'UserPromptSubmit', title: '' });
  await until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === s.id).state === 'working', 'a turn');
  await R.call('POST', '/pause', {});
  await sleep(600);
  assert.ok(!(await R.screen(s.id, 600)).includes('^['), 'a plain Pause lets the turn end');
  await R.call('POST', '/pause', { now: true });
  await until(async () => (await R.screen(s.id, 300)).includes('^['), 'Esc to reach the session');
  assert.ok((await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === s.id), 'no session is killed');
});

test('a relay that restarts while paused still brings every session back, a PM and a task Dev included', async (t) => {
  let R = await relay({ RELAY_RESUME: '1' });
  const home = R.home, repo = makeRepo(home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  await R.call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM' });
  const task = (await R.call('POST', '/tasks', { title: 'Add a radio', brief: 'Keep it small.', repo })).body.task;
  const sessions = async () => (await R.call('GET', '/terminals')).body.terminals;
  await until(async () => (await sessions()).length === 2, 'two sessions');
  await R.call('POST', '/pause', {});
  await R.kill();
  R = await relay({ RELAY_RESUME: '1' }, home);
  assert.strictEqual((await R.call('GET', '/pause')).body.paused, true);
  const back = await until(async () => { const l = await sessions(); return l.length === 2 && l; }, 'both sessions back while paused');
  assert.ok(back.some((x) => x.role === 'pm') && back.some((x) => x.task === task.id), 'a session nobody spoke to comes back as a new session of the same role and task');
});
