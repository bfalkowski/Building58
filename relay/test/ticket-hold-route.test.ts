// Part 1 of ticket 2117, through a real relay: the person sets a hold with a reason and a date, the day shows one Needs you item,
// the PM clears a hold only after its date, and a container never starts.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, sessionToken } = require('./helpers.ts');

test('holds with a date, the PM clearing them, and containers', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const repo = makeRepo(home), at = '2026-01-01T00:00:00.000Z';
  const PAST = '2020-01-01', SOON = '2999-01-01', LATER = '2999-02-01';
  const mk = (id, extra?) => Object.assign({ id, title: 'T ' + id, body: '', priority: 'normal', repo, status: 'ready', createdBy: 'you', approvedBy: 'you', createdAt: at, updatedAt: at, blockedBy: [] }, extra);
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  fs.writeFileSync(path.join(home, '.office-world', 'tickets.json'), JSON.stringify({ t: { next: 9, tickets: [
    mk('T-1'), mk('T-2', { mark: 'hold', holdReason: 'waits on the release', holdUntil: PAST }), mk('T-3', { mark: 'hold', holdReason: 'later', holdUntil: SOON }), mk('T-4', { mark: 'hold' }), mk('T-5')
  ] } }));
  const R = await relay(null, home);
  t.after(R.stop);
  const get = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const edit = (id, body, who?) => R.call('POST', '/tickets/' + id + '/edit', body, who);
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM: an idea' })).body;
  const pmT = await until(() => { try { return { 'X-Office-Token': sessionToken(pm.sessionId) }; } catch (e) { return null; } }, 'the token');

  await t.test('the person sets a hold with a reason and a date, and a past date or a long reason is refused', async () => {
    assert.strictEqual((await edit('T-1', { mark: 'hold', holdReason: 'x', holdUntil: PAST })).status, 400);
    assert.strictEqual((await edit('T-1', { mark: 'hold', holdReason: 'x'.repeat(300) })).status, 400);
    assert.strictEqual((await get('T-1')).mark, undefined, 'a refused edit changes nothing');
    const r = await edit('T-1', { mark: 'hold', holdReason: 'waits on the release', holdUntil: SOON });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const now = await get('T-1');
    assert.deepStrictEqual([now.mark, now.holdReason, now.holdUntil], ['hold', 'waits on the release', SOON]);
    assert.match(now.heldBack, /On hold/);
    const bare = await edit('T-5', { mark: 'hold' });
    assert.strictEqual(bare.status, 200);
    assert.match((await get('T-5')).holdUntil, /^\d{4}-\d{2}-\d{2}$/, 'no date given: the relay fills one');
    assert.strictEqual((await edit('T-1', { holdUntil: LATER })).status, 200, 'a new date moves it');
    assert.strictEqual((await get('T-1')).holdUntil, LATER);
    assert.strictEqual((await edit('T-3', { priority: 'low' }, pmT)).status, 403, 'unchanged: the PM still cannot edit what is not its');
  });

  await t.test('only the held ticket whose day has come is on Needs you, once', async () => {
    const items = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'hold-look');
    assert.deepStrictEqual(items.map((i) => i.ticket), ['T-2']);
    assert.match(items[0].line, /waits on the release/);
  });

  await t.test('the PM clears a hold after its date with a reason, and not before it, nor one with no date', async () => {
    assert.strictEqual((await edit('T-3', { mark: null, why: 'gone' }, pmT)).status, 403, 'refuse: the date has not come');
    assert.strictEqual((await edit('T-4', { mark: null, why: 'gone' }, pmT)).status, 403, 'refuse: no date');
    assert.strictEqual((await edit('T-2', { mark: null }, pmT)).status, 400, 'refuse: no why');
    assert.strictEqual((await edit('T-2', { mark: null, priority: 'low', why: 'gone' }, pmT)).status, 403, 'refuse: more than the clear');
    assert.strictEqual((await get('T-2')).mark, 'hold');
    const r = await edit('T-2', { mark: null, why: 'the release shipped' }, pmT);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const now = await get('T-2');
    assert.strictEqual(now.mark, null);
    assert.strictEqual(now.holdUntil, null);
    assert.match(now.notes.at(-1).text, /the release shipped/);
    assert.deepStrictEqual((await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'hold-look'), []);
    assert.strictEqual((await edit('T-3', { mark: 'hold' }, pmT)).status, 403, 'the PM never sets a hold');
    assert.strictEqual((await edit('T-2', { mark: null, why: 'again' }, pmT)).body.unchanged, true, 'a second clear changes nothing');
  });

  await t.test('a container is marked by the person, is never startable, and the mark can be cleared', async () => {
    assert.strictEqual((await edit('T-4', { container: true }, pmT)).status, 403);
    assert.strictEqual((await edit('T-4', { container: 'yes' })).status, 400);
    assert.strictEqual((await edit('T-4', { container: true })).status, 200);
    const c = await get('T-4');
    assert.strictEqual(c.container, true);
    assert.match(c.heldBack, /container/);
    const start = await R.call('POST', '/tickets/T-4/start', {});
    assert.strictEqual(start.status, 409);
    assert.strictEqual((await edit('T-4', { container: false })).status, 200);
    assert.strictEqual((await get('T-4')).container, false);
  });
});

test('a failed note write leaves the hold in place, and the clear goes through once the note can be written', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const repo = makeRepo(home), at = '2026-01-01T00:00:00.000Z', flag = path.join(home, 'fail-note');
  const ticket = { id: 'T-1', title: 'T 1', body: '', priority: 'normal', repo, status: 'ready', createdBy: 'you', approvedBy: 'you', createdAt: at, updatedAt: at, blockedBy: [], mark: 'hold', holdReason: 'waits on the release', holdUntil: '2020-01-01' };
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  fs.writeFileSync(path.join(home, '.office-world', 'tickets.json'), JSON.stringify({ t: { next: 3, tickets: [ticket] } }));
  fs.writeFileSync(flag, '');
  const R = await relay({ RELAY_TICKET_STORE: path.join(import.meta.dirname, 'fail-note-store.ts'), FAIL_NOTE_FLAG: flag }, home);
  t.after(R.stop);
  const get = async () => (await R.call('GET', '/tickets/T-1')).body.ticket;
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM: an idea' })).body;
  const pmT = await until(() => { try { return { 'X-Office-Token': sessionToken(pm.sessionId) }; } catch (e) { return null; } }, 'the token');
  const clear = () => R.call('POST', '/tickets/T-1/edit', { mark: null, why: 'the release shipped' }, pmT);
  const failed = await clear();
  assert.ok(failed.status >= 500, 'the failed note is an error: ' + failed.status);
  const held = await get();
  assert.deepStrictEqual([held.mark, held.holdReason, held.holdUntil], ['hold', 'waits on the release', '2020-01-01'], 'no note, so the hold stays');
  assert.deepStrictEqual(held.notes || [], []);
  fs.rmSync(flag);
  assert.strictEqual((await clear()).status, 200);
  const cleared = await get();
  assert.strictEqual(cleared.mark, null);
  assert.match(cleared.notes.at(-1).text, /the release shipped/);
});
