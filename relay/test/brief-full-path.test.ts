// Ticket 2385: with the session sandbox on, only bun|node <relay folder>/ticket.ts by full path runs outside it.
// A brief a session reads must name the tool by full path, never a relative relay/ticket.ts.
import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import fs from 'node:fs';
import { pageScript } from '../page-script.ts';

const { readBlock } = pageScript('reviews.js');
const CLI = path.join(import.meta.dirname, '..', 'ticket.ts');
const TICKET = { id: 'T-1', title: 't', body: 'x'.repeat(5000) };

test('the reviewer read block names ticket.ts by the full path it is given, and no relative one', () => {
  const block = readBlock({ ticket: TICKET, head: 'a'.repeat(40), limit: 100, cli: CLI });
  assert.ok(block.includes('bun ' + CLI + ' show T-1'));
  assert.ok(!/bun relay\/ticket\.ts/.test(block));
});
test('a session-facing message in pause.ts names ticket.ts by full path', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'pause.ts'), 'utf8');
  const strings = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.ok(!/bun relay\/ticket\.ts/.test(strings));
});
test('checkouts.ts passes the full path to readBlock', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'checkouts.ts'), 'utf8');
  assert.ok((src.match(/cli: TICKET_CLI/g) || []).length === 2);
});
