// The Postgres store (ticket 1526, part 2 of 1384): a Store (relay/store.ts) that keeps the state in PostgreSQL. It runs on Bun only,
// through Bun's own SQL client (Bun.SQL), so no package is added. relay/store-start.ts chooses it at start (state.ts says how to switch).
// Tables: one table for each state file (s_<name>_<hash>): one row, the record as jsonb, the exact JSON text it was saved as (body, so key
// order is kept, which jsonb does not), and a format version (1). One table for each JSON-lines log (l_<name>_<hash>): a row for each line,
// in order. state_files lists each table and the file it holds, state_meta holds the format and when the import ran.
// A file is named by its path below the state folder, or by its whole path when it is outside it.
// Start: open() reads every table into memory, once, before the relay's modules load, so load, read and every read after are synchronous
// and the same as a file's. A format version newer than this code knows stops the start.
// Save: save, write of a .jsonl log, and append change memory at once and queue a write. The queue is written in order, each save in its own
// transaction, so a save is all there or not there. A write that fails is logged (the connection string is never in the line) and stays at
// the head of the queue: the next save, or flush(), tries it again, and nothing behind it is written before it. A pending save of a file
// that a later save of the same file replaces is dropped, so a long outage does not grow the queue; the later one is written.
// A change that postgres refuses for good (a jsonb value with a null character, SQLSTATE 22P05, 22021 or 22P02) is not tried again: its text is kept in
// <state folder>/quarantine/, it is logged, and the queue goes on, so later state is not lost behind it. A lost connection is still tried again.
// An add carries an id the table keeps (unique, made in the same transaction, and marked done only after it commits), so a retry after a commit whose reply was lost stores the line once.
// A crash between a change and its commit: the change is lost, and the database holds the last commit, a whole earlier state of each
// file and never half of one. Unlike the files store, save returns before the data is durable. flush() waits for the queue, and the worker calls it on SIGINT, SIGTERM and SIGHUP before it exits, and waits at most 5 seconds for it (flushWithin in store.ts).
// status() gives the queue's length and when a change was last written, for the store line on Health (relay/store-health.ts).
// write of anything but a .jsonl log (a script, a stub) is a file, kept by the files store, since other programs read it from the folder.
// First start with postgres: when state_meta has no import mark, every .json and .jsonl file in the state folder (not worktrees, seats,
// a folder that starts with a dot, or hook-queue.jsonl) is imported in one transaction under an advisory lock, with the mark, so a second start, or a second relay
// starting at the same time, does not import twice. The files stay in place, untouched, as a backup. A switch back to files gives the files as
// they were at the import: what was saved in postgres after it is not in them. A file that cannot be read as JSON is left out, with a line in the log.
// A value that fails the isShape check on load is kept as <file>.unreadable-<time>, as the files store does, and the caller starts empty.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { oneLine } from './clean.ts';
import { files } from './store.ts';
import type { Store } from './store.ts';

const FORMAT = 1;
const LOCK = 1384;
const SKIP_DIRS = new Set(['worktrees', 'seats', 'node_modules']);
const SKIP_FILES = new Set(['hook-queue.jsonl']);

type Db = ReturnType<typeof bunDb>;
type Run = Db['run'];
type Op = { kind: 'save'; key: string; text: string } | { kind: 'lines'; key: string; lines: string[] } | { kind: 'add'; key: string; line: string; id: string };

function bunDb(url: string) {
  const Sql = (globalThis as any).Bun && (globalThis as any).Bun.SQL;
  if (!Sql) throw new Error('the Postgres store needs Bun');
  const sql = new Sql(url);
  const run = (text: string, params: any[] = []): Promise<any[]> => sql.unsafe(text, params);
  return {
    run,
    tx: (fn: Function): Promise<void> => sql.begin((t) => fn((text: string, params: any[] = []) => t.unsafe(text, params))),
    close: (): Promise<void> => sql.close()
  };
}

const tableOf = (key: string, kind: 'state' | 'log') => {
  const slug = key.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(-40);
  return (kind === 'state' ? 's_' : 'l_') + slug + '_' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 8);
};
const isLog = (file: string) => file.endsWith('.jsonl');

function walk(dir: string, found: string[] = []): string[] {
  let names: fs.Dirent[] = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return found; }
  for (const d of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name) && !d.name.startsWith('.')) walk(full, found); continue; }
    if (d.isFile() && /\.jsonl?$/.test(d.name) && !SKIP_FILES.has(d.name)) found.push(full);
  }
  return found;
}

type Mig = { done: Set<string>; pending: Set<string> };
const newMig = (): Mig => ({ done: new Set(), pending: new Set() });
const committed = (m: Mig) => { for (const t of m.pending) m.done.add(t); m.pending.clear(); };
const rolledBack = (m: Mig) => m.pending.clear();
const ensure = async (run: Run, m: Mig, key: string, kind: 'state' | 'log') => {
  const tbl = tableOf(key, kind);
  await run('CREATE TABLE IF NOT EXISTS ' + tbl + (kind === 'state'
    ? ' (id int PRIMARY KEY CHECK (id = 1), format int NOT NULL, record jsonb NOT NULL, body text NOT NULL)'
    : ' (n bigserial PRIMARY KEY, line text NOT NULL, op text)'));
  if (kind === 'log' && !m.done.has(tbl)) {
    await run('ALTER TABLE ' + tbl + ' ADD COLUMN IF NOT EXISTS op text');
    await run('CREATE UNIQUE INDEX IF NOT EXISTS ' + tbl + '_op ON ' + tbl + ' (op)');
    m.pending.add(tbl);
  }
  await run('INSERT INTO state_files (key, tbl, kind) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING', [key, tbl, kind]);
  return tbl;
};
const putState = async (run: Run, m: Mig, key: string, text: string) => {
  const tbl = await ensure(run, m, key, 'state');
  await run('INSERT INTO ' + tbl + ' (id, format, record, body) VALUES (1, $1::int, $2::jsonb, $3) ON CONFLICT (id) DO UPDATE SET format = EXCLUDED.format, record = EXCLUDED.record, body = EXCLUDED.body', [FORMAT, text, text]);
};
const putLines = async (run: Run, m: Mig, key: string, lines: string[]) => {
  const tbl = await ensure(run, m, key, 'log');
  await run('DELETE FROM ' + tbl);
  for (const line of lines) await run('INSERT INTO ' + tbl + ' (line) VALUES ($1)', [line]);
};
const putLine = async (run: Run, m: Mig, key: string, line: string, id: string) => {
  const tbl = await ensure(run, m, key, 'log');
  await run('INSERT INTO ' + tbl + ' (line, op) VALUES ($1, $2) ON CONFLICT (op) DO NOTHING', [line, id]);
};
const apply = (run: Run, m: Mig, op: Op) => (op.kind === 'save' ? putState(run, m, op.key, op.text) : op.kind === 'lines' ? putLines(run, m, op.key, op.lines) : putLine(run, m, op.key, op.line, op.id));
const REFUSED = /^(22P05|22021|22P02)$/;
const refused = (e) => REFUSED.test(String(e && e.errno)) || REFUSED.test(String(e && e.code)) || /unsupported Unicode escape|invalid byte sequence|cannot be converted to text/.test(String(e && e.message));
const content = (op: Op) => (op.kind === 'save' ? op.text : op.kind === 'lines' ? op.lines.join('\n') : op.line) + '\n';

async function importFiles(run: Run, m: Mig, dir: string) {
  await run('SELECT pg_advisory_xact_lock($1::bigint)', [LOCK]);
  await run('CREATE TABLE IF NOT EXISTS state_meta (name text PRIMARY KEY, value text NOT NULL)');
  await run('CREATE TABLE IF NOT EXISTS state_files (key text PRIMARY KEY, tbl text NOT NULL UNIQUE, kind text NOT NULL)');
  const done = await run('SELECT value FROM state_meta WHERE name = $1', ['imported']);
  if (done.length) return;
  let states = 0, logs = 0;
  for (const file of walk(dir)) {
    const key = path.relative(dir, file);
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { console.error('Left out of the import: ' + file + ' could not be read: ' + oneLine(e.message, 200)); continue; }
    if (isLog(file)) {
      await putLines(run, m, key, text.split('\n').filter((l) => l.trim()));
      logs++;
      continue;
    }
    let value;
    try { value = JSON.parse(text); } catch (e) { console.error('Left out of the import: ' + file + ' is not JSON: ' + oneLine(e.message, 200)); continue; }
    if (value === null) continue;
    await putState(run, m, key, JSON.stringify(value));
    states++;
  }
  await run('INSERT INTO state_meta (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value', ['imported', new Date().toISOString()]);
  console.error('Imported ' + states + ' state files and ' + logs + ' logs from ' + dir + ' into postgres. The files stay where they are, as a backup.');
}

async function open(options: { db?: Db; url?: string; dir: string }) {
  const dir = path.resolve(options.dir);
  const db = options.db || bunDb(options.url || '');
  const secret = options.url || '';
  const said = (e) => { const t = oneLine(e && e.message ? e.message : e, 300); return secret ? t.split(secret).join('[database]') : t; };
  const mig = newMig();
  try { await db.tx((run) => importFiles(run, mig, dir)); committed(mig); } catch (e) { rolledBack(mig); throw e; }
  const format = await db.run('SELECT value FROM state_meta WHERE name = $1', ['format']);
  if (format.length && Number(format[0].value) > FORMAT) throw new Error('the database holds format ' + format[0].value + ', and this relay knows ' + FORMAT);
  if (!format.length) await db.run('INSERT INTO state_meta (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value', ['format', String(FORMAT)]);

  const states = new Map<string, string>();
  const logs = new Map<string, string[]>();
  for (const f of await db.run('SELECT key, tbl, kind FROM state_files')) {
    if (f.kind === 'log') { logs.set(f.key, (await db.run('SELECT line FROM ' + f.tbl + ' ORDER BY n')).map((r) => r.line)); continue; }
    const rows = await db.run('SELECT format, body FROM ' + f.tbl + ' WHERE id = 1');
    if (!rows.length) continue;
    if (Number(rows[0].format) > FORMAT) throw new Error(f.key + ' is in format ' + rows[0].format + ', and this relay knows ' + FORMAT);
    states.set(f.key, rows[0].body);
  }

  const queue: Op[] = [];
  let savedAt: number | null = null;
  let running: Promise<void> | null = null;
  const keyOf = (file: string) => { const rel = path.relative(dir, path.resolve(file)); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : path.resolve(file); };

  function setAside(op: Op, e) {
    const name = path.basename(op.key).replace(/[^A-Za-z0-9._-]+/g, '_') + '.' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
    const where = path.join('quarantine', name);
    try { fileStore.write(path.join(dir, where), content(op)); } catch (x) { console.error('Could not keep ' + op.key + ' aside: ' + said(x)); }
    if (op.kind === 'add') { const mine = logs.get(op.key); const at = mine ? mine.indexOf(op.line) : -1; if (at >= 0) mine.splice(at, 1); }
    console.error('Postgres refused a change to ' + op.key + ' for good, so it is set aside in ' + where + ' and the saves behind it go on: ' + said(e));
  }
  async function drain() {
    try {
      while (queue.length) {
        const op = queue[0];
        try { await db.tx((run) => apply(run, mig, op)); committed(mig); } catch (e) {
          rolledBack(mig);
          if (!refused(e)) { console.error('Could not save ' + op.key + ' to postgres, it will be tried again at the next save: ' + said(e)); return; }
          setAside(op, e);
        }
        queue.shift();
        savedAt = Date.now();
      }
    } finally { running = null; }
  }
  function flush(): Promise<void> {
    if (!queue.length) return running || Promise.resolve();
    if (!running) running = drain();
    return running;
  }
  function enqueue(op: Op) {
    if (op.kind === 'save') for (let i = queue.length - 1; i >= 1; i--) if (queue[i].kind === 'save' && queue[i].key === op.key) queue.splice(i, 1);
    queue.push(op);
    flush();
  }

  const fileStore = files();
  const store: Store & { flush: () => Promise<void>; close: () => Promise<void> } = {
    load(file, empty, isShape?) {
      const key = keyOf(file);
      const body = states.get(key);
      if (body === undefined) return empty;
      const value = JSON.parse(body);
      if (value === null) return empty;
      if (isShape && !isShape(value)) {
        const aside = key + '.unreadable-' + Date.now();
        console.error('Could not read ' + key + ' from postgres: it does not have the expected shape. Kept it as ' + aside);
        states.set(aside, body);
        enqueue({ kind: 'save', key: aside, text: body });
        return empty;
      }
      return value;
    },
    save(file, value) {
      const text = JSON.stringify(value);
      if (text === undefined) throw new Error('there is nothing to save');
      const key = keyOf(file);
      states.set(key, text);
      enqueue({ kind: 'save', key, text });
    },
    write(file, text) {
      if (!isLog(file)) return fileStore.write(file, text);
      const key = keyOf(file);
      const lines = text.split('\n').filter((l) => l.trim());
      logs.set(key, lines.slice());
      enqueue({ kind: 'lines', key, lines });
    },
    read(file) {
      if (!isLog(file)) return fileStore.read(file);
      const lines = logs.get(keyOf(file));
      return lines ? lines.map((l) => l + '\n').join('') : null;
    },
    append(file, line) {
      if (!isLog(file)) return fileStore.append(file, line);
      const key = keyOf(file);
      if (!logs.has(key)) logs.set(key, []);
      logs.get(key).push(line);
      enqueue({ kind: 'add', key, line, id: crypto.randomUUID() });
    },
    secure: fileStore.secure,
    status: () => ({ queue: queue.length, lastSaveAt: savedAt }),
    flush,
    close: async () => { await flush(); await db.close(); }
  };
  return store;
}

export { open, bunDb, tableOf, FORMAT };
export type { Db, Run };
