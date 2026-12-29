// A ticket id is the store's text. A Jira key (B58-123) works where a number and T-12 work: the tool reads it as a blocker, a PR
// title and a link; and an id that is not safe in a route or a branch name is refused, on filing and on start.
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { isTicketId, KEYED } from '../ticket-id.ts';
import * as openPlan from '../pr-open-plan.ts';

const run = promisify(execFile);
const CLI = path.join(import.meta.dirname, '..', 'ticket.ts');

test('isTicketId allows a number, T-12 and a Jira key, and refuses what a route or a branch name cannot hold', () => {
  for (const ok of ['1044', 'T-12', 'B58-123', 'OFFICE_9', 'a'.repeat(64)]) assert.strictEqual(isTicketId(ok), true, ok);
  for (const bad of ['', '-x', '..', 'B58/123', 'B58 123', 'B58-123\n', 'B58:123', 'B58~1', 'B58^1', 'B58?', 'B58*', 'B58[1]', 'B58\\1', 'B58.lock', 'é1', 'a'.repeat(65), 12, null, undefined]) assert.strictEqual(isTicketId(bad), false, String(bad));
});

test('KEYED finds the id at the start of a title in each style, and not a word', () => {
  const re = new RegExp('^(' + KEYED + '):');
  assert.deepStrictEqual(['1044: x', 'T-12: x', 'B58-123: x'].map((s) => re.exec(s)[1]), ['1044', 'T-12', 'B58-123']);
  assert.strictEqual(re.exec('fix: x'), null);
});

test('the PR the relay opens for a Jira key carries its Ticket line, and a bad id gets none', () => {
  const base = { pr: null, stopped: false, dev: 'gone', pushed: true, ahead: 1, tried: 0, bodyFile: 'Done.', commits: '', title: 'Work' };
  assert.strictEqual(openPlan.planOf({ ...base, ticket: 'B58-123' }).body, 'Done.\n\nTicket: #B58-123');
  assert.strictEqual(openPlan.planOf({ ...base, ticket: 'B58 123' }).body, 'Done.');
});

test('on a store with Jira keys, ticket.ts reads ids as blockers and refuses them written with spaces', async (t) => {
  const R = await H.relay({ RELAY_TICKET_STORE: path.join(import.meta.dirname, 'key-store.ts') });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const a = (await R.call('POST', '/tickets', { title: 'First', repo, body: 'Do it.' })).body.ticket.id;
  const b = (await R.call('POST', '/tickets', { title: 'Second', repo, body: 'Do it.' })).body.ticket.id;
  assert.deepStrictEqual([a, b], ['B58-123', 'B58-124']);
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: token };
  const create = async (args) => (await run(process.execPath, [CLI, 'create', ...args, '--priority', 'normal', '--kind', 'feature', '--body', 'Do it.'], { env, encoding: 'utf8' })).stdout;
  const out = await create(['--blocked-by', a + ',' + b, 'Waits', 'on', 'two']);
  const id = out.match(/Filed: (\S+) {2}Waits on two/)[1];
  assert.deepStrictEqual((await R.call('GET', '/tickets/' + id)).body.ticket.blockedBy, [a, b]);
  for (const ids of [[a, b], [a + ',', b]]) {
    let err = '';
    try { await create(['Spaced', '--blocked-by', ...ids]); } catch (e) { err = e.stderr; }
    assert.match(err, new RegExp('Write the ids after --blocked-by with commas and no spaces: --blocked-by ' + a + ',' + b + '\\.'), ids.join(' | '));
  }
  assert.ok(!(await R.call('GET', '/tickets')).body.tickets.some((x) => x.title.startsWith('Spaced')));
});

test('a store that gives an id unsafe in a route or a branch name is refused on filing and on start', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-badid-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'store.js');
  fs.writeFileSync(file, 'const m = require(' + JSON.stringify(path.join(import.meta.dirname, 'key-store.ts')) + ');\n'
    + 'exports.open = () => { const s = m.open(); const create = s.create; let n = 0; s.create = async (p, f) => { const t = await create(p, f); return n++ === 0 ? t : s.rename(p, t.id, "B58/../" + n); }; const at = new Date().toISOString(), odd = { id: "-x", title: "Odd", body: "x", status: "ready", priority: "normal", repo: ' + JSON.stringify(process.cwd()) + ', base: "main", createdBy: "you", approvedBy: "you", blockedBy: [], createdAt: at, updatedAt: at }; const list = s.list, get = s.get; s.list = async (p) => [odd, ...await list(p)]; s.get = async (p, id) => id === "-x" ? { ...odd } : get(p, id); return s; };\n');
  const R = await H.relay({ RELAY_TICKET_STORE: file });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const good = await R.call('POST', '/tickets', { title: 'Safe', repo, body: 'x' });
  assert.strictEqual(good.status, 201, JSON.stringify(good.body));
  const bad = await R.call('POST', '/tickets', { title: 'Unsafe', repo, body: 'x' });
  assert.strictEqual(bad.status, 502, JSON.stringify(bad.body));
  assert.strictEqual(bad.body.error, 'bad_id');
  const listed = (await R.call('GET', '/tickets')).body.tickets;
  assert.deepStrictEqual(listed.filter((x) => x.title === 'Unsafe').map((x) => x.status), ['rejected']);
  const start = await R.call('POST', '/tickets/-x/start', {});
  assert.strictEqual(start.status, 409, JSON.stringify(start.body));
  assert.strictEqual(start.body.error, 'bad_id');
  assert.strictEqual((await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === '-x').status, 'ready', 'it stays Ready, nothing started');
});
