// A Dev files a ticket with a priority and a kind. Every follow-up goes as a note on the one standing
// "Follow-ups" ticket, and wording for CLAUDE.md as a note on "Constitution catch-up". A create of
// either while it is open is refused with its id; the 15th note asks the PM to split it (ticket 1633).
// The person, the PM and other sessions keep the defaults.
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

const PLACEHOLDER = /name it here|\bTODO\b|\bTBD\b|<[a-z ]+>|\(name /i;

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
  await t.test('a Dev with a follow-up while the standing ticket is open makes no new ticket (ticket 1633)', async () => {
    const count = async () => (await R.call('GET', '/tickets')).body.tickets.length;
    const first = await file({ title: 'Follow-ups of PR 12', priority: 'low', kind: 'tests' }, dev);
    assert.strictEqual(first.status, 201, JSON.stringify(first.body));
    assert.strictEqual(first.body.ticket.title, 'Follow-ups', 'the first one files the standing ticket');
    assert.match(first.body.ticket.body, /^From "Follow-ups of PR 12"\./);
    assert.doesNotMatch(first.body.ticket.body, PLACEHOLDER, 'the relay line holds no template text');
    const before = await count();
    for (const title of ['follow-ups of PR #12', 'Follow-ups of PR 13', 'Follow-ups']) {
      const again = await file({ title, priority: 'low', kind: 'docs' }, dev);
      assert.strictEqual(again.status, 409, title);
      assert.strictEqual(again.body.error, 'standing_exists');
      assert.strictEqual(again.body.ticket, first.body.ticket.id);
    }
    assert.strictEqual(await count(), before, 'no new ticket');
  });
  await t.test('the wording for CLAUDE.md goes to one Constitution catch-up ticket (ticket 1633)', async () => {
    const first = await file({ title: 'CLAUDE.md and constitution updates for 1500', priority: 'low', kind: 'docs' }, dev);
    assert.strictEqual(first.status, 201, JSON.stringify(first.body));
    assert.strictEqual(first.body.ticket.title, 'Constitution catch-up');
    assert.match(first.body.ticket.body, /^From "CLAUDE\.md and constitution updates for 1500"\./);
    assert.doesNotMatch(first.body.ticket.body, PLACEHOLDER, 'the relay line holds no template text');
    const again = await file({ title: 'CLAUDE.md and constitution updates', priority: 'low', kind: 'docs' }, dev);
    assert.strictEqual(again.status, 409);
    assert.strictEqual(again.body.ticket, first.body.ticket.id);
  });
  await t.test('a Dev ticket for a later part that exists becomes a note on it, and an unrelated one files', async () => {
    const four = 'What to build: a thing.\n\nAcceptance criteria:\n- it works\n\nBlocked by: none\n\nOut of scope: the rest.';
    const made = await file({ title: 'Build the sink, part 2 of 1360', body: four }, pm);
    assert.strictEqual(made.status, 201, JSON.stringify(made.body));
    const count = async () => (await R.call('GET', '/tickets')).body.tickets.length;
    const before = await count();
    const again = await file({ title: 'Sink work, part 2 of 1360', body: 'More for the sink.', priority: 'normal', kind: 'feature' }, dev);
    assert.strictEqual(again.status, 200, JSON.stringify(again.body));
    assert.strictEqual(again.body.noted, true);
    assert.strictEqual(again.body.ticket.id, made.body.ticket.id);
    const byBody = await file({ title: 'More sink', body: 'This is part 2 of 1360.', priority: 'normal', kind: 'feature' }, dev);
    assert.strictEqual(byBody.body.noted, true);
    assert.strictEqual(await count(), before, 'no new ticket');
    const notes = (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === made.body.ticket.id).notes;
    assert.strictEqual(notes.length, 2);
    assert.match(notes[0].text, /More for the sink/);
    const other = await file({ title: 'Part 3 of 1360 not yet filed', body: 'x', priority: 'normal', kind: 'feature' }, dev);
    assert.strictEqual(other.status, 201, 'a part that does not exist files');
    const rejected = await file({ title: 'Lamp, part 4 of 1360', body: four }, pm);
    assert.strictEqual((await R.call('POST', '/tickets/' + rejected.body.ticket.id + '/move', { to: 'rejected' })).status < 300, true);
    const afterRejected = await file({ title: 'More lamp, part 4 of 1360', priority: 'normal', kind: 'feature' }, dev);
    assert.strictEqual(afterRejected.status, 201, 'a rejected part does not take notes');
    const otherId = await file({ title: 'Sink work, part 2 of 1361', priority: 'normal', kind: 'feature' }, dev);
    assert.strictEqual(otherId.status, 201, 'another ticket id is another split');
    for (let i = 0; i < 30; i++) await file({ title: 'Sink extra ' + i + ', part 2 of 1360', priority: 'normal', kind: 'feature' }, dev);
    const full = await file({ title: 'Sink once more, part 2 of 1360', priority: 'normal', kind: 'feature' }, dev);
    assert.strictEqual(full.status, 409, JSON.stringify(full.body));
    assert.strictEqual(full.body.error, 'notes_full');
    const control = await file({ title: 'The lamp flickers', priority: 'normal', kind: 'bug' }, dev);
    assert.strictEqual(control.status, 201);
  });
  await t.test('a hand check lands on the Hand checks list and Needs you, and makes no ticket (ticket 1646)', async () => {
    const list = async () => (await R.call('GET', '/tickets')).body.tickets;
    const first = await file({ title: 'Hand checks of PR 29', priority: 'low', kind: 'tests' }, dev);
    assert.strictEqual(first.status, 201, JSON.stringify(first.body));
    assert.strictEqual(first.body.ticket.title, 'Hand checks', 'the first one files the standing list');
    assert.strictEqual(first.body.ticket.status, 'triage', 'a Dev cannot start it, the person holds it');
    assert.match(first.body.ticket.body, /From "Hand checks of PR 29"/);
    const before = (await list()).length;
    for (const title of ['Hand check', 'Hand checks of PR 30', 'hand checks of PR #31', 'hand checks']) {
      const again = await file({ title, priority: 'low', kind: 'tests' }, dev);
      assert.strictEqual(again.status, 409, title);
      assert.strictEqual(again.body.error, 'standing_exists');
      assert.strictEqual(again.body.ticket, first.body.ticket.id);
    }
    assert.strictEqual((await R.call('POST', '/tickets/' + first.body.ticket.id + '/note', { text: 'PR 31: run the real check once' }, dev)).status, 200);
    assert.strictEqual((await list()).length, before, 'no new ticket');
    const bug = await file({ title: 'Hand check list drops a note', priority: 'normal', kind: 'bug' }, dev);
    assert.strictEqual(bug.status, 201, 'control: a real bug is still a ticket, even when its title starts with Hand check');
    assert.strictEqual(bug.body.ticket.title, 'Hand check list drops a note');
    assert.strictEqual((await list()).length, before + 1);
    const needs = (await R.call('GET', '/needs-you')).body;
    assert.ok(needs.items.some((i) => i.kind === 'triage'), 'Needs you shows the Triage line while the list waits there');
  });
  await t.test('ticket.ts note finds the Hand checks list by its title', async () => {
    const CLI = path.join(H.ROOT, 'relay', 'ticket.ts');
    const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: dev['X-Office-Token'] };
    const r = await H.runAsync(process.execPath, [CLI, 'note', 'Hand checks', '--body', '-'], { env, input: 'PR 32: press Start once.\n' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /Noted: \S+\s+Hand checks/);
  });
  await t.test('a Dev with a real new bug still files a ticket (ticket 1633)', async () => {
    const bug = await file({ title: 'The radio drops a clip', priority: 'high', kind: 'bug' }, dev);
    assert.strictEqual(bug.status, 201, JSON.stringify(bug.body));
    assert.strictEqual(bug.body.ticket.title, 'The radio drops a clip');
  });
  await t.test('the 15th note on a standing ticket asks the PM to split it', async () => {
    const id = (await R.call('GET', '/tickets')).body.tickets.find((x) => x.title === 'Follow-ups').id;
    for (let i = 1; i <= 15; i++) assert.strictEqual((await R.call('POST', '/tickets/' + id + '/note', { text: 'Item ' + i }, dev)).status, 200);
    const posts = JSON.stringify((await R.call('GET', '/chat/office')).body);
    assert.match(posts, /@PM .*now holds 15 notes/);
  });
  await t.test('a follow-ups ticket is priority low', async () => {
    const r = await file({ title: 'Follow-ups of PR 14', priority: 'high', kind: 'bug' }, dev);
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /priority low/);
  });
  await t.test('ticket.ts note finds the follow-ups ticket by its title, with or without a #', async () => {
    const CLI = path.join(H.ROOT, 'relay', 'ticket.ts');
    const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: dev['X-Office-Token'] };
    const note = (title, text) => H.runAsync(process.execPath, [CLI, 'note', title, '--body', '-'], { env, input: text + '\n' });
    const filed = (await R.call('GET', '/tickets')).body.tickets.find((x) => x.title === 'Follow-ups');
    for (const title of ['Follow-ups', 'Follow-ups of PR 20', 'Follow-ups of PR #20']) {
      const r = await note(title, 'One more thing.');
      assert.strictEqual(r.status, 0, r.stderr);
      assert.match(r.stdout, new RegExp('Noted: ' + filed.id));
    }
    const wording = await note('Constitution catch-up', 'A rule to add.');
    assert.strictEqual(wording.status, 0, wording.stderr);
    assert.match(wording.stdout, /Noted: \S+\s+Constitution catch-up/);
  });
});
