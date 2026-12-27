// 1969 part 2, through a real relay: a ticket that holds (the person marked it hold, or a proposal waits for the person) has a row in the
// work table (relay/waits.ts) written with the hold and dropped when the hold ends, and an Update that waits for a quiet moment has a row
// until it is called off. The rows are read from waits.json in the relay's state folder. No sleep: each step waits for the state it names.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd, file, text, message) => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message);
};
const rowsOf = (home) => { try { return JSON.parse(fs.readFileSync(path.join(home, '.office-world', 'waits.json'), 'utf8')); } catch (e) { return {}; } };
const rowOf = (home, kind, id) => Object.values(rowsOf(home)).find((r: any) => r.item.kind === kind && r.item.id === id) as any;

test('a ticket marked hold, or with a proposal that waits for the person, has a row until the hold ends', async (t) => {
  const R = await relay({});
  t.after(R.stop);
  const repo = makeRepo(R.home);
  const id = (await R.call('POST', '/tickets', { title: 'Hold me', repo })).body.ticket.id;
  const other = (await R.call('POST', '/tickets', { title: 'Plain one', repo })).body.ticket.id;
  assert.strictEqual(rowOf(R.home, 'ticket', id), undefined, 'a ticket with no hold has no row');

  assert.strictEqual((await R.call('POST', '/tickets/' + id + '/edit', { mark: 'hold' })).status, 200);
  const marked = await until(() => rowOf(R.home, 'ticket', id), 'the row of the mark');
  assert.deepStrictEqual([marked.code, marked.owner, marked.state, marked.step], ['marked-hold', 'you', 'held', 4]);
  assert.ok(Date.parse(marked.lookAt) > Date.parse(marked.since));
  assert.strictEqual(rowOf(R.home, 'ticket', other), undefined, 'another ticket has none');

  assert.strictEqual((await R.call('POST', '/tickets/' + id + '/edit', { mark: null })).status, 200);
  assert.strictEqual(rowOf(R.home, 'ticket', id), undefined, 'clearing the mark drops the row');

  const proposed = await R.call('POST', '/tickets/' + id + '/propose', { action: 'close', why: 'Not needed.' });
  assert.strictEqual(proposed.status, 200, JSON.stringify(proposed.body));
  const open = rowOf(R.home, 'ticket', id);
  assert.deepStrictEqual([open.code, open.owner, open.step], ['proposal-open', 'you', 4]);
  assert.strictEqual((await R.call('POST', '/tickets/' + id + '/proposal', { decision: 'decline' })).status, 200);
  assert.strictEqual(rowOf(R.home, 'ticket', id), undefined, 'declining the proposal drops the row');
});

test('an Update that waits for a quiet moment has a row, and calling it off drops the row', async (t) => {
  const R0 = await relay({});
  const home = R0.home;
  await R0.kill();
  const src = makeRepo(home, 'src'), origin = path.join(home, 'relay-origin.git'), dir = path.join(home, 'relay-folder');
  commit(src, 'relay/x.js', '1\n', 'relay file');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  const repo = makeRepo(home);
  const R = await relay({ RELAY_UPDATE_DIR: dir }, home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const busy = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: busy.sessionId.slice(0, 12) });
  commit(src, 'relay/x.js', '2\n', 'relay change'); sh(src, 'push', '-q', 'origin', 'main');
  assert.strictEqual(rowOf(home, 'update', 'update'), undefined, 'no update, no row');
  assert.strictEqual((await R.call('POST', '/update', {})).status, 202);
  const row = await until(() => rowOf(home, 'update', 'update'), 'the row of the update that waits');
  assert.deepStrictEqual([row.code, row.owner, row.state, row.step], ['update-wait', 'relay', 'waiting', 1]);
  assert.ok(Date.parse(row.lookAt) > Date.parse(row.since));
  assert.strictEqual((await R.call('POST', '/update', { cancel: true })).status, 200);
  assert.strictEqual(rowOf(home, 'update', 'update'), undefined, 'called off, no row');
});
