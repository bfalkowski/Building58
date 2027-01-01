// When a later failed commit adds a note and when it files a ticket, and when a refused filing is tried again
// (relay/rollback-ticket.ts). The ticket store and the chat are stubbed.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

test('a later failed commit adds a note while the ticket is open and files a new one once it is closed; a refused filing waits', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  process.env.RELAY_ROLLBACK_TICKETS_FILE = path.join(home, 'rollback-tickets.json');
  process.env.RELAY_STATE_DIR = home;
  const tickets = require('./fake-module.ts').swappable('tickets.ts'), tasks = require('./fake-module.ts').swappable('tasks.ts'), { fake } = require('./fake-module.ts');
  const saved = { listAll: tickets.listAll, fileAsRelay: tickets.fileAsRelay, noteAsRelay: tickets.noteAsRelay, mainCheckout: tasks.mainCheckout, defaultBranch: tasks.defaultBranch };
  t.after(() => { Object.assign(tickets, saved); fake('chat.ts', {}); Object.assign(tasks, { mainCheckout: saved.mainCheckout, defaultBranch: saved.defaultBranch }); delete process.env.RELAY_ROLLBACK_TICKETS_FILE; delete process.env.RELAY_STATE_DIR; fs.rmSync(home, { recursive: true, force: true }); });
  const { look, RETRY_MS } = require('../rollback-ticket.ts');
  const status = {}, filed = [], notes = [];
  let refuse = true, failNote = true;
  Object.assign(tickets, {
    listAll: async () => Object.entries(status).map(([id, s]) => ({ id, status: s })),
    fileAsRelay: async (channel, made) => { filed.push(made); if (refuse) return [429, { message: 'Triage is full' }]; const id = 'T-' + filed.length; status[id] = 'triage'; return [201, { ticket: { id } }]; },
    noteAsRelay: async (channel, id, text) => { if (failNote) { failNote = false; throw new Error('the store was away'); } notes.push({ id, text }); return {}; }
  });
  fake('chat.ts', { channels: () => ['room'], announce() {} });
  Object.assign(tasks, { mainCheckout: async () => '/nowhere', defaultBranch: async () => 'main' });
  const start = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const later = (ms) => t.mock.timers.tick(ms);
  const back = (failed, at, tries = 2) => ({ failed, running: 'good', why: 'it stopped', log: [], at, tries });
  const console_error = console.error; console.error = () => {}; t.after(() => { console.error = console_error; });

  await look('/nowhere', back('c1', '2026-01-01T00:00:00Z', 1));
  assert.strictEqual(filed.length, 0, 'one rollback files nothing, since Update tries the commit once more');
  await look('/nowhere', back('c1', '2026-01-01T00:00:01Z'));
  assert.strictEqual(filed.length, 1, 'tried once at the limit');
  await look('/nowhere', back('c1', '2026-01-01T00:00:01Z'));
  assert.strictEqual(filed.length, 1, 'a refused filing is not tried again at once');
  later(RETRY_MS + 1); refuse = false;
  await look('/nowhere', back('c1', '2026-01-01T00:00:01Z'));
  assert.strictEqual(filed.length, 2, 'it is tried again after RETRY_MS');
  assert.strictEqual(filed[1].kind, 'jam');
  assert.strictEqual(filed[1].priority, 'high');
  assert.ok(!filed[1].triage, 'a jam ticket is not left in Triage');
  assert.strictEqual(status['T-2'], 'triage');

  await look('/nowhere', back('c2', '2026-01-01T00:01:00Z'));
  assert.strictEqual(filed.length, 2, 'main is still broken, so no new ticket');
  assert.strictEqual(notes.length, 0, 'the note was not filed, since the store threw');
  later(RETRY_MS + 1);
  await look('/nowhere', back('c2', '2026-01-01T00:01:00Z'));
  assert.strictEqual(notes.length, 1, 'a note that failed is tried again, not lost');
  assert.match(notes[0].text, /now from c2/);
  assert.strictEqual(notes[0].id, 'T-2');

  status['T-2'] = 'done';
  await look('/nowhere', back('c3', '2026-01-01T00:02:00Z', 1));
  assert.strictEqual(filed.length, 2, 'control: one rollback on c3 files nothing');
  await look('/nowhere', back('c3', '2026-01-01T00:02:30Z'));
  assert.strictEqual(filed.length, 3, 'the earlier ticket is done, so a second failure of c3 files a new ticket');
  assert.match(filed[2].title, /c3/);
});
