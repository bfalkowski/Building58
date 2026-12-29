// The Jira key from the real relay/tickets.ts into a task's body while Jira is the mirror (ticket 2258 part 2): the key Jira gave the ticket, and none before the mirror made it.
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { start } = require('./fake-jira.ts');

test('with Jira as the mirror the task gets the mirror id as its key, and none while the mirror has not made the issue', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-key-mirror-'));
  const f = await start({ clock: Date.parse('2099-01-01T00:00:00Z') });
  Object.assign(process.env, { RELAY_STATE_DIR: dir, RELAY_TICKET_MIRROR: 'jira', RELAY_TICKET_COMPARE: 'off', RELAY_JIRA_URL: f.url, RELAY_JIRA_PROJECT: 'p=B58', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, RELAY_TICKET_KEY: 'k' });
  try {
    const tickets = require('../tickets.ts');
    const body = (id) => tickets.taskBody('p', { id, title: 'T', body: 'b', notes: [], repo: '/r', base: 'main', createdAt: 'x' }, 'you');
    assert.strictEqual(body('999').jiraKey, null, 'not in the mirror yet');
    const id = 'mirror-test';
    tickets.mirror.mirrorId = (c, i) => (i === id ? 'B58-7' : null);
    assert.strictEqual(body(id).jiraKey, 'B58-7');
    assert.strictEqual(body('other').jiraKey, null);
  } finally { await f.close(); }
});
