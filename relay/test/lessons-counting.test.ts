// Counting a mistake (ticket 1351, part 1): a session's quote is kept only when the relay finds it in the person's
// words or in the review the report names, a repeat adds a sighting by --same-as or by half the words, and the
// words a relay or a session typed never count as the person's.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay, sessionToken, until, makeRepo } = require('./helpers.ts');

const home = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-counting-')));
const tokenOf = async (R, body) => {
  const s = (await R.call('POST', '/terminals', body)).body;
  return { id: s.id, headers: { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') } };
};

test('a quote is kept only when it is in the person\'s words, and the relay\'s and a session\'s words never are', async (t) => {
  const h = home();
  const R = await relay({}, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  const repo = makeRepo(R.home);
  const dev = await tokenOf(R, { cwd: repo });
  const other = await tokenOf(R, { cwd: repo });
  const ticket = (await R.call('POST', '/tickets', { title: 'A ticket', repo })).body.ticket;
  await R.call('POST', '/tickets/' + ticket.id + '/note', { text: 'You forgot the header block again.' });
  await R.call('POST', '/tickets/' + ticket.id + '/note', { text: 'A session wrote this sentence about waiting.' }, other.headers);
  await R.call('POST', '/terminals/' + other.id + '/input', { data: 'please run lint first\r' });
  await R.call('POST', '/terminals/' + other.id + '/input', { data: 'a typed line by a session\r' }, dev.headers);

  const report = (quote, extra = {}) => R.call('POST', '/lessons', { text: 'Write the header block.', ticket: ticket.id, quote, ...extra }, dev.headers);
  const lost = await report('a header that was never said');
  assert.deepStrictEqual([lost.status, lost.body.error], [422, 'quote_not_found'], 'a quote the relay cannot find is dropped');
  assert.strictEqual((await R.call('GET', '/lessons')).body.lessons.length, 0, 'and nothing is stored');
  for (const said of ['A SESSION wrote this sentence about waiting', 'a typed line by a session']) {
    assert.strictEqual((await report(said)).body.error, 'quote_not_found', 'not the person\'s words: ' + said);
  }
  const noted = await report('forgot the   header block');
  assert.deepStrictEqual([noted.status, noted.body.lesson.seen[0].quote, noted.body.repeated], [201, 'forgot the header block', false], 'a first sighting stores a finding, with the quote found in a note of the person');
  assert.strictEqual(noted.body.lesson.tier, 'finding');
  const typed = await report('run lint first', { text: 'Run lint before the push.' });
  assert.strictEqual(typed.status, 201, 'a line the person typed into a session is found');
  const none = await R.call('POST', '/lessons', { text: 'No quote at all.' }, dev.headers);
  assert.strictEqual(none.status, 201, 'a report with no quote is stored as before');
});

test('the reason the person gave for a rejection is found, and the reason of a session\'s move is not', async (t) => {
  const h = home();
  const R = await relay({}, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  const repo = makeRepo(R.home);
  const dev = await tokenOf(R, { cwd: repo });
  const mine = (await R.call('POST', '/tickets', { title: 'One ticket', repo })).body.ticket;
  const theirs = (await R.call('POST', '/tickets', { title: 'Two ticket', repo })).body.ticket;
  await R.call('POST', '/tickets/' + mine.id + '/move', { to: 'rejected', reason: 'It repeats the sleeping test again' });
  await R.call('POST', '/tickets/' + theirs.id + '/move', { to: 'rejected', reason: 'A session said this reason' }, dev.headers);
  const report = (quote) => R.call('POST', '/lessons', { text: 'No sleeps.', ticket: mine.id, quote }, dev.headers);
  assert.strictEqual((await report('sleeping test again')).status, 201);
  assert.strictEqual((await report('A session said this reason')).body.error, 'quote_not_found');
});

test('a PR item counts as the person\'s only from an owner who is not the room\'s login, and the room\'s review only with its heading', async () => {
  process.env.RELAY_WORDS_FILE = path.join(home(), 'items.jsonl');
  const words = await import('../words.ts');
  words.reset();
  const pr = 'https://github.com/o/r/pull/9';
  const item = (o) => ({ self: false, owner: false, body: 'x', ...o });
  assert.strictEqual(words.fromItem(pr, item({ owner: true, body: 'You skipped the owner test' })), 'comment');
  assert.strictEqual(words.fromItem(pr, item({ body: 'A stranger says the stranger line' })), null, 'another account');
  assert.strictEqual(words.fromItem(pr, item({ self: true, body: 'The room says the room line' })), null, 'the room\'s own text with no review heading');
  assert.strictEqual(words.fromItem(pr, item({ self: true, body: '## Review of abcdef1\n- [x] blocking: the blocking line here' })), 'review');
  assert.strictEqual(words.found('skipped the owner test'), 'comment');
  assert.strictEqual(words.found('the stranger line'), null);
  assert.strictEqual(words.found('the room line'), null);
  assert.strictEqual(words.found('the blocking line here', { pr }), 'review');
});

test('a mistake seen again adds a sighting by --same-as or by half the words, and not for another repo or a retired lesson', async (t) => {
  const h = home();
  const R = await relay({}, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  const repo = makeRepo(R.home);
  const dev = await tokenOf(R, { cwd: repo });
  const ticket = (await R.call('POST', '/tickets', { title: 'A ticket', repo })).body.ticket;
  await R.call('POST', '/tickets/' + ticket.id + '/note', { text: 'the tests did not fail without the change' });
  const say = (text, extra = {}) => R.call('POST', '/lessons', { text, ticket: ticket.id, quote: 'tests did not fail', ...extra }, dev.headers);

  const first = await say('Each new test must fail without the change, and the PR must show it.');
  assert.deepStrictEqual([first.status, first.body.lesson.id], [201, 'L-1']);
  const near = await say('Show that each test fails without the change.');
  assert.deepStrictEqual([near.status, near.body.repeated, near.body.lesson.id, near.body.lesson.seen.length], [200, true, 'L-1', 2], 'half the real words: a sighting, no copy');
  const named = await say('Something else entirely.', { sameAs: 'L-1' });
  assert.deepStrictEqual([named.body.repeated, named.body.lesson.id, named.body.lesson.seen.length], [true, 'L-1', 3], '--same-as names the lesson');
  const apart = await say('Keep ports free in the checkout and name the sockets.');
  assert.deepStrictEqual([apart.status, apart.body.lesson.id], [201, 'L-2'], 'few shared words: a new lesson');
  const bare = await R.call('POST', '/lessons', { text: 'x', sameAs: 'L-1' }, dev.headers);
  assert.deepStrictEqual([bare.status, bare.body.error], [422, 'quote_needed'], 'a repeat with no quote adds nothing');
  assert.strictEqual((await R.call('GET', '/lessons')).body.lessons[0].seen.length, 3);
  assert.strictEqual((await say('x', { sameAs: 'L-9' })).body.error, 'no_lesson');
  const elsewhere = await say('Each new test must fail without the change, and the PR must show it.', { repo: 'o/r' });
  assert.strictEqual(elsewhere.body.lesson.id, 'L-3', 'the word match stays in the repo');
  await R.call('PATCH', '/lessons/L-1', { retire: 'moot' });
  assert.strictEqual((await say('x', { sameAs: 'L-1' })).body.error, 'retired');
  assert.strictEqual((await say('Each new test must fail without the change, and the PR must show it.')).body.lesson.id, 'L-4', 'a retired lesson counts no more');
});

test('a quote of a review is found only when the report names the PR, and only a blocking line', async () => {
  process.env.RELAY_WORDS_FILE = path.join(home(), 'words.jsonl');
  const words = await import('../words.ts');
  words.reset();
  const pr = 'https://github.com/o/r/pull/7';
  words.reviewed(pr, '## Review of abcdef1\n- [test-timing] blocking, technical: the test sleeps for a second in a.ts:3\n- [style] follow-up: rename the thing');
  assert.strictEqual(words.found('the test sleeps for a second', { pr }), 'review');
  assert.strictEqual(words.found('the test sleeps for a second', { pr: 'https://github.com/o/r/pull/8' }), null, 'another PR');
  assert.strictEqual(words.found('the test sleeps for a second'), null, 'no PR named');
  assert.strictEqual(words.found('rename the thing', { pr }), null, 'a follow-up is not a blocking finding');
  words.typing('c/1', 'half a li');
  assert.strictEqual(words.found('half a li'), null, 'a line counts at Enter');
  words.typing('c/1', 'ne\x7f\x7fne here\r');
  assert.strictEqual(words.found('half a line here'), 'typed');
  words.reset();
  assert.strictEqual(words.found('half a line here'), 'typed', 'kept in the file');
});

test('with Use lessons off a Dev brief and a reviewer brief ask for no report', async () => {
  process.env.RELAY_STATE_DIR = home();
  const lessons = await import('../lessons.ts');
  const was = process.env.RELAY_LESSONS;
  try {
    process.env.RELAY_LESSONS = '1';
    assert.match(lessons.reportAsk('dev'), /at most 3 mistakes[\s\S]*--quote/);
    assert.match(lessons.reportAsk('reviewer'), /blocking finding[\s\S]*--quote/);
    assert.strictEqual(lessons.reportAsk('pm'), '');
    process.env.RELAY_LESSONS = '0';
    assert.strictEqual(lessons.reportAsk('dev') + lessons.reportAsk('reviewer'), '');
  } finally { if (was === undefined) delete process.env.RELAY_LESSONS; else process.env.RELAY_LESSONS = was; }
});
