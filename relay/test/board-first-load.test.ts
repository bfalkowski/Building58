// The Board's first load (1390). With the GitHub store, the relay's first list reads the comments of each ticket
// several at a time, not one by one. When the first snapshot cannot be built, the room page's stream is told with
// { ok: false, message }, once, and the next snapshot that works is sent even if the Board is the same as before.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { relay, makeRepo, sleep, ROOT } from './helpers.ts';

function listen(R) {
  const ctl = new AbortController(), events = [];
  const done = fetch(R.base + '/stream?key=test-key-for-the-relay-tests&board=1', { signal: ctl.signal }).then(async (r) => {
    const reader = r.body.getReader(), dec = new TextDecoder();
    let text = '';
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) return;
      text += dec.decode(value);
      for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) {
        const m = text.slice(0, i).match(/^event: (\w+)\ndata: (.*)$/);
        if (m) events.push({ type: m[1], data: JSON.parse(m[2]) });
      }
    }
  }).catch(() => {});
  return { tickets: () => events.filter((e) => e.type === 'tickets').map((e) => e.data), stop: () => { ctl.abort(); return done; } };
}
async function until(fn, what) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await sleep(50); }
  throw new Error('Timed out waiting for ' + what);
}
const issue = (n, comments) => ({ number: n, id: 9000 + n, title: 'Ticket ' + n, body: null, state: 'open', state_reason: null, labels: ['office:ready'], blockedBy: [], created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', comments: Array.from({ length: comments }, (_, i) => ({ id: n * 100 + i, body: 'hello', created_at: '2026-12-01T00:00:00Z', user: { login: 'someone' } })) });

async function start(t, issues, env) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const repo = makeRepo(home), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ 'o/r': { next: issues.length + 1, issues, labels: ['office:ready'] } }));
  const R = await relay({ RELAY_TICKET_STORE: path.join(ROOT, 'relay', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', RELAY_TICKET_FOLDER: repo, RELAY_TICKET_CACHE_MS: '0', FAKE_GITHUB_DIR: dir, ...env }, home);
  t.after(async () => { await R.kill(); await R.remove(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { R, dir };
}

test('a cold start reads the comments of many tickets at once, within a limit', async (t) => {
  const log = path.join(os.tmpdir(), 'slow-gh-' + process.pid + '.log');
  fs.writeFileSync(log, '');
  t.after(() => fs.rmSync(log, { force: true }));
  const { R } = await start(t, Array.from({ length: 20 }, (_, i) => issue(i + 1, 1)), { GH_CMD: path.join(import.meta.dirname, 'slow-fake-github.ts'), SLOW_GH_LOG: log, SLOW_GH_MS: '300' });
  const page = listen(R);
  t.after(() => page.stop());
  await until(() => page.tickets().length >= 1, 'the first Board');
  assert.strictEqual(page.tickets()[0].tickets.length, 20);
  let now = 0, most = 0, comments = 0;
  for (const line of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) {
    now += line === 'start' ? 1 : -1; most = Math.max(most, now);
    if (line === 'start') comments++;
  }
  assert.ok(most > 1, 'several reads were in flight together, most ' + most);
  assert.ok(most <= 8, 'never more than the limit, most ' + most);
  assert.strictEqual(comments, 20, 'each ticket with comments was read once');
});

test('a first snapshot that fails is sent as a failure once, and the next one that works clears it', async (t) => {
  const { R, dir } = await start(t, [issue(1, 0)], { GH_CMD: path.join(import.meta.dirname, 'fake-github.ts') });
  fs.writeFileSync(path.join(dir, 'fail.json'), JSON.stringify({ fail: 'Bad credentials', status: 401 }));
  const page = listen(R);
  t.after(() => page.stop());
  await until(() => page.tickets().length >= 1, 'the failure');
  const said = page.tickets()[0];
  assert.strictEqual(said.ok, false);
  assert.strictEqual(said.error, 'snapshot_failed');
  assert.match(said.message, /Bad credentials/);
  assert.match(said.message, /tries again/);
  const tries = () => fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean).length;
  const first = tries();
  await until(() => tries() >= first + 2, 'two more tries');
  assert.strictEqual(page.tickets().length, 1, 'the same failure is sent once');
  fs.rmSync(path.join(dir, 'fail.json'));
  await until(() => page.tickets().length >= 2, 'the Board after the failure');
  const board = page.tickets()[1];
  assert.strictEqual(board.ok, true);
  assert.deepStrictEqual(board.tickets.map((x) => x.id), ['1']);
});
