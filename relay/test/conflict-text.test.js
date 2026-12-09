'use strict';
// What a Dev is told about a PR that conflicts with main (relay/conflict-text.ts).
const test = require('node:test');
const assert = require('node:assert');
const text = require('../conflict-text.ts');

const PR = 'https://github.com/acme/widgets/pull/7', HEAD = 'a'.repeat(40);

test('the first message gives the steps', () => {
  const m = text.first(PR);
  for (const step of ['git fetch origin', 'git merge origin/main', 'foreground', 'push nothing else']) assert.ok(m.includes(step), step);
});

test('the second message names the files, and leaves them out when there are none', () => {
  assert.match(text.again(PR, HEAD, ['a.js', 'b/c.js']), /still conflicts with main at aaaaaaa after your push\. The conflicting files are: a\.js, b\/c\.js\./);
  assert.ok(!text.again(PR, HEAD, []).includes('conflicting files'));
});

test('no checkout means no files', async () => {
  assert.deepStrictEqual(await text.conflictFiles(''), []);
});

test('the second ask gives the exact commands for the branch, and the files when it has them', () => {
  const m = text.retry(PR, HEAD, 'task/x', ['a.js'], []);
  assert.match(m, /Your PR .*7 still conflicts with main at aaaaaaa, and your last turn ended without a merge of main\./);
  for (const c of ['git fetch origin', 'git merge origin/main --no-edit', 'git status', 'git add <file>', 'git commit --no-edit', 'run the test suite, in the foreground', 'git push origin task/x']) assert.ok(m.includes(c), c);
  assert.ok(m.includes('The conflicting files are: a.js.'));
  assert.ok(!m.includes('stuck'));
});

test('the second ask names a stuck job of the Dev and says to end it first', () => {
  const m = text.retry(PR, HEAD, 'task/x', [], [{ pid: 9, command: 'sleep 9999', minutes: 41 }]);
  assert.match(m, /sleep 9999.*41 minutes.*end it first/);
});

test('a base other than main is named in each message and in the merge command', () => {
  assert.match(text.first(PR, 'develop'), /conflicts with develop, so it gets no review/);
  assert.ok(text.first(PR, 'develop').includes('git merge origin/develop'));
  assert.match(text.again(PR, HEAD, [], 'develop'), /still conflicts with develop at aaaaaaa/);
  const m = text.retry(PR, HEAD, 'task/x', [], [], 'develop');
  assert.match(m, /still conflicts with develop at aaaaaaa, and your last turn ended without a merge of develop\./);
  assert.ok(m.includes('git merge origin/develop --no-edit'));
  for (const x of [text.first(PR, 'develop'), text.again(PR, HEAD, [], 'develop'), m]) assert.ok(!/origin\/main|with main/.test(x));
});

test('the files are read once for a task and head, and again for a new head or another task', async () => {
  let reads = 0;
  const read = async () => { reads++; return ['f' + reads + '.js']; };
  assert.deepStrictEqual(await text.filesOnce('c 7', HEAD, read), ['f1.js']);
  assert.deepStrictEqual(await text.filesOnce('c 7', HEAD, read), ['f1.js']);
  assert.strictEqual(reads, 1);
  assert.deepStrictEqual(await text.filesOnce('c 7', 'b'.repeat(40), read), ['f2.js']);
  assert.deepStrictEqual(await text.filesOnce('c 8', 'b'.repeat(40), read), ['f3.js']);
});

test('a read that fails is not kept, so the next call reads again', async () => {
  let reads = 0;
  await assert.rejects(text.filesOnce('c 9', HEAD, async () => { reads++; throw new Error('fetch failed'); }));
  assert.deepStrictEqual(await text.filesOnce('c 9', HEAD, async () => { reads++; return ['a.js']; }), ['a.js']);
  assert.deepStrictEqual(await text.filesOnce('c 9', HEAD, async () => { reads++; return []; }), ['a.js']);
  assert.strictEqual(reads, 2);
});

test('a read that finds no files is kept', async () => {
  let reads = 0;
  const read = async () => { reads++; return []; };
  await text.filesOnce('c 10', HEAD, read); await text.filesOnce('c 10', HEAD, read);
  assert.strictEqual(reads, 1);
});
