// Two writes to one GitHub issue at once: the store sends them one after the other, and the second sends
// nothing when the issue already has what it wants. Writes to two issues still run together. A 422 keeps
// the message GitHub gave. The fake gh answers 422 to a close of an issue that is already closed.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const github = require('../ticket-stores/github.ts');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'close-race-'));
const fake = path.join(import.meta.dirname, 'fake-github.ts');
const slow = path.join(import.meta.dirname, 'slow-fake-github.ts');

function room(gh = fake) {
  const d = fs.mkdtempSync(path.join(dir, 'r-'));
  process.env.FAKE_GITHUB_DIR = d;
  const s: any = github.open({ repo: 'p=o/r', gh, folder: '/home/repo', keyFile: path.join(d, 'key') });
  s.dir = d;
  s.state = () => JSON.parse(fs.readFileSync(path.join(d, 'state.json'), 'utf8'))['o/r'];
  s.calls = (re) => fs.readFileSync(path.join(d, 'calls.log'), 'utf8').split('\n').filter((l) => re.test(l)).length;
  return s;
}
const fields = { title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', createdBy: 'you', blockedBy: [] };
function quiet() {
  const lines = [], err = console.error;
  console.error = (...a) => { lines.push(a.join(' ')); };
  return { lines, stop: () => { console.error = err; } };
}

test('two closes of one issue at once send one PATCH, log no error, and post the close comment once', async () => {
  const s = room();
  const t = await s.create('p', fields);
  fs.writeFileSync(path.join(s.dir, 'refuse-repeat-close'), '');
  const before = s.calls(/--method PATCH \/repos\/o\/r\/issues\/1 /);
  const log = quiet();
  let results;
  try {
    results = await Promise.allSettled([
      s.update('p', t.id, { status: 'done' }, { closeNote: 'Done: merged in PR #1.' }),
      s.update('p', t.id, { status: 'done' }, { closeNote: 'Done: merged in PR #1.' })
    ]);
  } finally { log.stop(); }
  assert.deepStrictEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
  assert.strictEqual(s.calls(/--method PATCH \/repos\/o\/r\/issues\/1 /) - before, 1);
  assert.deepStrictEqual(log.lines, []);
  assert.deepStrictEqual(s.writeErrors('p'), []);
  const issue = s.state().issues[0];
  assert.deepStrictEqual([issue.state, issue.state_reason], ['closed', 'completed']);
  assert.strictEqual((issue.comments || []).length, 1);
  const again = await s.update('p', t.id, { status: 'done' });
  assert.strictEqual(again.status, 'done');
  assert.strictEqual(s.calls(/--method PATCH \/repos\/o\/r\/issues\/1 /) - before, 1, 'a close of a closed issue sends nothing');
});

test('a write that changes the issue still sends its PATCH after the one before it', async () => {
  const s = room();
  const t = await s.create('p', fields);
  await Promise.all([s.update('p', t.id, { status: 'done' }), s.update('p', t.id, { priority: 'high' })]);
  const issue = s.state().issues[0];
  assert.deepStrictEqual([issue.state, issue.labels.includes('office:priority-high')], ['closed', true]);
});

test('a write that fails makes the write behind it wait, as before', async () => {
  const s = room();
  const t = await s.create('p', fields);
  fs.writeFileSync(path.join(s.dir, 'fail.json'), JSON.stringify({ status: 500, fail: 'boom', match: 'PATCH' }));
  const [a, b] = await Promise.allSettled([s.update('p', t.id, { status: 'done' }), s.update('p', t.id, { status: 'done' })]);
  assert.strictEqual(a.status, 'rejected');
  assert.strictEqual(b.status, 'rejected');
  assert.ok((b as any).reason.waits, 'the second saw the first one fail');
});

test('writes to two different issues still run at the same time', async () => {
  const log = path.join(dir, 'slow.log');
  fs.writeFileSync(log, '');
  process.env.SLOW_GH_LOG = log;
  process.env.SLOW_GH_MS = '300';
  process.env.SLOW_GH_PATCH = '1';
  const s = room(slow);
  const a = await s.create('p', fields), b = await s.create('p', fields);
  fs.writeFileSync(log, '');
  await Promise.all([s.update('p', a.id, { status: 'done' }), s.update('p', b.id, { status: 'done' })]);
  let open = 0, most = 0;
  for (const l of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) { open += l === 'start' ? 1 : -1; most = Math.max(most, open); }
  assert.ok(most >= 2, 'both writes were on their way together');
});

test('a 422 shows the message GitHub gave, one line, and no secret', async () => {
  const s = room();
  const t = await s.create('p', fields);
  fs.writeFileSync(path.join(s.dir, 'fail.json'), JSON.stringify({ status: 422, fail: 'Validation Failed', match: 'PATCH', errors: [{ resource: 'Issue', code: 'custom', message: 'state cannot\nchange now', token: 'ghp_secret' }] }));
  await assert.rejects(s.update('p', t.id, { status: 'done' }), (e: any) => /resource Issue code custom message state cannot change now/.test(e.message) && e.message.split('\n').length === 1 && !/ghp_secret/.test(e.message));
});
