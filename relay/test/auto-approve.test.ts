// Approve Triage tickets by itself (relay/auto-approve.ts, setting autopilotApproveTriage, default on). Through a real relay:
// with Autopilot on and the setting on, a Triage ticket from the PM goes to Ready, approved as the person approves it with
// approvedVia auto, and Autopilot says so once. Setting off, Autopilot off, a pause, a hold, a standing ticket, a ticket
// that names a protected thing, and a ticket sent back after it was approved by itself all stay in Triage. The GitHub
// cases (a stranger's issue stays, the owner's goes) are in the pure refusal() at the end.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as H from './helpers.ts';
import { createRequire } from 'node:module';
import { refusal, eligible } from '../auto-approve.ts';

const require = createRequire(import.meta.url);
const github = require('../ticket-stores/github.ts');

const BODY = 'What to build: a plain job.\nAcceptance criteria: it works.\nBlocked by: none\nOut of scope: the rest.';
const NOBODY = { logins: [], standing: [] };

test('Autopilot approves Triage tickets by itself, and each rule has a case it refuses', async (t) => {
  const R = await H.relay({ RELAY_AUTOPILOT_TICK_MS: '200' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM: an idea' })).body;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(pm.sessionId) }; } catch (e) { return null; } }, 'the PM token');
  const file = async (title, extra?) => { const r = await R.call('POST', '/tickets', { title, priority: 'normal', kind: 'bug', body: BODY, ...extra }, token); assert.ok(r.body.ok, JSON.stringify(r.body)); return r.body.ticket && r.body.ticket.id; };
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const setting = (on) => R.call('POST', '/settings', { values: { autopilotApproveTriage: on } });
  const says = async () => (await ap()).notes.map((n) => n.text).filter((x) => /by itself/.test(x));

  const plain = await file('A plain bug');
  const held = await file('A held bug');
  const standing = await file('Follow-ups');
  const names = await file('A bug in the settings page');
  const feature = await file('A feature', { kind: 'feature' });
  assert.strictEqual((await R.call('POST', '/tickets/' + held + '/edit', { mark: 'hold' })).status, 200);

  await t.test('the setting is on by default and GET /autopilot answers it', async () => {
    const s = (await R.call('GET', '/settings')).body.settings.find((x) => x.name === 'autopilotApproveTriage');
    assert.deepStrictEqual([s.value, s.def, s.kind, s.group], [true, true, 'bool', 'Autopilot']);
    assert.strictEqual((await ap()).approveTriage, true);
  });

  await t.test('Autopilot off: the ticket stays in Triage', async () => {
    await H.sleep(600);
    assert.strictEqual((await ticket(plain)).status, 'triage');
    assert.deepStrictEqual(await says(), []);
  });

  await t.test('the setting off, Autopilot on: it stays in Triage', async () => {
    assert.strictEqual((await setting(false)).status, 200);
    assert.strictEqual((await ap()).approveTriage, false);
    await R.call('POST', '/autopilot', { on: true });
    await H.sleep(800);
    assert.strictEqual((await ticket(plain)).status, 'triage');
    assert.deepStrictEqual(await says(), []);
  });

  await t.test('a pause: it stays in Triage', async () => {
    assert.strictEqual((await R.call('POST', '/pause', { now: true })).status, 200);
    assert.strictEqual((await setting(true)).status, 200);
    await H.sleep(800);
    assert.strictEqual((await ticket(plain)).status, 'triage');
    assert.strictEqual((await R.call('POST', '/resume', {})).status, 200);
  });

  await t.test('setting on, Autopilot on, not paused: the PM ticket goes to Ready, approved by itself, said once', async () => {
    await H.until(async () => (await ticket(plain)).approvedVia === 'auto', 'the approval');
    const now = await ticket(plain);
    assert.deepStrictEqual([now.approvedBy, now.approved, now.approvedVia], ['you', true, 'auto']);
    assert.ok(['ready', 'started'].includes(now.status));
    assert.ok(now.history.some((h) => h.stage === 'approved' && h.by === 'Autopilot'));
    await H.sleep(800);
    assert.deepStrictEqual(await says(), ['Approved ' + plain + ' by itself (the setting Approve Triage tickets is on).']);
  });

  await t.test('a hold, a standing ticket, a ticket that names settings and a feature stay in Triage', async () => {
    for (const id of [held, standing, names, feature]) assert.strictEqual((await ticket(id)).status, 'triage', id);
  });

  await t.test('a ticket the person sends back to Triage is not approved by itself a second time', async () => {
    assert.strictEqual((await R.call('POST', '/tickets/' + plain + '/move', { to: 'rejected' })).status, 200);
    const back = await R.call('POST', '/tickets/' + plain + '/move', { to: 'triage' });
    assert.strictEqual(back.status, 200, JSON.stringify(back.body));
    await H.sleep(800);
    const now = await ticket(plain);
    assert.deepStrictEqual([now.status, now.approvedVia], ['triage', null]);
    assert.strictEqual((await says()).length, 1);
  });
});

test('refusal(): a stranger\'s GitHub issue stays, the owner\'s and the App\'s go, and every other rule has a refused case', () => {
  const t = (extra?) => Object.assign({ id: '9', title: 'A job', body: 'Do it.', status: 'triage', kind: 'bug', createdBy: 'PM' }, extra);
  const logins = { logins: ['Acme', 'room-app[bot]'], standing: [] };
  assert.match(refusal(t({ createdBy: 'stranger on GitHub' }), logins), /not the owner of the repo or the App/);
  assert.match(refusal(t({ createdBy: 'GitHub' }), logins), /no login/);
  assert.strictEqual(refusal(t({ createdBy: 'acme on GitHub' }), logins), null, 'the owner, in any case');
  assert.strictEqual(refusal(t({ createdBy: 'room-app[bot] on GitHub' }), logins), null, 'the App');
  assert.strictEqual(refusal(t({ createdBy: 'you' }), logins), null);
  assert.strictEqual(refusal(t(), NOBODY), null);
  assert.match(refusal(t({ mark: 'hold' }), NOBODY), /on hold/);
  assert.match(refusal(t({ title: 'Hand checks' }), { logins: [], standing: [/^hand checks?$/i] }), /standing/);
  assert.match(refusal(t({ proposal: { action: 'close' } }), NOBODY), /proposal/);
  assert.match(refusal(t({ status: 'ready' }), NOBODY), /not in Triage/);
  assert.match(refusal(t({ autoApprovedAt: '2026-12-26' }), NOBODY), /sent back/);
  assert.match(refusal(t({ body: 'Edit CLAUDE.md' }), NOBODY), /CLAUDE\.md/);
  assert.match(refusal(t({ createdBy: 'Manager' }), NOBODY), /manager/);
  assert.deepStrictEqual(eligible([t({ id: 'a', priority: 'low' }), t({ id: 'b', priority: 'high' }), t({ id: 'c', mark: 'hold' })], NOBODY).map((x) => x.id), ['b', 'a']);
});

test('through a real relay: a follow-up part waits in Triage while its blocker is open, is approved once it is set aside, and the idle line names the rule for one a rule leaves out', async (t) => {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await H.relay({ RELAY_AUTOPILOT_TICK_MS: '200', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(() => H.removeDir(gh));
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM: an idea' })).body;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(pm.sessionId) }; } catch (e) { return null; } }, 'the PM token');
  const file = async (title, extra?) => { const r = await R.call('POST', '/tickets', { title, priority: 'normal', kind: 'bug', body: BODY, ...extra }, token); assert.ok(r.body.ok, JSON.stringify(r.body)); return r.body.ticket.id; };
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  assert.strictEqual((await R.call('POST', '/settings', { values: { autopilotApproveTriage: true } })).status, 200);
  const open = await file('A blocker still open');
  assert.strictEqual((await R.call('POST', '/tickets/' + open + '/edit', { mark: 'hold' })).status, 200);
  const dropped = await file('A blocker to set aside');
  assert.strictEqual((await R.call('POST', '/tickets/' + dropped + '/move', { to: 'rejected' })).status, 200);
  const waits = await file('Job part 2: the rest', { blockedBy: [open] });
  const named = await file('Other part 2: the settings', { blockedBy: [dropped], body: BODY + '\nChange the settings page.' });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await H.until(async () => /Left in Triage, not approved by itself: .*names settings/.test((await R.call('GET', '/autopilot')).body.idle || ''), 'the idle line');
  assert.match((await R.call('GET', '/autopilot')).body.idle, new RegExp(named));
  assert.strictEqual((await ticket(waits)).status, 'triage', 'its blocker is open');
  assert.strictEqual((await ticket(named)).status, 'triage');
  assert.strictEqual((await R.call('POST', '/tickets/' + open + '/move', { to: 'rejected' })).status, 200);
  await H.until(async () => (await ticket(waits)).approvedVia === 'auto', 'the approval of the part whose blocker is set aside');
  assert.strictEqual((await R.call('POST', '/autopilot', { on: false })).status, 200);
  for (const task of (await R.call('GET', '/tasks')).body.tasks) await R.call('POST', '/tasks/' + task.id + '/move', { to: 'done' });
});

test('an owner\'s GitHub issue labelled kind:feature stays in Triage, and one labelled kind:bug is approved', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'office-auto-gh-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  process.env.FAKE_GITHUB_DIR = d;
  const s = github.open({ repo: 'p=o/r', gh: path.join(import.meta.dirname, 'fake-github.ts'), cacheMs: 0, folder: '/home/repo', keyFile: path.join(d, 'key') });
  await s.create('p', { title: 'Ours', body: '', status: 'ready', priority: 'normal', blockedBy: [] });
  const file = path.join(d, 'state.json'), state = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [number, kind] of [[2, 'feature'], [3, 'bug']] as [number, string][]) state['o/r'].issues.push({ number, id: 9000 + number, title: 'Filed ' + kind, body: BODY, state: 'open', labels: ['office:triage', 'kind:' + kind], user: { login: 'acme' }, blockedBy: [], created_at: 'x', updated_at: 'x' });
  fs.writeFileSync(file, JSON.stringify(state));
  const logins = { logins: ['Acme'], standing: [] };
  assert.match(refusal(await s.get('p', '2'), logins), /The person approves every ticket of kind feature/);
  assert.strictEqual(refusal(await s.get('p', '3'), logins), null);
});
