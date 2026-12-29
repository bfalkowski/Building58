// 1779: tickets.holdByRelay puts the relay's own hold on a ticket: a proposal by "relay" with the evidence, a note, a history step and a
// jam by the relay. At Close and merge it also carries the proposal out. A ticket that has started, or already holds a proposal, is not held.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-hold-')));
Object.assign(process.env, { RELAY_STATE_DIR: home, RELAY_TICKETS_FILE: path.join(home, 'tickets.json'), RELAY_PM_TRUST: '2', RELAY_TICKET_STORE: 'local' });
const tickets = require('../tickets.ts');
const jams = require('../jams.ts');
const history = require('../ticket-history.ts');

const CH = 'room';
const file = async (title) => (await tickets.fileAsRelay(CH, { title, text: 'Words of ' + title + '.', priority: 'normal', kind: 'feature', repo: home, base: null }))[1].ticket;
const get = async (id) => (await tickets.listAll(CH)).find((t) => t.id === id);
const HOLD = { answer: 'not-needed', action: 'close', ids: [], why: 'Already on main: PR #5 merged.' };

test('at Hold and propose the ticket gets a proposal by the relay, a note, a history step and a jam, and stays in Ready', async () => {
  const t = await file('Held one');
  const out = await tickets.holdByRelay(CH, t, HOLD);
  assert.deepStrictEqual(out, { ok: true, did: 'proposed' });
  const now = await get(t.id);
  assert.deepStrictEqual([now.status, now.proposal.by, now.proposal.action, now.proposal.why], [t.status, 'relay', 'close', HOLD.why]);
  assert.ok(now.notes.some((n) => /relay checked this before the PM/.test(n.text)));
  assert.ok(history.view(CH, now, null).history.some((h) => h.stage === 'proposal' && h.by === 'relay'));
  assert.ok(jams.listOf(CH).some((j) => j.kind === 'pm-check-held' && j.ticket === t.id && j.by === 'the relay'));
});

test('a ticket that already holds a proposal, or no longer exists in Triage or Ready, is refused and left as it is', async () => {
  const t = await file('Twice');
  assert.strictEqual((await tickets.holdByRelay(CH, t, HOLD)).ok, true);
  assert.strictEqual((await tickets.holdByRelay(CH, t, HOLD)).ok, false, 'one proposal at a time');
  const u = await file('Names itself');
  assert.strictEqual((await tickets.holdByRelay(CH, u, { answer: 'duplicate', action: 'merge', ids: [u.id], why: 'x' })).ok, false, 'a ticket cannot go into itself');
  assert.strictEqual((await get(u.id)).proposal, undefined);
});

test('at Close and merge the relay carries the proposal out and says how to bring the ticket back', async (t) => {
  process.env.RELAY_PM_TRUST = '4';
  t.after(() => { process.env.RELAY_PM_TRUST = '2'; });
  const tk = await file('Closed one');
  assert.deepStrictEqual(await tickets.holdByRelay(CH, tk, HOLD), { ok: true, did: 'carried out' });
  const now = await get(tk.id);
  assert.deepStrictEqual([now.status, now.closedAs], ['rejected', 'closed']);
  assert.ok(now.notes.some((n) => /move it to Triage/.test(n.text)));
});

test('1840: at Close and merge a proposeOnly hold is only proposed, and a plain one is carried out', async (t) => {
  process.env.RELAY_PM_TRUST = '4';
  t.after(() => { process.env.RELAY_PM_TRUST = '2'; });
  const keep = await file('Kept one');
  const a = await file('Twin of a done ticket');
  const held = { answer: 'duplicate', action: 'merge', ids: [keep.id], why: 'x' };
  assert.deepStrictEqual(await tickets.holdByRelay(CH, a, { ...held, proposeOnly: true }), { ok: true, did: 'proposed' });
  assert.strictEqual((await get(a.id)).status, a.status);
  const b = await file('Twin of an open ticket');
  assert.deepStrictEqual(await tickets.holdByRelay(CH, b, held), { ok: true, did: 'carried out' });
});
