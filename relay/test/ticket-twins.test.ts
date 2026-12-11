// Likely duplicates (T-202): when a ticket is filed, the open tickets of its repo that look like the
// same work, by the words of the title and the body. Filing still goes ahead.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.js');
const { likelyTwins } = require('../ticket-twins.ts');

const t = (id, title, body, extra?) => Object.assign({ id, title, body: body || '', status: 'triage', repo: '/r' }, extra);

test('the same hang filed in other words is a likely duplicate', () => {
  const open = [
    t('T-1', 'tickets.test.js hangs on the github store', 'The run never ends after the store test.'),
    t('T-2', 'Radio clips at high volume', 'Turn the radio down.'),
    t('T-3', 'Add a dark theme to the manual', ''),
  ];
  const got = likelyTwins({ title: 'Fix the hang in tickets.test.js', body: 'npm test hangs in the github store test and never ends.', repo: '/r' }, open);
  assert.deepStrictEqual(got.map((x) => x.id), ['T-1']);
});

test('different work with a shared word or two is not a duplicate', () => {
  const open = [
    t('T-1', 'Show the PR link on the task card', 'The card should link to the PR.'),
    t('T-2', 'Radio clips at high volume', ''),
  ];
  assert.deepStrictEqual(likelyTwins({ title: 'Show who is on each desk', body: 'A name over each desk.', repo: '/r' }, open), []);
  assert.deepStrictEqual(likelyTwins({ title: 'Fix the radio', body: '', repo: '/r' }, open), []);
});

test('only open tickets of the same repo count, and the best come first, at most three', () => {
  const same = 'The Lead brief misses the merge rung';
  const open = [
    t('T-1', same, '', { status: 'done' }),
    t('T-2', same, '', { status: 'rejected' }),
    t('T-3', same, '', { repo: '/other' }),
    t('T-4', 'The Lead brief misses the merge rung text', '', { status: 'started' }),
    t('T-5', 'Lead brief misses merge rung', '', { status: 'ready' }),
    t('T-6', 'Lead brief: the merge rung is missing', ''),
    t('T-7', 'The Lead brief misses the merge rung and more', ''),
    t('T-8', 'Lead brief merge rung', ''),
  ];
  const got = likelyTwins({ title: same, body: '', repo: '/r' }, open);
  assert.strictEqual(got.length, 3);
  assert.ok(got.every((x) => ['T-4', 'T-5', 'T-6', 'T-7', 'T-8'].includes(x.id)), JSON.stringify(got));
  assert.strictEqual(got[0].id, 'T-5', 'the closest match first');
  assert.deepStrictEqual(Object.keys(got[0]).sort(), ['id', 'status', 'title']);
});

test('the ticket itself is never its own duplicate', () => {
  const me = t('T-9', 'Warn about duplicate tickets', 'Compare titles.');
  assert.deepStrictEqual(likelyTwins(Object.assign({}, me), [me]), []);
});

test('filing warns about likely duplicates and still files, through the relay and ticket.ts', async (tt) => {
  const R = await H.relay({});
  tt.after(R.stop);
  const repo = H.makeRepo(R.home);
  const first = (await R.call('POST', '/tickets', { title: 'tickets.test.js hangs on the github store', body: 'The run never ends.', repo })).body.ticket;
  await R.call('POST', '/tickets', { title: 'Radio clips at high volume', repo });

  const byPerson = await R.call('POST', '/tickets', { title: 'Fix the hang in tickets.test.js', body: 'It hangs on the github store.', repo });
  assert.strictEqual(byPerson.status, 201, 'filing still goes ahead');
  assert.deepStrictEqual(byPerson.body.likely, [{ id: first.id, title: first.title, status: 'ready' }]);
  const alone = await R.call('POST', '/tickets', { title: 'Paint the lobby blue', repo });
  assert.deepStrictEqual(alone.body.likely, []);

  const worker = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await H.until(() => { try { return H.sessionToken(worker.sessionId); } catch (e) { return null; } }, 'the session');
  const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: token };
  const out = execFileSync(process.execPath, [path.join(H.ROOT, 'relay', 'ticket.ts'), 'create', 'The github store test hangs', '--body', 'tickets.test.js never ends.', '--priority', 'normal', '--kind', 'bug'], { env, encoding: 'utf8' });
  assert.match(out, /^Filed: \S+ {2}The github store test hangs/);
  assert.match(out, new RegExp('Likely duplicates? of open tickets:\\n  ' + first.id + ' {2}tickets\\.test\\.js hangs on the github store {2}\\(ready\\)'));
  assert.match(out, /@Lead/, 'says how to stop it: ask the Lead to reject one');
  assert.match(out, /its own ticket channel/, 'names the channel a session has');
  assert.match(out, /tells the person, or says so in its PR/, 'and what to do with no channel');
  const quiet = execFileSync(process.execPath, [path.join(H.ROOT, 'relay', 'ticket.ts'), 'create', 'Name each desk', '--body', 'A plate on each desk.', '--priority', 'normal', '--kind', 'feature'], { env, encoding: 'utf8' });
  assert.doesNotMatch(quiet, /Likely/);
});

test('a short title that only contains another one is not a duplicate', () => {
  const open = [t('T-1', 'Update the manual for labels', ''), t('T-2', 'Update the manual', '')];
  assert.deepStrictEqual(likelyTwins({ title: 'Update the manual', body: '', repo: '/r' }, [open[0]]), []);
  assert.deepStrictEqual(likelyTwins({ title: 'Update the manual for labels', body: '', repo: '/r' }, [open[1]]), []);
  assert.deepStrictEqual(likelyTwins({ title: 'Update the manual.', body: '', repo: '/r' }, [open[1]]).map((x) => x.id), ['T-2']);
});

test('two shared words need all the words, three need 40%', () => {
  const ids = (title, other) => likelyTwins({ title, body: '', repo: '/r' }, [t('T-1', other, '')]).map((x) => x.id);
  assert.deepStrictEqual(ids('alpha beta', 'beta alpha'), ['T-1'], '2 of 2 words');
  assert.deepStrictEqual(ids('alpha beta', 'alpha beta gamma'), [], '2 of 3 words');
  assert.deepStrictEqual(ids('alpha beta gamma delta', 'alpha beta gamma epsilon zeta eta'), ['T-1'], '3 of 7 words, 43%');
  assert.deepStrictEqual(ids('alpha beta gamma delta', 'alpha beta gamma epsilon zeta eta theta'), [], '3 of 8 words, 37%');
});
