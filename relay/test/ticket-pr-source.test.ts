// The PR a session files for, which the cap of 3 tickets a PR counts: a Dev's is its task's PR, a reviewer's is the PR it reads.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-pr-source-')));
Object.assign(process.env, { RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(home, 'ticket-history.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json') });
const task = (id, pr) => ({ id, title: 'Work', state: 'building', pr, repo: home, owner: { terminal: 't-' + id, sessionId: 'session-' + id }, history: [] });
fs.writeFileSync(process.env.RELAY_TASKS_FILE, JSON.stringify({ test: [task('aaaaaa', 'https://github.com/O/r/pull/9'), task('bbbbbb', null)] }));
const tickets = require('../tickets.ts');
require('../tasks.ts').begin({ log: () => {} });

test('a Dev\'s PR is its task\'s PR, in lower case', () => {
  assert.strictEqual(tickets.prOfAgent('test', { id: 't-aaaaaa', role: null }), 'https://github.com/o/r/pull/9');
});
test('a Dev whose task has no PR yet, or no task, files for no PR', () => {
  assert.strictEqual(tickets.prOfAgent('test', { id: 't-bbbbbb', role: null }), null);
  assert.strictEqual(tickets.prOfAgent('test', { id: 't-none', role: null }), null);
});
test('a reviewer files for the PR it reads, and the Lead, the PM and the manager for none', () => {
  assert.strictEqual(tickets.prOfAgent('test', { id: 't-r', role: 'reviewer', reviewOf: 'https://github.com/o/r/pull/10' }), 'https://github.com/o/r/pull/10');
  for (const agent of [{ id: 't-aaaaaa', lead: true }, { id: 't-aaaaaa', role: 'pm' }, { id: 't-aaaaaa', role: 'manager' }, null]) assert.strictEqual(tickets.prOfAgent('test', agent), null);
});
