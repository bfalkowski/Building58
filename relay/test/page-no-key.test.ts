// shared/key.js is the one page script that reads the relay key from the address: it keeps it in the
// page's storage and sends it as a header. The other page scripts in office/ and shared/ neither read
// key from the address nor send key=.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

const REPO = path.join(import.meta.dirname, '..', '..');
const scripts = ['office', 'shared'].flatMap((d) => fs.readdirSync(path.join(REPO, d)).filter((f) => f.endsWith('.js') && f !== 'key.js').map((f) => path.join(d, f)));

test('no page script reads key from the address or sends key=', () => {
  assert.ok(scripts.length > 20 && scripts.includes(path.join('shared', 'relay.js')), 'the check finds the page scripts');
  const found = scripts.filter((f) => /\bkey=|get\(['"]key['"]\)|searchParams/.test(fs.readFileSync(path.join(REPO, f), 'utf8')));
  assert.deepStrictEqual(found, [], 'these scripts still use key= or read key from the address');
});
