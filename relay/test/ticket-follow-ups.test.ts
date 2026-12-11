// A Dev files a ticket with a priority and a kind. All the follow-ups of one PR go in one ticket
// titled "Follow-ups of PR <n>", priority low. A second one is refused with the first one's id.
// The person, the PM and other sessions keep the defaults.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { spawnSync } from 'child_process';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.js');

test('a Dev files with a priority and a kind, and one follow-ups ticket for each PR', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async (extra?) => (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
  const tokenOf = (s) => H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  const dev = await tokenOf(await start()), pm = await tokenOf(await start({ role: 'pm', title: 'PM: an idea' }));
  const reviewer = await tokenOf(await start({ role: 'reviewer', pr: 'https://github.com/o/r/pull/9', title: 'Review' }));
  const file = (body, token?) => R.call('POST', '/tickets', { repo, body: 'Do it.', ...body }, token);

  await t.test('a Dev ticket with no priority or no kind is refused with the allowed values', async () => {
    const noPriority = await file({ title: 'No priority', kind: 'bug' }, dev);
    assert.strictEqual(noPriority.status, 400, JSON.stringify(noPriority.body));
    assert.strictEqual(noPriority.body.error, 'bad_priority');
    assert.match(noPriority.body.message, /high, normal, low/);
    const noKind = await file({ title: 'No kind', priority: 'normal' }, dev);
    assert.strictEqual(noKind.status, 400);
    assert.strictEqual(noKind.body.error, 'bad_kind');
    assert.match(noKind.body.message, /docs, tests, bug, feature, jam/);
  });
  await t.test('the person and the PM file without them', async () => {
    assert.strictEqual((await file({ title: 'By the person' })).status, 201);
    const four = 'What to build: a thing.\n\nAcceptance criteria:\n- it works\n\nBlocked by: none\n\nOut of scope: the rest.';
    assert.strictEqual((await file({ title: 'By a reviewer' }, reviewer)).status, 201);
    assert.strictEqual((await file({ title: 'By the PM', body: four }, pm)).status, 201);
  });
  await t.test('a second follow-ups ticket for one PR is refused with the first one\'s id', async () => {
    const first = await file({ title: 'Follow-ups of PR 12', priority: 'low', kind: 'tests' }, dev);
    assert.strictEqual(first.status, 201, JSON.stringify(first.body));
    const again = await file({ title: 'follow-ups of PR #12', priority: 'low', kind: 'docs' }, dev);
    assert.strictEqual(again.status, 409);
    assert.strictEqual(again.body.error, 'follow_ups_exist');
    assert.strictEqual(again.body.ticket, first.body.ticket.id);
    assert.strictEqual((await file({ title: 'Follow-ups of PR 13', priority: 'low', kind: 'tests' }, dev)).status, 201);
  });
  await t.test('a follow-ups ticket is priority low', async () => {
    const r = await file({ title: 'Follow-ups of PR 14', priority: 'high', kind: 'bug' }, dev);
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /priority low/);
  });
  await t.test('ticket.ts note finds the follow-ups ticket by its title, with or without a #', async () => {
    const CLI = path.join(H.ROOT, 'relay', 'ticket.ts');
    const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: dev['X-Office-Token'] };
    const note = (title, text) => spawnSync(process.execPath, [CLI, 'note', title, '--body', '-'], { env, input: text + '\n', encoding: 'utf8' });
    const filed = (await file({ title: 'Follow-ups of PR #20', priority: 'low', kind: 'tests' }, dev)).body.ticket;
    for (const title of ['Follow-ups of PR 20', 'Follow-ups of PR #20']) {
      const r = note(title, 'One more thing.');
      assert.strictEqual(r.status, 0, r.stderr);
      assert.match(r.stdout, new RegExp('Noted: ' + filed.id));
    }
    const missing = note('Follow-ups of PR 99', 'Nothing here.');
    assert.notStrictEqual(missing.status, 0);
    assert.match(missing.stderr, /No ticket is titled "Follow-ups of PR 99"/);
  });
});
