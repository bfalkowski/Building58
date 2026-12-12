// A ticket's kind goes with its start into the task, which is what makes a fix ticket start with tdd (ticket 1272).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.js');

const env = (dir) => ({ RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', GH_CMD: path.join(import.meta.dirname, 'fake-github.js'), FAKE_GITHUB_DIR: dir, RELAY_TICKET_CACHE_MS: '0' });
const tasksOf = (R) => Object.values<any>(JSON.parse(fs.readFileSync(path.join(R.home, '.office-world', 'tasks.json'), 'utf8'))).flat();

for (const kind of ['bug', 'docs']) {
  test('starting a ' + kind + ' ticket gives its kind to the new task', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const R = await H.relay(env(dir));
    t.after(R.stop);
    const repo = H.makeRepo(R.home);
    const made = await R.call('POST', '/tickets', { title: 'A ' + kind + ' ticket', repo, body: 'Do it.', kind });
    assert.ok(made.status < 300, JSON.stringify(made.body));
    const go = await R.call('POST', '/tickets/' + made.body.ticket.id + '/start', {});
    assert.strictEqual(go.status, 200, JSON.stringify(go.body));
    assert.deepStrictEqual(tasksOf(R).map((x) => x.kind), [kind]);
  });
}
