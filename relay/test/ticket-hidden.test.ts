// A ticket's title and body lose zero-width characters and direction marks when filed or edited, so a brief shows what a person reads.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo } = require('./helpers.js');

test('hidden characters are taken out of a filed or edited ticket', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const repo = makeRepo(home);
  const R = await relay(null, home);
  t.after(R.stop);
  const made = await R.call('POST', '/tickets', { title: 'Fix​ the‮ bug', body: 'Do​ this‮\nnext⁦ line', repo });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const filed = (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === made.body.ticket.id);
  assert.strictEqual(filed.title, 'Fix the bug');
  assert.strictEqual(filed.body, 'Do this\nnext line');
  const edited = await R.call('POST', '/tickets/' + filed.id + '/edit', { title: 'New‏ title', body: 'a‮b' });
  assert.strictEqual(edited.status, 200, JSON.stringify(edited.body));
  const now = (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === filed.id);
  assert.strictEqual(now.title, 'New title');
  assert.strictEqual(now.body, 'ab');
});
