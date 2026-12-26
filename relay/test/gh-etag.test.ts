// Conditional reads (1366): a second read of a list sends If-None-Match, a 304 returns the kept data, and each page has its own ETag.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { writeAnswers } from './helpers.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-etag-'));
process.env.FAKE_GH_DIR = dir;
process.env.GH_CMD = path.join(import.meta.dirname, 'fake-gh.ts');
process.env.RELAY_GH_BUDGET = 'off';
const R = 'repos/o/r/issues/7/comments';
const say = (more) => writeAnswers(dir, JSON.stringify(more));
const log = () => (fs.existsSync(path.join(dir, 'etags.log')) ? fs.readFileSync(path.join(dir, 'etags.log'), 'utf8') : '').split('\n').filter(Boolean);
const door = await import('../gh.ts');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a second read sends If-None-Match, a 304 returns the kept data, and each page has its own ETag', async () => {
  say({ pages: { [R]: [[{ id: 1, body: 'a' }], [{ id: 2, body: 'b' }]] } });
  const first = await door.pages(R + '?per_page=100');
  assert.deepStrictEqual(first.pages.flat().map((x) => x.id), [1, 2]);
  assert.ok(log().every((l) => l.endsWith(' none')), 'the first read sends no condition');
  const before = log().length, kept = door.notModified();
  const second = await door.pages(R + '?per_page=100');
  assert.deepStrictEqual(second.pages, first.pages);
  const sent = log().slice(before);
  assert.strictEqual(sent.length, 2);
  assert.ok(/page 1 If-None-Match: "[0-9a-f]+"$/.test(sent[0]) && /page 2 If-None-Match: "[0-9a-f]+"$/.test(sent[1]));
  assert.notStrictEqual(sent[0].split('If-None-Match: ')[1], sent[1].split('If-None-Match: ')[1], 'each page sends its own ETag');
  assert.strictEqual(door.notModified() - kept, 2);
});

test('a changed page is read again, and a different query is a different read', async () => {
  say({ pages: { [R]: [[{ id: 1, body: 'a' }], [{ id: 3, body: 'c' }]] } });
  const r = await door.pages(R + '?per_page=100');
  assert.deepStrictEqual(r.pages.flat().map((x) => x.id), [1, 3]);
  const other = await door.pages(R + '?per_page=50');
  assert.ok(log().slice(-2).every((l) => l.endsWith(' none')), 'another query sends no ETag from this one');
  assert.strictEqual(other.pages.length, 2);
});

test('a 304 that gh reports as a failure still returns the kept data', async () => {
  say({ exit304: true, pages: { [R]: [[{ id: 1 }]] } });
  const a = await door.pages(R + '?x=1');
  const b = await door.pages(R + '?x=1');
  assert.deepStrictEqual(b.pages, a.pages);
});

test('a failed read returns the error and forgets the ETag', async () => {
  say({ pages: { [R]: [[{ id: 1 }]] } });
  await door.pages(R + '?y=1');
  say({ failApi: { [R]: 'HTTP 502' } });
  const bad = await door.pages(R + '?y=1');
  assert.ok(bad.err);
  say({ pages: { [R]: [[{ id: 1 }]] } });
  await door.pages(R + '?y=1');
  assert.ok(log().slice(-1)[0].endsWith(' none'));
});
