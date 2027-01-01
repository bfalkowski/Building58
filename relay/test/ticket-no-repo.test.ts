// A ticket with no repo shows why nothing starts it (heldBack on the Board), and the person sets its repo with the edit route
// (a session's token gets 403). Once it has a repo, it starts.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, sessionToken } = require('./helpers.ts');

test('a ticket with no repo says so, and the person sets the repo', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const repo = makeRepo(home), at = '2026-12-30T00:00:00.000Z';
  const mk = (id, extra?) => Object.assign({ id, title: 'T ' + id, body: 'Words.', priority: 'normal', status: 'ready', createdBy: 'you', approvedBy: 'you', createdAt: at, updatedAt: at, blockedBy: [] }, extra);
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  fs.writeFileSync(path.join(home, '.office-world', 'tickets.json'), JSON.stringify({ t: { next: 8, tickets: [mk('T-1'), mk('T-2', { repo }), mk('T-3', { status: 'triage', approvedBy: 'none' }), mk('T-4', { status: 'done' }), mk('T-5', { base: 'gone' }), mk('T-6', { title: 'Twin', repo }), mk('T-7', { title: 'Twin' })] } }));
  require('child_process').execFileSync('git', ['branch', 'only-here'], { cwd: repo });
  const R = await relay(null, home);
  t.after(R.stop);
  const byId = async (id) => (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === id);
  const WHY = 'This ticket has no repo, so nothing can start it.';

  await t.test('the Board shows the reason for a ticket with no repo, and none for one with a repo', async () => {
    assert.strictEqual((await byId('T-1')).heldBack, WHY);
    assert.strictEqual((await byId('T-3')).heldBack, WHY);
    assert.strictEqual((await byId('T-2')).heldBack, null);
    assert.strictEqual((await byId('T-4')).heldBack, null, 'a done ticket needs no reason');
  });
  await t.test('a session gets 403 and the repo stays empty', async () => {
    const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/tickets/T-1/edit', { repo }, token)).status, 403);
    assert.ok(!(await byId('T-1')).repo);
  });
  await t.test('the person refuses a folder that is no repo, and refuses a done ticket', async () => {
    const bad = await R.call('POST', '/tickets/T-1/edit', { repo: path.join(home, 'nowhere') }); assert.strictEqual(bad.status, 400, JSON.stringify(bad.body));
    assert.strictEqual((await R.call('POST', '/tickets/T-1/edit', { repo: 5 })).status, 400);
    assert.strictEqual((await R.call('POST', '/tickets/T-4/edit', { repo })).status, 409);
    assert.ok(!(await byId('T-1')).repo);
  });
  await t.test('a base the new repo lacks is refused, and one it has is allowed', async () => {
    assert.strictEqual((await R.call('POST', '/tickets/T-5/edit', { repo })).status, 400);
    assert.strictEqual((await R.call('POST', '/tickets/T-5/edit', { repo, base: 'only-here' })).status, 200);
  });
  await t.test('a repo that already holds a ticket with that title is refused as a duplicate', async () => {
    assert.strictEqual((await R.call('POST', '/tickets/T-7/edit', { repo })).status, 409);
    assert.ok(!(await byId('T-7')).repo);
  });
  await t.test('the person sets the repo, the reason goes, and the ticket starts', async () => {
    const r = await R.call('POST', '/tickets/T-1/edit', { repo });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.edited, ['repo']);
    assert.strictEqual(r.body.ticket.repo, repo);
    assert.strictEqual(r.body.ticket.heldBack, null);
    assert.strictEqual((await R.call('POST', '/tickets/T-1/start', {})).status, 200);
  });
});
