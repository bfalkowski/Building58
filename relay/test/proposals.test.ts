// A session proposes a ticket instead of filing it (relay/proposals.ts): the proposal waits on a list in the state folder, across
// a restart, until the PM files it, adds it as a note on a ticket, or drops it, with a reason, and the proposing session is told.
// RELAY_PROPOSALS=1 turns it on, because the other relay tests have sessions file tickets themselves.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { EXAMPLE, NOTES, formOf } from '../ticket-form.ts';

const ON = { RELAY_PROPOSALS: '1' };
const WHY = 'Needed, and nothing on main does it.';
const MESSAGE = 'Proposed to the PM as P1; it will be filed, added to a ticket or dropped, with a reason.';

async function room(t, extra?, home?, existing?) {
  const R = await H.relay({ ...ON, ...(extra || {}) }, home);
  if (!home) t.after(R.stop);
  const repo = existing || H.makeRepo(R.home);
  const start = async (more?) => (await R.call('POST', '/terminals', { cwd: repo, ...more })).body;
  const tokenOf = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  return { R, repo, start, tokenOf };
}
const told = (R) => JSON.parse(fs.readFileSync(path.join(R.home, '.office-world', 'deliveries.json'), 'utf8')).t || [];

test('a Dev proposes: the proposal waits, nothing is filed, and only the PM reads and decides it', async (t) => {
  const { R, repo, start, tokenOf } = await room(t);
  const dev = await start(), workerT = await tokenOf(dev);
  const asked = { title: 'Radio clips at high volume', body: 'Clips peak.', repo, priority: 'normal', kind: 'bug' };
  const r = await R.call('POST', '/tickets', asked, workerT);
  assert.strictEqual(r.status, 202, JSON.stringify(r.body));
  assert.strictEqual(r.body.message, MESSAGE);
  assert.strictEqual(r.body.ticket, undefined);
  assert.deepStrictEqual((await R.call('GET', '/tickets')).body.tickets.map((x) => x.title), [], 'no ticket was filed');
  const again = await R.call('POST', '/tickets', asked, workerT);
  assert.deepStrictEqual([again.status, again.body.proposal.id, again.body.again], [202, 'P1', true], 'the same title again is the same proposal');
  const list = (await R.call('GET', '/proposals')).body.proposals;
  assert.deepStrictEqual(list.map((p) => [p.id, p.title, p.source, p.kind, p.priority]), [['P1', 'Radio clips at high volume', 'dev', 'bug', 'normal']]);
  assert.strictEqual((await R.call('GET', '/proposals', undefined, workerT)).status, 403, 'a Dev does not read the list');
  assert.strictEqual((await R.call('POST', '/proposals/P1', { decision: 'drop', why: WHY }, workerT)).status, 403, 'a Dev does not decide');
  assert.strictEqual((await R.call('POST', '/proposals/P1', { decision: 'drop', why: WHY })).status, 403, 'the person\'s key does not decide through this route');
  const mine = await R.call('POST', '/tickets', { title: 'The person files this', repo });
  assert.strictEqual(mine.status, 201, 'the person\'s own ticket is filed as before');
  const jam = await R.call('POST', '/tickets', { title: 'Main is red', body: 'x', repo, priority: 'high', kind: 'jam' }, workerT);
  assert.strictEqual(jam.status, 201, 'a jam is still filed at once, until the PM path for jams exists');
});

test('the PM files a proposal, in Ready for a listed kind and in Triage for the rest, and the proposer is told with the reason', async (t) => {
  const { R, repo, start, tokenOf } = await room(t);
  const dev = await start(), pm = await start({ role: 'pm', title: 'PM: proposals' });
  const workerT = await tokenOf(dev), pmT = await tokenOf(pm);
  await R.call('POST', '/settings', { values: { pmMayApprove: 'tests' } });
  const propose = (title, kind) => R.call('POST', '/tickets', { title, body: 'Body of ' + title, repo, priority: 'low', kind }, workerT);
  await propose('A tests ticket', 'tests');
  await propose('A docs ticket', 'docs');
  await propose('A feature ticket', 'feature');
  const decide = (id, body) => R.call('POST', '/proposals/' + id, body, pmT);
  assert.strictEqual((await decide('P1', { decision: 'file', why: WHY })).status, 400, 'file needs checked');
  assert.strictEqual((await decide('P1', { decision: 'file', checked: true })).status, 400, 'every decision needs a reason');
  assert.strictEqual((await decide('P1', { decision: 'maybe', why: WHY })).status, 400);
  const a = await decide('P1', { decision: 'file', why: WHY, checked: true, body: EXAMPLE });
  assert.strictEqual(a.status, 200, JSON.stringify(a.body));
  assert.deepStrictEqual([a.body.proposal.decided.outcome, a.body.proposal.decided.why], ['filed-ready', WHY]);
  const ready = (await R.call('GET', '/tickets/' + a.body.proposal.decided.ticket)).body.ticket;
  assert.deepStrictEqual([ready.title, ready.status, ready.approvedVia, ready.priority, ready.kind], ['A tests ticket', 'ready', 'PM', 'low', 'tests']);
  assert.match(ready.notes.map((n) => n.text).join('\n'), /Proposed by .* as P1, filed by the PM\. Why: Needed/);
  for (const id of ['P2', 'P3']) {
    const r = await decide(id, { decision: 'file', why: WHY, checked: true, body: EXAMPLE });
    assert.strictEqual(r.body.proposal.decided.outcome, 'filed-triage', id);
    assert.strictEqual((await R.call('GET', '/tickets/' + r.body.proposal.decided.ticket)).body.ticket.status, 'triage', id);
  }
  assert.deepStrictEqual((await R.call('GET', '/proposals')).body.proposals, [], 'nothing waits once decided');
  assert.strictEqual((await decide('P1', { decision: 'drop', why: WHY })).status, 409, 'decided once');
  assert.strictEqual((await decide('P9', { decision: 'drop', why: WHY })).status, 404);
  const mine = told(R).find((x) => x.key === 'proposal P1');
  assert.ok(mine, 'the proposing session has a message');
  assert.strictEqual(mine.terminal, dev.id);
  assert.match(mine.text, /Your proposal P1 "A tests ticket" was decided by the PM\. It was filed as T-\d+, in Ready\. Why: Needed/);
  assert.match(told(R).find((x) => x.key === 'proposal P2').text, /in Triage/);
});

test('the PM adds a proposal as a note on a ticket, or drops it, each with a reason, and a bad target leaves it waiting', async (t) => {
  const { R, repo, start, tokenOf } = await room(t);
  const dev = await start(), pm = await start({ role: 'pm', title: 'PM: proposals' });
  const workerT = await tokenOf(dev), pmT = await tokenOf(pm);
  const open = (await R.call('POST', '/tickets', { title: 'Already on the board', repo, body: 'Same work.' })).body.ticket;
  const propose = (title) => R.call('POST', '/tickets', { title, body: 'Details of ' + title, repo, priority: 'normal', kind: 'bug' }, workerT);
  await propose('Same work, said another way');
  await propose('Already done on main');
  await propose('Filed meanwhile');
  const meanwhile = (await R.call('POST', '/tickets', { title: 'Filed meanwhile', repo })).body.ticket;
  const same = await R.call('POST', '/tickets', { title: 'Already on the board', body: 'x', repo, priority: 'normal', kind: 'bug' }, workerT);
  assert.deepStrictEqual([same.status, same.body.duplicate], [200, true], 'a title an open ticket has is not proposed');
  const decide = (id, body) => R.call('POST', '/proposals/' + id, body, pmT);
  assert.strictEqual((await decide('P1', { decision: 'note', why: WHY })).status, 400, 'a note names its ticket');
  assert.strictEqual((await decide('P1', { decision: 'note', ticket: '99999', why: WHY })).status, 404);
  assert.strictEqual((await R.call('GET', '/proposals')).body.proposals.length, 3, 'a refused decision leaves the proposal waiting');
  const noted = await decide('P1', { decision: 'note', ticket: open.id, why: 'It is part of ' + open.id + '.' });
  assert.deepStrictEqual([noted.status, noted.body.proposal.decided.outcome, noted.body.proposal.decided.ticket], [200, 'noted', open.id]);
  const now = (await R.call('GET', '/tickets/' + open.id)).body.ticket;
  assert.deepStrictEqual([now.status, now.notes.length, now.body], [open.status, 1, 'Same work.'], 'a note does not change the ticket');
  assert.match(now.notes[0].text, /Proposed by .* as P1, and added here by the PM\. Why: It is part of .*Same work, said another way.*Details of Same work/s);
  const dropped = await decide('P2', { decision: 'drop', why: 'PR 400 put it on main.' });
  assert.deepStrictEqual([dropped.status, dropped.body.proposal.decided.outcome], [200, 'dropped']);
  const twin = await decide('P3', { decision: 'file', why: WHY, checked: true, body: EXAMPLE });
  assert.strictEqual(twin.status, 409, 'an open ticket has that title');
  assert.strictEqual(twin.body.ticket, meanwhile.id);
  assert.deepStrictEqual((await R.call('GET', '/proposals')).body.proposals.map((p) => p.id), ['P3'], 'it still waits');
  assert.match(told(R).find((x) => x.key === 'proposal P1').text, new RegExp('added as a note on ' + open.id + '\\. Why: It is part of'));
  assert.match(told(R).find((x) => x.key === 'proposal P2').text, /It was dropped\. Why: PR 400 put it on main\./);
});

test('a proposal waits across a restart of the relay, and the next PM decides it', async (t) => {
  const first = await room(t);
  const dev = await first.start(), workerT = await first.tokenOf(dev);
  const r = await first.R.call('POST', '/tickets', { title: 'Survives a restart', body: 'x', repo: first.repo, priority: 'normal', kind: 'tests' }, workerT);
  assert.strictEqual(r.status, 202);
  assert.ok(fs.existsSync(path.join(first.R.home, '.office-world', 'proposals.json')), 'the list is in the state folder');
  await first.R.kill();
  const again = await room(t, undefined, first.R.home, first.repo);
  t.after(async () => { await again.R.kill(); await first.R.stop(); });
  const waiting = (await again.R.call('GET', '/proposals')).body.proposals;
  assert.deepStrictEqual(waiting.map((p) => [p.id, p.title, p.source]), [['P1', 'Survives a restart', 'dev']]);
  const pm = await again.start({ role: 'pm', title: 'PM: after the restart' }), pmT = await again.tokenOf(pm);
  const done = await again.R.call('POST', '/proposals/P1', { decision: 'drop', why: 'Not wanted.' }, pmT);
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  const next = await again.R.call('POST', '/tickets', { title: 'After', body: 'x', repo: again.repo, priority: 'normal', kind: 'tests' }, await again.tokenOf(await again.start()));
  assert.strictEqual(next.body.proposal.id, 'P2', 'ids go on from the decided one');
  await again.R.kill();
  const third = await room(t, undefined, first.R.home, first.repo);
  t.after(third.R.kill);
  assert.deepStrictEqual((await third.R.call('GET', '/proposals')).body.proposals.map((p) => p.id), ['P2'], 'a decided proposal stays decided');
});

test('each proposal wakes the PM, and one past the limit is on Needs you until decided or its PR is merged', async (t) => {
  const { R, repo, start, tokenOf } = await room(t, { RELAY_PROPOSAL_LIMIT_MS: '1' });
  const dev = await start(), reviewer = await start({ role: 'reviewer', pr: 'https://github.com/o/r/pull/7', title: 'Review' }), pm = await start({ role: 'pm', title: 'PM: proposals' });
  const devT = await tokenOf(dev), reviewT = await tokenOf(reviewer), pmT = await tokenOf(pm);
  const wakes = async () => ((await R.call('GET', '/chat/office')).body.posts || []).filter((p) => /^@PM A session proposed/.test(p.text)).map((p) => p.text);
  const propose = (title, who) => R.call('POST', '/tickets', { title, body: 'Body.', repo, priority: 'low', kind: 'tests' }, who);
  await propose('No PR one', devT);
  await propose('No PR two', devT);
  await propose('Left out of the PR', reviewT);
  const all = await wakes();
  assert.strictEqual(all.length, 3, 'each proposal wakes the PM');
  assert.match(all[2], /P3, and the review of https:\/\/github\.com\/o\/r\/pull\/7 waits on it/);
  const late = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'proposal-late');
  const items = await H.until(async () => { const l = await late(); return l.length === 3 ? l : null; }, 'three late items');
  assert.ok(items.some((i) => i.pr === 'https://github.com/o/r/pull/7' && /P3 /.test(i.line)), 'one names the proposal and the PR');
  assert.strictEqual((await R.call('POST', '/proposals/P3', { decision: 'drop', why: WHY }, pmT)).status, 200);
  const left = await late();
  assert.deepStrictEqual(left.map((i) => /P\d/.exec(i.line)[0]).sort(), ['P1', 'P2'], 'a decided proposal leaves Needs you');
});

test('a one-paragraph proposal is not filed as it is: the PM is told to rewrite it, and the filed ticket has the parts', async (t) => {
  const { R, repo, start, tokenOf } = await room(t);
  const dev = await start(), pm = await start({ role: 'pm', title: 'PM: form' });
  const workerT = await tokenOf(dev), pmT = await tokenOf(pm);
  await R.call('POST', '/tickets', { title: 'Hold reviewer starts', body: 'Low-load mode holds reviewers in relay/tasks.ts (990 follow-up).', repo, priority: 'low', kind: 'tests' }, workerT);
  const decide = (body) => R.call('POST', '/proposals/P1', { decision: 'file', why: WHY, checked: true, ...body }, pmT);
  const refused = await decide({});
  assert.deepStrictEqual([refused.status, refused.body.error, refused.body.lacking.length], [400, 'needs_form', 6]);
  assert.match(refused.body.message, /rewrite its body into that form/);
  assert.match(refused.body.message, /^## Acceptance criteria$/m);
  assert.deepStrictEqual((await R.call('GET', '/tickets')).body.tickets, [], 'nothing was filed');
  const part = (await decide({ body: '## Why\nx\n\n## What to build\ny' }));
  assert.deepStrictEqual([part.status, part.body.lacking], [400, ['Acceptance criteria', 'How to verify', 'Blocked by', 'Out of scope']], 'a body with some parts is refused too');
  assert.strictEqual((await R.call('GET', '/proposals')).body.proposals.length, 1, 'it still waits');
  const rewritten = EXAMPLE + '\n\n## ' + NOTES + '\nrelay/tasks.ts (990 follow-up)';
  const ok = await decide({ body: rewritten });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  const ticket = (await R.call('GET', '/tickets/' + ok.body.proposal.decided.ticket)).body.ticket;
  assert.strictEqual(ticket.body, rewritten);
  assert.ok(formOf(ticket.body).ok);
});

