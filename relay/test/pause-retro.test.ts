// The manager's retro on a pause, the past pauses it reads, the refusal of a pause that ignores them, and the count in the ntfy push
// (relay/incidents.ts, relay/pause.ts, relay/alert.ts, relay/token-routes.ts). The retro is kept apart from the person's verdict, which wins.
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import * as alert from '../alert.ts';
import { tokenReaches } from '../token-routes.ts';

const GET = 'GET', POST = 'POST';
test('the push carries how many past pauses were judged needed', () => {
  const body = (past) => alert.pushOf({ why: 'manager', reason: 'Main red.', past }).body;
  assert.match(body(null), /This is its first pause\.$/);
  assert.match(body({ total: 3, needed: 2, judged: 3 }), /Of its 3 past pauses, 2 were judged needed\.$/);
  assert.match(body({ total: 1, needed: 1, judged: 1 }), /Of its 1 past pause, 1 was judged needed\.$/);
});

test('the manager\'s token reaches the one retro route and the one read, and no other new route', () => {
  const m = { role: 'manager' }, lead = { role: 'manager', lead: true }, dev = { role: 'dev' };
  assert.strictEqual(tokenReaches(m, POST, '/pause/retro'), true);
  assert.strictEqual(tokenReaches(m, GET, '/pause/past'), true);
  for (const [method, rest] of [[POST, '/pause/past'], [GET, '/pause/retro'], [POST, '/resume'], [GET, '/pause'], [POST, '/pause/test-notification'], [POST, '/needs-you/pause-verdict'], [POST, '/pause/retro/x']]) {
    assert.strictEqual(tokenReaches(m, method, rest), rest === '/pause' && method === POST, method + ' ' + rest);
  }
  assert.strictEqual(tokenReaches(dev, POST, '/pause/retro'), false);
  assert.strictEqual(tokenReaches(dev, GET, '/pause/past'), false);
  assert.strictEqual(tokenReaches(lead, POST, '/pause/retro'), false);
});

test('the retro sits beside the person\'s verdict, the person wins, and a pause must mention the past ones', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const tokenOf = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  const mgr = await tokenOf((await R.call(POST, '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body);
  const dev = await tokenOf((await R.call(POST, '/terminals', { cwd: repo })).body);
  await R.call(POST, '/settings', { values: { managerPausesRoom: true } });
  const past = async () => (await R.call(GET, '/pause/past', undefined, mgr)).body;

  assert.deepStrictEqual((await past()).pauses, [], 'no pause yet');
  assert.strictEqual((await R.call(POST, '/pause', { why: 'Main is red.' }, mgr)).status, 200, 'the first pause needs no mention');
  assert.strictEqual((await R.call(POST, '/pause/retro', { id: 'x', needed: 'yes' }, mgr)).status, 404, 'no retro before the resume');
  assert.strictEqual((await R.call(POST, '/resume')).status, 200);
  const [first] = (await past()).pauses;
  await H.until(async () => (await past()).pauses[0] && (await past()).pauses[0].resumedAt, 'the resume');

  await t.test('only the manager writes a retro, with a needed it knows', async () => {
    assert.strictEqual((await R.call(POST, '/pause/retro', { id: first.id, needed: 'yes' }, dev)).status, 401, 'a dev\'s token is not let in');
    assert.strictEqual((await R.call(POST, '/pause/retro', { id: first.id, needed: 'yes' })).status, 403, 'the person answers on Needs you');
    assert.strictEqual((await R.call(POST, '/pause/retro', { id: first.id, needed: 'maybe' }, mgr)).status, 400);
    assert.strictEqual((await R.call(GET, '/pause/past', undefined, dev)).status, 401);
    assert.strictEqual((await past()).pauses[0].retro, null, 'refused retros change nothing');
  });

  await t.test('the retro is kept apart, and the person\'s verdict wins when they differ', async () => {
    assert.strictEqual((await R.call(POST, '/pause/retro', { id: first.id, needed: 'yes', why: 'It stopped the bleeding.' }, mgr)).status, 200);
    let p = (await past()).pauses[0];
    assert.deepStrictEqual([p.verdict, p.retro.needed, p.retro.why, p.counted], [null, 'yes', 'It stopped the bleeding.', 'yes']);
    const key = 'manager-pause ' + first.id;
    assert.strictEqual((await R.call(POST, '/needs-you/pause-verdict', { key, needed: 'no', why: 'Main fixed itself.' })).status, 200);
    p = (await past()).pauses[0];
    assert.deepStrictEqual([p.verdict.needed, p.retro.needed, p.counted], ['no', 'yes', 'no']);
    assert.strictEqual((await R.call(POST, '/pause/retro', { id: first.id, needed: 'partly', why: 'Second thoughts.' }, mgr)).status, 200);
    p = (await past()).pauses[0];
    assert.deepStrictEqual([p.verdict.needed, p.retro.needed, p.counted], ['no', 'partly', 'no'], 'a new retro replaces the old retro and never the verdict');
    assert.deepStrictEqual((await past()).count, { needed: 0, judged: 1, total: 1 });
  });

  await t.test('a later pause is refused unless its why mentions the past pauses', async () => {
    const refused = await R.call(POST, '/pause', { why: 'Main is red again.' }, mgr);
    assert.strictEqual(refused.status, 400);
    assert.strictEqual(refused.body.error, 'past_pauses');
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, false, 'a refused pause changes nothing');
    assert.strictEqual((await R.call(POST, '/pause', { why: 'Main is red again. Past pauses: 0 of 1 judged needed, but this time 4 PRs merged on red.' }, mgr)).status, 200);
  });
});
