// The Jira key from the real relay/tickets.ts into a task's body (ticket 2258 part 2), with Jira as the ticket store: the id is the key, and a body with no key stays without one.
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { start } = require('./fake-jira.ts');

test('a ticket of the Jira store hands its key to the task, and a ticket that is not a key hands none', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-key-'));
  const f = await start({ clock: Date.parse('2099-01-01T00:00:00Z') });
  Object.assign(process.env, { RELAY_STATE_DIR: dir, RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', 'ticket-stores', 'jira.ts'), RELAY_JIRA_URL: f.url, RELAY_JIRA_PROJECT: 'p=B58', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, RELAY_TICKET_KEY: 'k' });
  try {
    const tickets = require('../tickets.ts');
    const body = (id) => tickets.taskBody('p', { id, title: 'T', body: 'b', notes: [], repo: '/r', base: 'main', createdAt: 'x' }, 'you');
    assert.strictEqual(body('B58-7').jiraKey, 'B58-7');
    assert.strictEqual(body('7').jiraKey, null);
    assert.strictEqual(body('b58-7').jiraKey, null);
  } finally { await f.close(); }
});
