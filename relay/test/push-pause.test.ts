// The ntfy notice (relay/alert.ts, relay/pause.ts): a real relay with a fake ntfy server posts one message for a pause and one for a
// resume, with the title, priority and tags, the token only in Authorization, and no key in the body. With no topic nothing is
// sent. A first send that fails is tried once more and the pause still happens. The test button is the person's: a session's token gets 403.
import test from 'node:test';
import assert from 'node:assert';
import http from 'http';
import * as H from './helpers.ts';

const GET = 'GET', POST = 'POST';
const SECRET = 'tk_made_up_ntfy_token'; // secret-check: allow

function fake(failFirst?) {
  const got: any[] = [];
  let calls = 0;
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => {
      calls++;
      if (failFirst && calls === 1) { res.writeHead(500).end('no'); return; }
      got.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: JSON.parse(text), text });
      res.writeHead(200).end('{}');
    });
  });
  return new Promise<any>((resolve) => server.listen(0, '127.0.0.1', () => resolve({ got, calls: () => calls, url: 'http://127.0.0.1:' + (server.address() as any).port, close: () => server.close() })));
}
const tokenOf = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });

test('one post for a pause and one for a resume, with the title, priority, tags and no key; a failed first send is retried', async (t) => {
  const ntfy = await fake(true);
  t.after(ntfy.close);
  const R = await H.relay({ NTFY_URL: ntfy.url, NTFY_TOPIC: 'room-topic', NTFY_TOKEN: SECRET });
  t.after(R.stop);
  await R.call(POST, '/settings', { values: { managerPausesRoom: true } });
  const repo = H.makeRepo(R.home);
  const manager = await tokenOf((await R.call(POST, '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body);
  const dev = await tokenOf((await R.call(POST, '/terminals', { cwd: repo })).body);

  await t.test('the pause happens at once, and its first send failed, so it is sent again', async () => {
    const r = await R.call(POST, '/pause', { why: 'Main red for 70 minutes.' }, manager);
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await R.call(GET, '/pause')).body.paused, true);
    await H.until(() => ntfy.got.length === 1, 'the retried post');
    assert.strictEqual(ntfy.calls(), 2);
    const p = ntfy.got[0];
    assert.deepStrictEqual([p.method, p.auth], [POST, 'Bearer ' + SECRET]);
    assert.deepStrictEqual([p.body.topic, p.body.title, p.body.priority, p.body.tags], ['room-topic', 'B58: manager paused the room', 4, ['stop_sign']]);
    assert.strictEqual(p.body.message, 'Open the room: the manager says Main red for 70 minutes. This is its first pause.');
    assert.ok(!p.text.includes(SECRET) && !/sk-ant|RELAY_KEY/.test(p.text), 'a key in the body');
  });

  await t.test('the resume sends one more, with default priority', async () => {
    assert.strictEqual((await R.call(POST, '/resume')).status, 200);
    await H.until(() => ntfy.got.length === 2, 'the resume post');
    const p = ntfy.got[1];
    assert.deepStrictEqual([p.body.title, p.body.priority, p.body.tags], ['B58: room resumed', 3, ['white_check_mark']]);
    assert.match(p.body.message, /^Resumed by the person after \d+ min\.$/);
    assert.ok(!p.text.includes(SECRET) && !/sk-ant/.test(p.text));
  });

  await t.test('the test button is the person\'s: a session\'s token gets 403 and nothing is sent', async () => {
    const before = ntfy.calls();
    assert.strictEqual((await R.call(POST, '/pause/test-notification', {}, dev)).status, 403);
    assert.strictEqual((await R.call(POST, '/pause/test-notification', {}, manager)).status, 403);
    assert.strictEqual(ntfy.calls(), before);
    const r = await R.call(POST, '/pause/test-notification', {});
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.ok, true);
    assert.strictEqual(ntfy.got[2].body.title, 'B58: test notification');
    assert.strictEqual(ntfy.calls(), before + 1);
  });
});

test('with no topic nothing is sent, and the test button says so', async (t) => {
  const ntfy = await fake();
  t.after(ntfy.close);
  const R = await H.relay({ NTFY_URL: ntfy.url, NTFY_TOPIC: '' });
  t.after(R.stop);
  assert.strictEqual((await R.call(POST, '/pause', {})).status, 200);
  assert.strictEqual((await R.call(POST, '/resume')).status, 200);
  const r = await R.call(POST, '/pause/test-notification', {});
  assert.deepStrictEqual([r.status, r.body.ok], [200, false]);
  assert.match(r.body.message, /No push channel is set/);
  assert.strictEqual(ntfy.calls(), 0);
});
