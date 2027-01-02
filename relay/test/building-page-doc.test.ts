// docs/manual/building-page.md must list the keys relay/building-state.ts sends, and name no real domain but building58.ai and example.com.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { FIELDS } from '../building-state.ts';

const REPO = path.join(import.meta.dirname, '..', '..');
const DOC = fs.readFileSync(path.join(REPO, 'docs', 'manual', 'building-page.md'), 'utf8');
const rows = DOC.split('\n').filter((l) => /^\| `[a-z]+` \|/.test(l)).map((l) => l.split('`')[1]);

test('the field table lists the keys the sender sends, in order', () => {
  assert.deepStrictEqual(rows, FIELDS);
  assert.notDeepStrictEqual(rows.slice(1), FIELDS);
});

test('the page names no domain but building58.ai and example.com', () => {
  const hosts = [...DOC.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]);
  assert.ok(hosts.length > 0);
  for (const h of hosts) assert.ok(/(^|\.)(building58\.ai|example\.com)$/.test(h), 'domain ' + h);
});

test('the page says the three ways to turn it off and that words never leave', () => {
  assert.match(DOC, /never leave/);
  assert.match(DOC, /401/);
  assert.match(DOC, /Turn \*\*Send state to the building page\*\* off/);
});
