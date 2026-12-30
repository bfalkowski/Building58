// A failure while an epic is made leaves nothing: the base already written goes back, the branch is gone, and no epic is kept (relay/epics.ts make).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'epic-undo-')));
process.env.RELAY_STATE_DIR = path.join(home, 'state');
for (const k of ['RELAY_TICKET_MIRROR', 'RELAY_TICKET_REPO', 'RELAY_STORE', 'RELAY_TICKET_FOLDER', 'RELAY_JIRA_URL', 'RELAY_JIRA_USER', 'RELAY_JIRA_TOKEN']) delete process.env[k];
process.env.RELAY_TICKET_STORE = 'local';
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const repo = path.join(home, 'repo');
fs.mkdirSync(repo);
sh(repo, 'init', '-q', '-b', 'main');
fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
sh(repo, 'add', '.');
sh(repo, 'commit', '-qm', 'first');
const tickets = await import('../tickets.ts');
const epics = await import('../epics.ts');
const store = await import('../epic-store.ts');

const file = async (title) => (await tickets.fileAsRelay('c', { title, text: 'Do it.', priority: 'normal', kind: 'feature', repo, base: 'main' }))[1].ticket.id;
const baseOf = async (id) => (await tickets.listAll('c')).find((t) => t.id === id).base;

test('a step that fails on the second ticket puts the first base back, deletes the branch and keeps no epic', async () => {
  const a = await file('First part'), b = await file('Second part');
  let calls = 0;
  const failing = (channel, id, base) => { if (++calls === 2) throw new Error('the store refused'); return tickets.setBase(channel, id, base); };
  const [status, out] = await epics.make('c', { name: 'Pair', tickets: [a, b] }, failing);
  assert.deepStrictEqual([status, out.error], [500, 'epic_failed']);
  assert.strictEqual(calls, 2);
  assert.strictEqual(await baseOf(a), 'main', 'the first base is back');
  assert.strictEqual(sh(repo, 'branch', '--list', 'epic/*'), '', 'no branch is left');
  assert.deepStrictEqual(store.listOf('c'), [], 'no epic is kept');
  const [again] = await epics.make('c', { name: 'Pair', tickets: [a, b] });
  assert.strictEqual(again, 201, 'and the same epic can be made after it');
  assert.strictEqual(await baseOf(a), 'epic/E1-pair');
});
