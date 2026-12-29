// The GitHub ticket store saves the built tickets and the since time beside the read cache (ticket 1957): the first list after a
// restart asks only for what changed since, a changed ticket is read again, and a cache saved under another key is not used.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const github = require('../ticket-stores/github.ts');
const fakeGh = path.join(import.meta.dirname, 'fake-github.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'github-restart-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
function onGithub() {
  const d = fs.mkdtempSync(path.join(dir, 'github-'));
  process.env.FAKE_GITHUB_DIR = d;
  const s = /** @type {any} */ (github.open({ repo: 'p=o/r', gh: fakeGh, folder: '/home/repo', keyFile: path.join(d, 'key') }));
  s.dir = d;
  return s;
}

test('github: a restart with a saved cache lists only what changed since, and a changed ticket is read again', async () => {
  const s = onGithub();
  const f = { body: '', status: 'ready', priority: 'normal', blockedBy: [] };
  const a = await s.create('p', { ...f, title: 'A' });
  await s.create('p', { ...f, title: 'B' });
  await s.addNote('p', a.id, { by: 'Dev', text: 'one' });
  const open = () => github.open({ repo: 'p=o/r', gh: fakeGh, keyFile: path.join(s.dir, 'key') });
  const log = () => fs.readFileSync(path.join(s.dir, 'calls.log'), 'utf8').split('\n');
  const lists = (from) => log().slice(from).filter((l) => /issues\?state=all/.test(l));
  const first = await open().list('p');
  const mark = log().length - 1;
  const again = await open().list('p');
  const listed = lists(mark);
  assert.strictEqual(listed.length, 1);
  assert.match(listed[0], /since=/, 'the first list after a restart asks only for what changed');
  assert.deepStrictEqual(again, first, 'the saved tickets are the ones shown');
  assert.strictEqual(lists(mark).filter((l) => !/since=/.test(l)).length, 0, 'no full list');
  const file = path.join(s.dir, 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  st['o/r'].issues[1].title = 'B changed';
  st['o/r'].issues[1].updated_at = '2099-01-01T00:00:00Z';
  fs.writeFileSync(file, JSON.stringify(st));
  const after = await open().list('p');
  assert.deepStrictEqual(after.map((t) => t.title), ['A', 'B changed'], 'a ticket changed since is read again, the other is kept');
  assert.ok(after.find((t) => t.id === a.id).notes.length === 1);
  const other = github.open({ repo: 'p=o/r', gh: fakeGh, key: 'another', cacheFile: path.join(s.dir, 'github-cache.json'), keyFile: path.join(s.dir, 'key2') });
  const m2 = log().length - 1;
  await other.list('p');
  assert.strictEqual(lists(m2).filter((l) => !/since=/.test(l)).length, 1, 'under another key the saved tickets are not used: a full list');
});

test('github: one failed read on a cold start does not stop the others, so the next list reads only the one that failed', async () => {
  const s = onGithub();
  const f = { body: '', status: 'ready', priority: 'normal', blockedBy: [] };
  const made = [];
  for (const title of ['A', 'B', 'C', 'D', 'E']) { const t = await s.create('p', { ...f, title }); await s.addNote('p', t.id, { by: 'Dev', text: 'note ' + title }); made.push(t); }
  const cold = () => github.open({ repo: 'p=o/r', gh: fakeGh, keyFile: path.join(s.dir, 'key'), cacheFile: path.join(s.dir, 'cold-cache.json'), readsAtOnce: 1 });
  const log = () => fs.readFileSync(path.join(s.dir, 'calls.log'), 'utf8').split('\n');
  const commentReads = (from) => log().slice(from).filter((l) => /\/comments\?/.test(l)).map((l) => /issues\/(\d+)\/comments/.exec(l)[1]);
  const bad = made[1].id;
  fs.writeFileSync(path.join(s.dir, 'fail.json'), JSON.stringify({ fail: 'rate limited', status: 403, match: 'issues/' + bad + '/comments' }));
  const store = cold();
  const from = log().length - 1;
  await assert.rejects(store.list('p'));
  assert.deepStrictEqual(commentReads(from).sort(), made.map((t) => t.id).sort(), 'every ticket was tried once, though the second failed');
  fs.rmSync(path.join(s.dir, 'fail.json'));
  const mark = log().length - 1;
  const tickets = await cold().list('p');
  assert.strictEqual(tickets.length, 5);
  assert.deepStrictEqual(commentReads(mark), [bad], 'only the read that failed is made again');
});
