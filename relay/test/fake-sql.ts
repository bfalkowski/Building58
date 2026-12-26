// A small stand-in for a Postgres server, for relay/test/store-postgres.test.ts: it understands only the statements
// relay/store-postgres.ts sends, keeps its tables in memory, and gives a transaction its own copy that is dropped when it throws.
// failNext(n) makes the next n transactions fail at their end, as a lost connection would, after their statements ran.
// DDL is part of the transaction: a rolled back transaction takes its unique index with it. lostReply(n) makes the next n transactions commit and then fail, as a lost reply would. A jsonb value with a \u0000 is refused as Postgres refuses it (SQLSTATE 22P05).
// Part 3 (ticket 1527) runs them against a real server.
import type { Db, Run } from '../store-postgres.ts';

type Tables = { tables: Map<string, { kind: 'state' | 'log'; rows: any[]; indexed?: boolean }>; meta: Map<string, string>; files: Map<string, { tbl: string; kind: string }> };
const copy = (t: Tables): Tables => ({
  tables: new Map([...t.tables].map(([k, v]) => [k, { kind: v.kind, indexed: v.indexed, rows: v.rows.map((r) => ({ ...r })) }])),
  meta: new Map(t.meta), files: new Map([...t.files].map(([k, v]) => [k, { ...v }]))
});

function statement(t: Tables, text: string, p: any[]): any[] {
  let m;
  if (/^CREATE TABLE IF NOT EXISTS state_(meta|files)/.test(text)) return [];
  if ((m = text.match(/^CREATE TABLE IF NOT EXISTS (\w+) \((id int|n bigserial)/))) { if (!t.tables.has(m[1])) t.tables.set(m[1], { kind: m[2] === 'id int' ? 'state' : 'log', rows: [] }); return []; }
  if (text.startsWith('SELECT pg_advisory_xact_lock')) return [];
  if (text.startsWith('SELECT value FROM state_meta')) return t.meta.has(p[0]) ? [{ value: t.meta.get(p[0]) }] : [];
  if (text.startsWith('INSERT INTO state_meta')) { t.meta.set(p[0], p[1]); return []; }
  if (text.startsWith('SELECT key, tbl, kind FROM state_files')) return [...t.files].map(([key, v]) => ({ key, ...v }));
  if (text.startsWith('INSERT INTO state_files')) { if (!t.files.has(p[0])) t.files.set(p[0], { tbl: p[1], kind: p[2] }); return []; }
  if ((m = text.match(/^SELECT format, body FROM (\w+) WHERE id = 1/))) return t.tables.get(m[1]).rows.map((r) => ({ format: r.format, body: r.body }));
  if ((m = text.match(/^INSERT INTO (\w+) \(id, format, record, body\)/))) {
    JSON.parse(p[1]);
    if (p[1].includes('\\u0000')) throw Object.assign(new Error('unsupported Unicode escape sequence'), { code: 'ERR_POSTGRES_SERVER_ERROR', errno: '22P05' });
    t.tables.get(m[1]).rows = [{ id: 1, format: p[0], record: JSON.parse(p[1]), body: p[2] }];
    return [];
  }
  if ((m = text.match(/^SELECT line FROM (\w+) ORDER BY n/))) return t.tables.get(m[1]).rows.map((r) => ({ line: r.line }));
  if ((m = text.match(/^DELETE FROM (\w+)$/))) { t.tables.get(m[1]).rows = []; return []; }
  if (text.startsWith('ALTER TABLE ')) return [];
  if ((m = text.match(/^CREATE UNIQUE INDEX IF NOT EXISTS \w+ ON (\w+) \(op\)/))) { t.tables.get(m[1]).indexed = true; return []; }
  if ((m = text.match(/^INSERT INTO (\w+) \(line, op\) VALUES \(\$1, \$2\) ON CONFLICT \(op\) DO NOTHING/))) {
    if (p[0].includes('\u0000')) throw Object.assign(new Error('invalid byte sequence for encoding UTF8: 0x00'), { code: 'ERR_POSTGRES_SERVER_ERROR', errno: '22021' });
    if (!t.tables.get(m[1]).indexed) throw new Error('there is no unique or exclusion constraint matching the ON CONFLICT specification');
    const rows = t.tables.get(m[1]).rows;
    if (!rows.some((r) => r.op === p[1])) rows.push({ n: rows.length + 1, line: p[0], op: p[1] });
    return [];
  }
  if ((m = text.match(/^INSERT INTO (\w+) \(line\)/))) { const rows = t.tables.get(m[1]).rows; rows.push({ n: rows.length + 1, line: p[0] }); return []; }
  throw new Error('fake sql does not know: ' + text);
}

function open(shared?: Tables) {
  const committed: Tables = shared || { tables: new Map(), meta: new Map(), files: new Map() };
  const state = { failures: 0, lost: 0, transactions: 0, statements: [] as string[] };
  const db: Db = {
    async run(text, params = []) { state.statements.push(text); return statement(committed, text, params); },
    async tx(fn) {
      await Promise.resolve();
      state.transactions++;
      const work = copy(committed);
      const run: Run = async (text, params = []) => { state.statements.push(text); return statement(work, text, params); };
      await fn(run);
      if (state.failures > 0) { state.failures--; throw new Error('connection lost'); }
      Object.assign(committed, work);
      if (state.lost > 0) { state.lost--; throw new Error('reply lost'); }
    },
    async close() {}
  };
  return { db, state, data: committed, failNext: (n = 1) => { state.failures = n; }, lostReply: (n = 1) => { state.lost = n; } };
}
export { open };
export type { Tables };
