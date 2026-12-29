// 2197 part 1 left out: startByAssignee's busy guard, with the real relay/tickets.ts and relay/tasks.ts (no stub): a ticket a task holds is not
// started by assignment, and a free one is. Also the Board shows approvedVia assignee as a plain approval.
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { start } = require('./fake-jira.ts');

test('a ticket a task holds is not started by assignment; a free one is, and the Board shows the approval', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-busy-'));
  const f = await start({ clock: Date.parse('2099-01-01T00:00:00Z') });
  Object.assign(process.env, { RELAY_STATE_DIR: dir, RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', 'ticket-stores', 'jira.ts'), RELAY_JIRA_URL: f.url, RELAY_JIRA_PROJECT: 'p=B58', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, RELAY_TICKET_KEY: 'k', RELAY_JIRA_ROOM_USER: 'acct-room' });
  try {
    const jira = require('../ticket-stores/jira.ts');
    const direct = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
    const file = (title) => direct.create('p', { title, body: 'Do it.', status: 'triage', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
    const held = await file('Held by a task'), free = await file('Free');
    fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ p: [{ id: 't1', title: 'Held', ticket: held.id, ticketAt: held.createdAt, state: 'building', created: '2099-01-01T00:00:00.000Z', history: [] }] }));
    const tickets = require('../tickets.ts');
    assert.deepStrictEqual(await tickets.startByAssignee('p'), []);
    f.assign(held.id, 'acct-room', 'acct-boss');
    f.assign(free.id, 'acct-room', 'acct-boss');
    assert.deepStrictEqual(await tickets.startByAssignee('p'), [free.id]);
    assert.deepStrictEqual(await tickets.startByAssignee('p'), []);
    const got = await Promise.all([held, free].map((t) => direct.get('p', t.id)));
    assert.deepStrictEqual(got.map((t) => t.status), ['triage', 'ready']);
    assert.strictEqual((await tickets.listAll('p')).find((t) => t.id === free.id).approvedVia, 'assignee');
  } finally { await f.close(); }
});
