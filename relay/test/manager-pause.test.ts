// The manager's big red button, part 1 (relay/pause.ts, relay/manager-brief.ts): the manager's token pauses the room while
// Let the manager pause the room is on, never resumes, never uses Pause now, pauses at most 3 times in 24 hours, and each
// pause is a jam that starts "pause: manager:". Any other session's token gets 403.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

const GET = 'GET', POST = 'POST';
test('the manager pauses the room while the person allows it, and never resumes it', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const tokenOf = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  const manager = await tokenOf((await R.call(POST, '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body);
  const dev = await tokenOf((await R.call(POST, '/terminals', { cwd: repo })).body);
  const as = (method, p, body?) => R.call(method, p, body, manager);
  const jams = async () => (await R.call(GET, '/jams?range=1d')).body.jams.filter((j) => /^pause: manager:/.test(j.fix));

  await t.test('with the switch off it gets 403, and the room runs', async () => {
    const r = await as(POST, '/pause', { why: 'Main is red.' });
    assert.strictEqual(r.status, 403);
    assert.match(r.body.message, /Let the manager pause the room/);
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, false);
  });

  await t.test('no other session\'s token pauses or resumes, even with the switch on', async () => {
    await R.call(POST, '/settings', { values: { managerPausesRoom: true } });
    for (const [method, p] of [[POST, '/pause'], [POST, '/resume'], [GET, '/pause']]) assert.strictEqual((await R.call(method, p, method === GET ? undefined : { why: 'x' }, dev)).status, 403, method + ' ' + p);
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, false);
  });

  await t.test('it pauses with a reason, never with now or until, and the room says who and why', async () => {
    assert.strictEqual((await as(POST, '/pause', {})).status, 400, 'with no reason');
    assert.strictEqual((await as(POST, '/pause', { why: 'x', now: true })).status, 400, 'Pause now is the person\'s');
    assert.strictEqual((await as(POST, '/pause', { why: 'x', until: '18:00' })).status, 400, 'a timed pause would resume by itself');
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, false, 'a refused pause changes nothing');
    const r = await as(POST, '/pause', { why: 'Main red for 70 minutes while 4 PRs merged.' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual([r.body.paused, r.body.why, r.body.now, r.body.until], [true, 'manager', false, null]);
    assert.match(r.body.reason, /^Paused by the manager at \d\d:\d\d UTC: Main red for 70 minutes while 4 PRs merged\. It stays paused until the person resumes\.$/);
    assert.strictEqual((await R.call(POST, '/tasks', { title: 'Work', repo })).status, 409, 'no task starts');
    assert.strictEqual((await as(POST, '/pause', { why: 'Again.' })).status, 409, 'already paused');
    assert.deepStrictEqual((await jams()).map((j) => [j.kind, j.fix]), [['other', 'pause: manager: Main red for 70 minutes while 4 PRs merged.']]);
  });

  await t.test('it cannot resume, and only the person does', async () => {
    assert.strictEqual((await as(POST, '/resume')).status, 403);
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, true);
    assert.strictEqual((await R.call(POST, '/resume')).status, 200);
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, false);
  });

  await t.test('a pause after the first is refused when its why does not mention the past pauses', async () => {
    const refused = await as(POST, '/pause', { why: 'Pause 2.' });
    assert.strictEqual(refused.status, 400);
    assert.strictEqual(refused.body.error, 'past_pauses');
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, false);
  });

  await t.test('the fourth pause in a day is refused with the count', async () => {
    for (const n of [2, 3]) {
      assert.strictEqual((await as(POST, '/pause', { why: 'Pause ' + n + '. Past pauses: judged by the person.' })).status, 200);
      await R.call(POST, '/resume');
    }
    const fourth = await as(POST, '/pause', { why: 'Pause 4. Past pauses: judged by the person.' });
    assert.strictEqual(fourth.status, 429);
    assert.strictEqual(fourth.body.error, 'limit');
    assert.match(fourth.body.message, /3 times in the last day/);
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, false);
    assert.strictEqual((await jams()).length, 3);
    assert.strictEqual((await R.call(POST, '/pause', { until: '23:59' })).status, 200, 'the person is not limited');
  });
});

test('the manager\'s brief says when to press the button, with its numbers, and to file a jam ticket after', () => {
  const brief = require('../manager-brief.ts').managerBrief({ cli: 'relay/ticket.ts', skills: '' });
  assert.match(brief, /relay\/ticket\.ts pause --why/);
  assert.match(brief, /main red for over 60 minutes while merges keep landing/);
  assert.match(brief, /3 or more tasks handed over to the person within an hour/);
  assert.match(brief, /repeats the same failing command or refusal many times/);
  assert.match(brief, /token use far above the day's normal pace/);
  assert.match(brief, /After you press it, file a jam ticket/);
  assert.match(brief, /never resume/);
});
