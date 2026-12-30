// Seen twice (ticket 1351, part 2): one item on Needs you for a lesson seen a second time that has no check and is not
// marked cannot check, and its three answers.
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { draftOf, repoOfSightings } from '../seen-twice.ts';
import { formOf, PARTS } from '../ticket-form.ts';

const GET = 'GET', POST = 'POST';

test('the draft is the ticket form with real facts and no placeholder, and a quote cannot carry a command', () => {
  const d = draftOf({ id: 'L-1', text: 'No sleeps.', seen: [{ ticket: '5', pr: null, quote: 'ok' }, { ticket: null, pr: 'https://github.com/o/r/pull/9', quote: 'run `rm -rf x` and $(whoami)' }] });
  assert.deepStrictEqual(formOf(d.text), { has: PARTS.map((p) => p.name), lacking: [], ok: true });
  for (const placeholder of ['name it here', '(name', 'TODO', 'TBD', '<', 'Where the check would live']) assert.ok(!d.text.includes(placeholder), 'no placeholder: ' + placeholder);
  assert.match(d.text, /fails before the check and passes after it/);
  assert.match(d.text, /ticket 5: "ok"/);
  assert.match(d.text, /PR https:\/\/github.com\/o\/r\/pull\/9/);
  assert.ok(!/[`]|\$\(/.test(d.text), 'a quote loses backticks and $(');
});

test('no item after one sighting, one after two, one after a third, and each answer does what it says', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const items = async () => (await R.call(GET, '/needs-you')).body.items.filter((i) => i.kind === 'seen-twice');
  const see = (text, quote?) => R.call(POST, '/lessons', { text, ticket: '7', quote });
  const answer = (body, headers?) => R.call(POST, '/needs-you/seen-twice', body, headers);

  await see('Never sleep in a test.');
  assert.deepStrictEqual(await items(), [], 'one sighting makes no item');
  await see('Never sleep in a test.');
  const [one, ...rest] = await items();
  assert.strictEqual(rest.length, 0);
  assert.match(one.line, /^Seen twice: Never sleep in a test\./);
  assert.deepStrictEqual([one.link.lesson, one.draft.title], ['L-1', 'Relay check: Never sleep in a test']);
  await see('Never sleep in a test.');
  assert.strictEqual((await items()).length, 1, 'a third sighting adds no second item');

  await see('Settings match the code.');
  await see('Settings match the code.');
  await see('Keep the header.');
  await see('Keep the header.');
  assert.strictEqual((await items()).length, 3);

  assert.strictEqual((await answer({ lesson: 'L-1', answer: 'maybe' })).status, 400);
  assert.strictEqual((await answer({ lesson: 'L-9', answer: 'drop' })).status, 404);
  assert.strictEqual((await answer({ lesson: 'L-1', answer: 'file', priority: 'urgent' })).status, 400);
  assert.strictEqual((await answer({ lesson: 'L-1', answer: 'file', kind: 'docs' })).status, 400);
  assert.strictEqual((await answer({ lesson: 'L-1', answer: 'file', text: 'My key is ' + 'AKIA' + 'IOSFODNN7EXAMPLE' })).status, 400, 'a key in the draft is refused');
  const repo = H.makeRepo(R.home);
  const dev = (await R.call(POST, '/terminals', { cwd: repo })).body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(dev.sessionId); } catch (e) { return null; } }, 'the token') };
  for (const what of ['file', 'cannot', 'drop']) assert.ok([401, 403].includes((await answer({ lesson: 'L-1', answer: what }, token)).status), 'a session\'s token cannot answer: ' + what);
  assert.strictEqual((await items()).length, 3, 'refused answers change nothing');
  assert.deepStrictEqual((await R.call(GET, '/lessons')).body.lessons.filter((l) => l.check || l.cannotCheck || l.retired), [], 'and the lessons are as they were');

  const filed = await answer({ lesson: 'L-1', answer: 'file', title: 'Check: no sleeps', text: 'The relay refuses a sleep in a test.', kind: 'jam' });
  assert.strictEqual(filed.status, 200);
  const ticket = (await R.call(GET, '/tickets/' + filed.body.ticket)).body.ticket;
  assert.deepStrictEqual([ticket.status, ticket.priority, ticket.kind, ticket.title], ['triage', 'high', 'jam', 'Check: no sleeps']);
  const lessons = (await R.call(GET, '/lessons')).body.lessons;
  assert.strictEqual(lessons.find((l) => l.id === 'L-1').check, filed.body.ticket, 'the ticket is the lesson\'s check');
  assert.deepStrictEqual((await items()).map((i) => i.link.lesson), ['L-2', 'L-3'], 'a lesson with a check makes no item');

  assert.strictEqual((await answer({ lesson: 'L-2', answer: 'cannot' })).status, 200);
  assert.strictEqual((await R.call(GET, '/lessons')).body.lessons.find((l) => l.id === 'L-2').cannotCheck, true);
  assert.deepStrictEqual((await items()).map((i) => i.link.lesson), ['L-3']);
  await see('Settings match the code.');
  assert.deepStrictEqual((await items()).map((i) => i.link.lesson), ['L-3'], 'a lesson marked cannot check is not proposed again');

  assert.strictEqual((await answer({ lesson: 'L-3', answer: 'drop' })).status, 200);
  assert.ok((await R.call(GET, '/lessons')).body.lessons.find((l) => l.id === 'L-3').retired);
  assert.deepStrictEqual(await items(), []);
  assert.strictEqual((await answer({ lesson: 'L-3', answer: 'drop' })).status, 404, 'an answered lesson is not waiting');
});

test('a lesson ticket takes the repo and base of the tickets of its sightings, the newest first, and a lesson with none keeps its own', () => {
  const all = [{ id: '5', repo: '/old', base: 'main' }, { id: '7', repo: '/r', base: 'dev' }, { id: '8', repo: '/e', base: 'epic/x', epic: 'E' }, { id: '9' }];
  const seen = (...tickets) => tickets.map((ticket) => ({ ticket, pr: null, quote: null }));
  assert.deepStrictEqual(repoOfSightings({ repo: 'all', seen: seen('5', '7') }, all), { repo: '/r', base: 'dev' });
  assert.deepStrictEqual(repoOfSightings({ repo: 'all', seen: seen('7', '9') }, all), { repo: '/r', base: 'dev' }, 'a sighting ticket with no repo is passed over');
  assert.deepStrictEqual(repoOfSightings({ repo: 'all', seen: seen('8') }, all), { repo: '/e', base: undefined }, 'an epic branch is not carried');
  assert.deepStrictEqual(repoOfSightings({ repo: 'o/n', seen: seen('9', '99') }, all), { repo: 'o/n', base: undefined });
  assert.deepStrictEqual(repoOfSightings({ repo: 'all', seen: seen('99') }, all), { repo: undefined, base: undefined });
});
