// The Postgres store (relay/store-postgres.ts) keeps the state in the database, so a state file in the state folder is only the backup
// from the import. A doc under docs/ and a script under relay/ must not name one as a place to read, and the tools that read tickets, tasks
// and checkouts ask the relay's API. This test finds the file names from the relay's own state.file calls, and fails on a doc or a
// script that names one. A line that gives a throwaway relay its own file (RELAY_..._FILE: path) reads nothing, and is left out. docs/postgres.md, the constitution and its history may name them, and so may a file that lists them.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import http from 'http';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const ROOT = path.join(import.meta.dirname, '..', '..');
const SKIP_DOCS = new Set(['docs/postgres.md', 'docs/constitution.md', 'docs/constitution-history.md']);
const NOT_STATE = new Set(['settings.json']);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function stateNames() {
  const names = new Set<string>();
  for (const f of fs.readdirSync(path.join(ROOT, 'relay')).filter((x) => x.endsWith('.ts'))) {
    for (const m of read('relay/' + f).matchAll(/state\.file\('([a-z0-9-]+\.jsonl?)'/g)) if (!NOT_STATE.has(m[1])) names.add(m[1]);
  }
  return [...names].filter((n) => n !== 'hook-queue.jsonl');
}
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir + '/' + e.name) : [dir + '/' + e.name]));
const mention = (text, names) => names.filter((n) => new RegExp('(^|[^a-z0-9-])' + n.replace('.', '\\.') + '(?![a-z0-9])').test(text));

test('a doc or a script that names a file the Postgres store no longer writes', async (t) => {
  const names = stateNames();

  await t.test('the list of state files is found', () => {
    for (const n of ['tasks.json', 'checkouts.json', 'waits.json', 'incidents.json', 'metrics.json']) assert.ok(names.includes(n), n);
    assert.ok(!names.includes('hook-queue.jsonl'));
  });

  await t.test('no doc under docs/ names one, apart from the Postgres doc and the constitution', () => {
    const bad: string[] = [];
    for (const f of walk('docs').filter((x) => x.endsWith('.md') && !SKIP_DOCS.has(x))) {
      const hit = mention(read(f), names);
      if (hit.length) bad.push(f + ': ' + hit.join(', '));
    }
    assert.deepStrictEqual(bad, []);
  });

  await t.test('no script under relay/ names one outside a state.file call, and the tickets file is not read either', () => {
    const bad: string[] = [];
    for (const f of fs.readdirSync(path.join(ROOT, 'relay')).filter((x) => x.endsWith('.ts'))) {
      const text = read('relay/' + f);
      if (f.endsWith('.d.ts')) continue;
      const code = text.split('\n').filter((l) => !l.startsWith('//') && !/RELAY_[A-Z_]+_FILE:/.test(l)).join('\n');
      const hit = mention(code.replace(/state\.file\('[^']+'/g, ''), [...names, 'tickets.json']);
      if (hit.length) bad.push(f + ': ' + hit.join(', '));
    }
    assert.deepStrictEqual(bad, []);
  });

  await t.test('the check refuses a doc line that names a state file and allows one that does not', () => {
    assert.deepStrictEqual(mention('Read `tasks.json` in the state folder.', names), ['tasks.json']);
    assert.deepStrictEqual(mention('Ask GET /channels/{channel}/tasks.', names), []);
    assert.deepStrictEqual(mention('see my-tasks.json.', names), []);
  });
});

test('move-tickets asks the relay for the tickets', async (t) => {
  const { fetchTickets } = require('../move-tickets.ts');
  const seen: any[] = [];
  const server = http.createServer((req, res) => { seen.push({ url: req.url, auth: req.headers.authorization }); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, tickets: [{ id: 'T-1', title: 'x' }] })); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + (server.address() as any).port + '/channels/office/tickets';
  assert.deepStrictEqual(await fetchTickets(url, 'k'.repeat(24)), [{ id: 'T-1', title: 'x' }]);
  assert.deepStrictEqual(seen, [{ url: '/channels/office/tickets', auth: 'Bearer ' + 'k'.repeat(24) }]);
  await assert.rejects(fetchTickets('http://127.0.0.1:1/channels/office/tickets', ''), /does not answer.*not from a state file/);
});
