// The PM may approve the kinds the person lists (relay/pm-approve.ts, article 5): it moves a ticket of a listed kind from
// Triage to Ready with the person's approval, marked approvedVia PM. Every other case is 403, and the person sends it back.
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { refusal } from '../pm-approve.ts';
import { sortBrief } from '../pm-check-brief.ts';

const WHY = 'The test flakes one run in ten and blocks merges.';

test('the PM approves only listed kinds, only in Triage, and never the never-list', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async (extra?) => (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
  const tokenOf = (s) => H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  const worker = await start(), pm = await start({ role: 'pm', title: 'PM: an idea' });
  const workerT = await tokenOf(worker), pmT = await tokenOf(pm);
  const list = (value) => R.call('POST', '/settings', { values: { pmMayApprove: value } });
  const file = async (title, kind, body?) => (await R.call('POST', '/tickets', { title, repo, priority: 'normal', kind, body }, workerT)).body.ticket.id;
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const approve = (id, body?, who = pmT) => R.call('POST', '/tickets/' + id + '/pm-approve', body === undefined ? { why: WHY, checked: true } : body, who);
  const ids: Record<string, string> = {};
  ids.tests = await file('A tests ticket', 'tests');
  ids.bug = await file('A bug ticket', 'bug');
  ids.feature = await file('A feature ticket', 'feature');
  ids.docs = await file('A docs ticket', 'docs');
  ids.names = await file('A tests ticket that names a file', 'tests', 'Change CLAUDE.md so it says more.');
  ids.trust = await file('A bug in how trust is read', 'bug');
  ids.keys = await file('A tests ticket about keys', 'tests');

  await t.test('the setting is empty by default, and the PM gets 403 for a listed kind with it empty', async () => {
    const s = (await R.call('GET', '/settings')).body.settings.find((x) => x.name === 'pmMayApprove');
    assert.deepStrictEqual([s.value, s.def, s.kind], ['', '', 'text']);
    const r = await approve(ids.tests);
    assert.strictEqual(r.status, 403);
    assert.match(r.body.message, /not let the PM approve any kind/);
    assert.strictEqual((await ticket(ids.tests)).status, 'triage');
  });

  await t.test('the setting takes kinds, and refuses a word that is not one', async () => {
    assert.strictEqual((await list('tests, bug; jam')).status, 400);
    assert.strictEqual((await list(5)).status, 400);
    assert.strictEqual((await list('tests, bug, jam')).status, 200);
  });

  await t.test('the PM approves a tests ticket: Ready, approved as the person approves, a note, and the Board says the PM', async () => {
    const r = await approve(ids.tests);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const now = await ticket(ids.tests);
    assert.deepStrictEqual([now.status, now.approvedBy, now.approved, now.approvedVia], ['ready', 'you', true, 'PM']);
    assert.match(now.notes.at(-1).text, /Approved by the PM, kind tests\. Why it is needed: The test flakes/);
    assert.match(now.notes.at(-1).text, /not already done on .*not a duplicate, not part of another ticket/);
    assert.strictEqual(now.notes.at(-1).role, 'pm');
    assert.ok(now.history.some((h) => h.stage === 'approved' && h.by === 'PM'));
    assert.strictEqual((await approve(ids.tests)).status, 403, 'a second approval of a Ready ticket');
  });

  await t.test('the PM gets 403 for a feature ticket, an unlisted kind, a ticket that names CLAUDE.md or trust, and a manager proposal', async () => {
    for (const id of [ids.feature, ids.docs, ids.names]) {
      const r = await approve(id);
      assert.strictEqual(r.status, 403, id);
      assert.strictEqual((await ticket(id)).status, 'triage', id);
    }
    assert.match((await approve(ids.names)).body.message, /names CLAUDE\.md/);
    await list('tests, bug, jam, feature');
    assert.match((await approve(ids.feature)).body.message, /every ticket of kind feature/);
    await list('tests, bug, jam');
    for (const id of [ids.trust, ids.keys]) assert.strictEqual((await approve(id)).status, 403, id);
    assert.strictEqual((await ticket(ids.trust)).approvedVia, null);
  });

  await t.test('the PM gets 403 for a ticket that is done, rejected or parked, and 400 without a reason or the checks', async () => {
    const done = await file('A done tests ticket', 'tests'), gone = await file('A rejected tests ticket', 'tests'), ok = await file('A tests ticket to check', 'tests');
    await R.call('POST', '/tickets/' + done + '/move', { to: 'done', pr: 'https://github.com/o/r/pull/7' });
    await R.call('POST', '/tickets/' + gone + '/move', { to: 'rejected' });
    for (const id of [done, gone]) assert.strictEqual((await approve(id)).status, 403, id);
    assert.strictEqual((await approve(ok, { why: '', checked: true })).status, 400);
    assert.strictEqual((await approve(ok, { why: WHY })).status, 400);
    assert.strictEqual((await approve(ok, { why: WHY, checked: 'yes' })).status, 400);
    assert.strictEqual((await ticket(ok)).status, 'triage');
  });

  await t.test('a worker and the person get no approval through this route', async () => {
    const id = await file('A tests ticket for a worker', 'tests');
    assert.ok([401, 403].includes((await approve(id, undefined, workerT)).status));
    assert.strictEqual((await R.call('POST', '/tickets/' + id + '/pm-approve', { why: WHY, checked: true })).status, 403, 'the person\'s key');
    assert.strictEqual((await ticket(id)).status, 'triage');
  });

  await t.test('the person sends it back to Triage, the PM mark goes, and a new approval is the person\'s', async () => {
    assert.strictEqual((await R.call('POST', '/tickets/' + ids.tests + '/move', { to: 'triage' })).status, 409, 'a Ready ticket goes back through Rejected, as it does today');
    assert.strictEqual((await R.call('POST', '/tickets/' + ids.tests + '/move', { to: 'rejected' })).status, 200);
    assert.strictEqual((await ticket(ids.tests)).approvedVia, null);
    let r = await R.call('POST', '/tickets/' + ids.tests + '/move', { to: 'triage' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual([r.body.ticket.status, r.body.ticket.approvedVia], ['triage', null]);
    r = await R.call('POST', '/tickets/' + ids.tests + '/move', { to: 'ready' });
    assert.deepStrictEqual([r.body.ticket.approved, r.body.ticket.approvedVia], [true, null]);
  });

  await t.test('editing the text of a PM-approved ticket takes the approval back with its mark', async () => {
    const id = ids.bug;
    assert.strictEqual((await approve(id)).status, 200);
    const r = await R.call('POST', '/tickets/' + id + '/edit', { body: 'New words.' }, pmT);
    assert.strictEqual(r.status, 200);
    const now = await ticket(id);
    assert.deepStrictEqual([now.approved, now.approvedVia], [false, null]);
  });

  await t.test('the PM gets 403 for a ticket an agent edited the text of, and approves one it did not edit', async () => {
    const named = await file('A tests ticket that names a file to edit', 'tests', 'Change CLAUDE.md so it says more.');
    assert.strictEqual((await approve(named)).status, 403);
    assert.strictEqual((await R.call('POST', '/tickets/' + named + '/edit', { body: 'Change the notes so they say more.' }, pmT)).status, 200);
    const r = await approve(named);
    assert.strictEqual(r.status, 403, JSON.stringify(r.body));
    assert.match(r.body.message, /edited/);
    assert.strictEqual((await ticket(named)).status, 'triage');
    const title = await file('A tests ticket with a plain title', 'tests');
    assert.strictEqual((await R.call('POST', '/tickets/' + title + '/edit', { title: 'A tests ticket with another title' }, pmT)).status, 200);
    assert.strictEqual((await approve(title)).status, 403, 'a title edit');
    const mine = await file('A tests ticket the person edits', 'tests');
    assert.strictEqual((await R.call('POST', '/tickets/' + mine + '/edit', { body: 'The person wrote this.' })).status, 200);
    assert.strictEqual((await approve(mine)).status, 200, 'a ticket the person edited, control');
  });

  await t.test('ticket.ts pm-approve works for the PM', async () => {
    const id = await file('A tests ticket for the command', 'tests');
    const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: pmT['X-Office-Token'] };
    const run = async (...args) => (await promisify(execFile)(process.execPath, [path.join(H.ROOT, 'relay', 'ticket.ts'), ...args], { env, encoding: 'utf8' })).stdout;
    await assert.rejects(run('pm-approve', id, '--why', WHY), /--checked/);
    assert.match(await run('pm-approve', id, '--why', WHY, '--checked'), new RegExp('^Approved by the PM: ' + id));
    assert.strictEqual((await ticket(id)).approvedVia, 'PM');
  });
});

test('refusal keeps the never-list whatever the list says', () => {
  const t = (over?) => Object.assign({ id: '1', status: 'triage', kind: 'tests', title: 'Flaky test', body: 'It fails.', createdBy: 'Worker' }, over);
  const all = ['tests', 'bug', 'jam', 'feature'];
  assert.strictEqual(refusal(t(), all), null);
  assert.match(refusal(t(), []), /not let the PM approve any kind/);
  assert.match(refusal(t({ kind: 'docs' }), all), /not let the PM approve kind docs/);
  assert.match(refusal(t({ kind: null }), all), /no kind/);
  assert.match(refusal(t({ kind: 'feature' }), all), /kind feature/);
  assert.match(refusal(t({ createdBy: 'Manager' }), all), /manager proposal/);
  assert.match(refusal(t({ labels: ['manager'] }), all), /manager proposal/);
  assert.match(refusal(t({ proposal: { action: 'close' } }), all), /proposal/);
  assert.match(refusal(t({ textEditedByAgent: true }), all), /edited/);
  for (const [field, text] of [['body', 'Edit docs/constitution.md'], ['body', 'Edit CLAUDE.md'], ['title', 'Change .github/workflows/ci.yml'], ['body', 'The settings page'], ['body', 'trust ladder'], ['body', 'a permission'], ['body', 'a leaked key'], ['title', 'Edit CLAUDE.MD']]) {
    assert.match(refusal(t({ [field]: text }), all), /names/, text);
  }
  for (const status of ['ready', 'started', 'done', 'rejected', 'parked']) assert.match(refusal(t({ status }), all), /only a ticket in Triage/, status);
});

test('the sort brief names the pm-approve command only when kinds are listed', () => {
  const quiet = sortBrief({ all: [], rung: 4, cli: 'c' });
  assert.doesNotMatch(quiet, /pm-approve/);
  const told = sortBrief({ all: [], rung: 4, cli: 'c', mayApprove: ['tests', 'bug'] });
  assert.match(told, /kind tests, bug, and only those: bun c pm-approve ID --why .* --checked/);
  assert.match(told, /Never approve a ticket of kind feature/);
});
