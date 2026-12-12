// The manager's weekly retro (relay/manager-retro.ts, relay/manager-retro-plan.ts): the timer starts one retro, at most 3
// proposals become tickets in Triage with a Moves line, a duplicate becomes a note, and the open follow-ups are sorted.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.js');
const plan = require('../manager-retro-plan.ts');

const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const DAY = 24 * 3600 * 1000;
const t = (id, title, status, ageDays, extra?) => Object.assign({ id, title, status, body: '', notes: [], createdAt: new Date(NOW - ageDays * DAY).toISOString(), updatedAt: new Date(NOW - ageDays * DAY).toISOString() }, extra);
const prop = (title, moves) => ({ title, body: 'Why it matters.\n' + (moves ? 'Moves: ' + moves : '') });

test('a retro is due when none started, or a week has passed since the last', () => {
  assert.strictEqual(plan.due(0, NOW), true);
  assert.strictEqual(plan.due(NOW - 6 * DAY, NOW), false);
  assert.strictEqual(plan.due(NOW - 7 * DAY, NOW), true);
});

test('at most 3 proposals are filed, each needs a Moves line that names an Improving number', () => {
  const out = plan.plan({ now: NOW, tickets: [], proposals: [prop('Lint rule for sleeps in tests', 'Review rounds per PR'), prop('Check the manual links in CI', 'fixNowPerPr'), prop('Name flaky tests in the PR', 'Review rounds per PR'), prop('Test the hook timeout', 'Times main went red'), prop('Shorter briefs', 'Merged on the first try'), prop('Nothing measured', ''), prop('Wrong number', 'Happiness')] });
  assert.deepStrictEqual(out.file.map((f) => f.title), ['Lint rule for sleeps in tests', 'Check the manual links in CI', 'Name flaky tests in the PR']);
  assert.strictEqual(out.file.length, 3);
  assert.deepStrictEqual(out.over.map((o) => o.title), ['Test the hook timeout', 'Shorter briefs']);
  assert.deepStrictEqual(out.refused.map((r) => r.title), ['Nothing measured', 'Wrong number']);
  for (const f of out.file) assert.match(f.body, /^Moves: .+$/m);
});

test('a proposal that an open ticket, or one done in the last 30 days, holds is a note, and does not count toward the 3', () => {
  const tickets = [t('7', 'Lint rule for sleeps in tests', 'ready', 3), t('8', 'Check manual links in CI', 'done', 20), t('9', 'Shorter briefs for Devs', 'done', 40), t('10', 'Name flaky tests', 'rejected', 2)];
  const out = plan.plan({ now: NOW, tickets, proposals: [prop('Lint rule for sleeps in tests', 'Review rounds per PR'), prop('Check the manual links in CI', 'Review rounds per PR'), prop('Shorter briefs for Devs', 'Review rounds per PR'), prop('Name flaky tests', 'Review rounds per PR'), prop('Cap the retry loop', 'Times main went red'), prop('Pin the node version', 'Times main went red'), prop('Time the hook', 'Times main went red')] });
  assert.deepStrictEqual(out.notes.map((n) => n.ticket), ['7', '8']);
  assert.deepStrictEqual(out.file.map((f) => f.title), ['Shorter briefs for Devs', 'Name flaky tests', 'Cap the retry loop']);
  assert.deepStrictEqual(out.over.map((o) => o.title), ['Pin the node version', 'Time the hook']);
});

test('the follow-ups: one that can mislead is its own ticket, two in a file are merged, an old one nobody asked for is ready to close', () => {
  const list = [
    t('1', 'Follow-ups of PR 10', 'triage', 15, { body: '- [ ] Rename a variable in relay/a.js' }),
    t('2', 'Follow-ups of PR 11', 'triage', 3, { body: '- [ ] Add a test in relay/b.js' }),
    t('3', 'Follow-ups of PR 12', 'triage', 4, { body: '- [ ] Shows a cost of $0 for an unpriced model in relay/c.js' }),
    t('4', 'Follow-ups of PR 13', 'triage', 5, { body: '- [ ] Tidy relay/d.js' }),
    t('5', 'Follow-ups of PR 14', 'triage', 2, { body: '- [ ] Tidy relay/d.js again' }),
    t('6', 'Follow-ups of PR 15', 'triage', 20, { body: '- [ ] Rename in relay/e.js', notes: [{ role: null, text: 'Keep this.' }] }),
    t('7', 'Follow-ups of PR 16', 'started', 30, { body: '- [ ] x' }),
    t('8', 'Not a follow-up', 'triage', 30, { body: 'x' })
  ];
  const out = plan.followUps({ tickets: list, now: NOW });
  assert.deepStrictEqual(out.close.map((x) => x.ticket), ['1'], 'the 15-day-old one');
  assert.deepStrictEqual(out.keep.map((x) => x.ticket), ['2', '6'], 'the 3-day-old one, and the one the person noted');
  assert.deepStrictEqual(out.merge, [{ ticket: '5', into: '4', area: 'relay/d.js' }]);
  assert.deepStrictEqual(out.promote.map((x) => x.ticket), ['3']);
  assert.deepStrictEqual(plan.followUps({ tickets: list, now: NOW, handled: { 1: 'x', 3: 'x' } }).close, [], 'each follow-up is handled once');
});

test('an earlier change is kept when its number is better, and no change when it is not', () => {
  const measures = [{ key: 'roundsPerPr', name: 'Review rounds per PR', better: 'down', now: 1.4 }, { key: 'merged', name: 'Tickets merged', better: 'up', now: 5 }];
  const past = [{ ticket: '1', measure: 'roundsPerPr', was: 2, status: 'done' }, { ticket: '2', measure: 'merged', was: 5, status: 'done' }, { ticket: '3', measure: 'merged', was: 1, status: 'triage' }, { ticket: '4', measure: 'merged', was: 1, status: 'done', outcome: 'kept' }];
  assert.deepStrictEqual(plan.outcomes(past, measures).map((r) => [r.ticket, r.outcome]), [['1', 'kept'], ['2', 'no change']]);
});

test('the weekly timer starts one retro, files at most 3 tickets in Triage with a Moves line, and a duplicate becomes a note', async (tt) => {
  const R = await H.relay({ RELAY_MANAGER_WATCH_SECONDS: '1' });
  tt.after(R.stop);
  const repo = H.makeRepo(R.home);
  const make = async (title, body) => (await R.call('POST', '/tickets', { title, body, repo })).body.ticket;
  const existing = await make('Lint rule for sleeps in tests', 'Already asked for.');
  const bad = await make('Follow-ups of PR 21', '- [ ] Shows a cost of $0 for an unpriced model in relay/cost.js');
  const one = await make('Follow-ups of PR 22', '- [ ] Tidy relay/same.js');
  const two = await make('Follow-ups of PR 23', '- [ ] Tidy relay/same.js too');
  const s = (await R.call('POST', '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
  const seen = () => R.call('GET', '/manager').then((r) => r.body);
  await H.until(async () => (await seen()).retro.runs >= 1, 'the retro to start');
  const looks = (await seen()).looks;
  await H.until(async () => (await seen()).looks >= looks + 3, 'three more looks');
  assert.strictEqual((await seen()).retro.runs, 1, 'the timer starts one retro, not one for each look');
  assert.strictEqual((await R.call('POST', '/manager/retro', {})).status, 409, 'a retro that just started is not started again');

  const all = async () => (await R.call('GET', '/tickets')).body.tickets;
  const before = (await all()).length;
  const proposals = ['One', 'Two', 'Three', 'Four'].map((w, i) => ({ title: 'Check ' + w + ' ' + ['alpha', 'bravo', 'charlie', 'delta'][i] + ' in CI', body: 'Why.\nMoves: Review rounds per PR' }));
  proposals.push({ title: 'Lint rule for sleeps in tests', body: 'Again.\nMoves: Review rounds per PR' }, { title: 'No number named', body: 'Why.' });
  const out = await R.call('POST', '/manager/retro', { proposals }, token);
  assert.strictEqual(out.status, 200);
  assert.strictEqual(out.body.filed.length, 3, 'at most 3');
  assert.strictEqual(out.body.over, 1);
  assert.deepStrictEqual(out.body.noted, [existing.id]);
  assert.strictEqual(out.body.refused.length, 1);
  const second = await R.call('POST', '/manager/retro', { proposals: [{ title: 'Check Five echo in CI', body: 'Moves: Review rounds per PR' }] }, token);
  assert.strictEqual(second.status, 409, 'the cap is for the retro, so a second post is refused');
  assert.strictEqual(second.body.error, 'already_posted');
  const after = await all();
  const filed = after.filter((x) => out.body.filed.includes(x.id));
  assert.ok(filed.every((x) => x.status === 'triage' && /^Moves: Review rounds per PR$/m.test(x.body) && x.labels.includes('manager')));
  assert.strictEqual(after.length - before, 3, 'no fourth ticket, and none for the duplicate');
  const notes = (await R.call('GET', '/tickets/' + existing.id)).body.ticket.notes;
  assert.match(notes[0].text, /proposed this again/);
  assert.strictEqual(notes[0].by, 'Manager');

  assert.match((await R.call('GET', '/tickets/' + bad.id)).body.ticket.notes.map((n) => n.text).join(' '), /made ticket \S+ of the line that can mislead/);
  assert.ok(after.some((x) => /^Fix what can mislead: .*\$0/.test(x.title)), 'the follow-up that can mislead is a ticket of its own');
  assert.match((await R.call('GET', '/tickets/' + one.id)).body.ticket.notes.concat((await R.call('GET', '/tickets/' + two.id)).body.ticket.notes).map((n) => n.text).join(' '), /same file \(relay\/same\.js\)/);
  const post = (await R.call('GET', '/chat/office')).body.posts.map((p) => p.text).filter((x) => /^Weekly retro/.test(x));
  assert.strictEqual(post.length, 1, 'one note for the retro');
  assert.match(post[0], /Follow-ups of PRs\. Kept: .*Merged into another: \S+ into \S+\..*Made a ticket of their own: \S+\./);
  assert.match(post[0], /Looked at: review findings/);
  assert.match(post[0], /Proposed \(in Triage/);
  assert.match(post[0], /Earlier retros: no change to report yet/);
});

test('a person with the relay key starts a retro, and without a manager session it says so', async (tt) => {
  const R = await H.relay({ RELAY_MANAGER_WATCH_SECONDS: '' });
  tt.after(R.stop);
  const none = await R.call('POST', '/manager/retro', {});
  assert.strictEqual(none.status, 409);
  assert.match(none.body.message, /no manager session/);
  assert.strictEqual((await R.call('POST', '/manager/retro', { proposals: [] })).status, 409, 'proposals from the person are a start, not a post');
});

test('the manager\'s token has nothing to post before a retro started', async (tt) => {
  const R = await H.relay({ RELAY_MANAGER_WATCH_SECONDS: '' });
  tt.after(R.stop);
  const repo = H.makeRepo(R.home);
  const s = (await R.call('POST', '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
  const early = await R.call('POST', '/manager/retro', { proposals: [] }, token);
  assert.strictEqual(early.status, 409);
  assert.strictEqual(early.body.error, 'no_retro');
});

test('the retro prompt runs ticket.ts with bun, never node', () => {
  const text = require('../manager-retro.ts').promptText({ numbers: [], problems: [] }, 'weekly', true);
  assert.match(text, /bun ticket\.ts manager \(stalls\), bun ticket\.ts jams 7d and bun ticket\.ts metrics 7d/);
  assert.match(text, /Post them with bun ticket\.ts manager retro --body -/);
  assert.match(text, /run bun ticket\.ts manager retro --none/);
  assert.doesNotMatch(text, /\bnode ticket\.ts/);
});
