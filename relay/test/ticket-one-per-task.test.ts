// POST /tickets from a session: a second ticket from one reviewed PR, and a close duplicate, become notes with a relay jam; a different one is filed with its source label.
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

test('a reviewer\'s second ticket and a close duplicate become notes, a different one is filed, and the person is not limited', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const tokenOf = async (extra) => {
    const s = (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
    return H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  };
  const reviewer = await tokenOf({ role: 'reviewer', pr: 'https://github.com/o/r/pull/9', title: 'Review 9' });
  const manager = await tokenOf({ role: 'manager' });
  const file = (title, token, body = 'Look.') => R.call('POST', '/tickets', { repo, title, body, priority: 'normal', kind: 'bug' }, token);

  const first = await file('Radio clips play too loud at high volume', reviewer);
  assert.strictEqual(first.status, 201, JSON.stringify(first.body));
  assert.deepStrictEqual(first.body.ticket.labels, ['reviewer']);
  const second = await file('Door sensor misses the badge swipe', reviewer);
  assert.strictEqual(second.status, 200, JSON.stringify(second.body));
  assert.strictEqual(second.body.noted, true);
  assert.strictEqual(second.body.why, 'same-task');
  assert.strictEqual(second.body.notedOn, first.body.ticket.id);

  const dup = await file('Radio clips play too loud at high volume setting', manager);
  assert.strictEqual(dup.body.why, 'close-match', JSON.stringify(dup.body));
  assert.strictEqual(dup.body.notedOn, first.body.ticket.id);
  const other = await file('Lobby plant needs water on Fridays', manager);
  assert.strictEqual(other.status, 201);
  assert.deepStrictEqual(other.body.ticket.labels, ['manager']);

  const person = await R.call('POST', '/tickets', { repo, title: 'Radio clips play too loud at high volume setting', body: 'Mine.' });
  assert.strictEqual(person.status, 201, 'the person files what a session may not');
  assert.strictEqual(person.body.ticket.labels, undefined);

  const held = (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === first.body.ticket.id);
  assert.strictEqual(held.notes.length, 2);
  const jams = (await R.call('GET', '/jams')).body;
  const mine = (jams.jams || jams).filter((j) => j.kind === 'filed-as-note');
  assert.strictEqual(mine.length, 2);
  assert.ok(mine.every((j) => j.by === 'the relay' && j.ticket === first.body.ticket.id));
});

test('a Dev with a task files one ticket for it, but the standing Constitution catch-up does not count as that one', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const task = (await R.call('POST', '/tasks', { title: 'A task', repo })).body.task;
  const dev = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(task.owner.sessionId) }; } catch (e) { return null; } }, 'the Dev token');
  const file = (title, kind) => R.call('POST', '/tickets', { repo, title, body: 'Look at this.', priority: title === 'Constitution catch-up' ? 'low' : 'normal', kind }, dev);
  const catchUp = await file('Constitution catch-up', 'docs');
  assert.strictEqual(catchUp.status, 201, JSON.stringify(catchUp.body));
  const bug = await file('Door sensor misses the badge swipe', 'bug');
  assert.strictEqual(bug.status, 201, 'the standing ticket was not the task\'s one');
  assert.deepStrictEqual(bug.body.ticket.labels, ['dev']);
  const second = await file('Lobby plant needs water on Fridays', 'bug');
  assert.strictEqual(second.body.why, 'same-task', JSON.stringify(second.body));
  assert.strictEqual(second.body.notedOn, bug.body.ticket.id);
});

test('worker controls: a second ticket from a task is a note, and with one fact changed (the first was rejected, or the title is in another repo) it is filed', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home), other = H.makeRepo(R.home, 'other');
  const task = (await R.call('POST', '/tasks', { title: 'A task', repo })).body.task;
  const dev = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(task.owner.sessionId) }; } catch (e) { return null; } }, 'the Dev token');
  const file = (title, where = repo) => R.call('POST', '/tickets', { repo: where, title, body: 'Look at this.', priority: 'normal', kind: 'bug' }, dev);
  const first = await file('Door sensor misses the badge swipe');
  assert.strictEqual(first.status, 201, JSON.stringify(first.body));
  const noted = await file('Lobby plant needs water on Fridays');
  assert.deepStrictEqual([noted.status, noted.body.why, noted.body.notedOn], [200, 'same-task', first.body.ticket.id], 'positive: the worker passes the task and the ticket it filed');
  assert.strictEqual((await R.call('POST', '/tickets/' + first.body.ticket.id + '/move', { to: 'rejected' })).status, 200);
  const freed = await file('Lobby plant needs water on Fridays');
  assert.strictEqual(freed.status, 201, 'negative: the first ticket was rejected, so the task has none: ' + JSON.stringify(freed.body));
  const near = await file('Radio clips play too loud at high volume');
  assert.strictEqual(near.body.notedOn, freed.body.ticket.id, 'a second ticket from the task is a note on the one filed after the rejection');
  const manage = async (where) => {
    const s = (await R.call('POST', '/terminals', { cwd: where, role: 'manager' })).body;
    return H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the manager token');
  };
  const dup = async (where) => R.call('POST', '/tickets', { title: 'Lobby plant needs water on Fridays please', body: 'Look.', priority: 'normal', kind: 'bug' }, await manage(where));
  assert.strictEqual((await dup(repo)).body.why, 'close-match', 'positive: the same title in the same repo is a note');
  const elsewhere = await dup(other);
  assert.strictEqual(elsewhere.status, 201, 'negative: the same title in another repo is filed: ' + JSON.stringify(elsewhere.body));
});
