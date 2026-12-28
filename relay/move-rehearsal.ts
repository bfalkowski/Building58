// The rehearsal of the move from compose to k3s (ticket 1963, docs/kubernetes-move.md). It runs the runbook's copy steps on a COPY of the
// state and never on a live room: it only reads the folders and databases you name, and writes only under its own work folder
// (--work, a new temporary folder by default). It stops a live room's folder or database from being a target: a target must be new or empty.
//   bun relay/move-rehearsal.ts --volume state=/copy/of/state --volume repos=/copy/of/repos [--work DIR]
//        [--database URL --target URL --back URL]
// Files: each --volume NAME=DIR is copied to <work>/k3s/NAME (the move, as the runbook's tar copy does it) and compared with the source;
// then copied on to <work>/compose/NAME (the way back) and compared with the source again. A file is compared by its path, its kind
// (file, folder or link), its mode, and for a file its SHA-256, for a link its target. Owners are not compared: the runbook checks the
// numeric owner (1000) by hand, since a rehearsal run as a plain user cannot set one.
// Tables: with --database (a copy of the room's database), --target and --back (two empty databases), the database is dumped (pg_dump) and
// restored into --target (the move), then dumped from there and restored into --back (the way back). Each table is compared by its row
// count and a digest of its rows, and the three must agree. The three URLs must differ, and they are cleaned from every line printed.
// The report lists each file or table that differs, each under the step that found it (move or way back), or says the state is the same.
// Exit code 0 when nothing differs, 1 when something does, 2 when the rehearsal could not run (the line says why).
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { parseArgs } from 'util';
import { dump, restore, cleaned } from './backup.ts';

type Entry = { kind: 'file' | 'dir' | 'link'; mode: number; hash: string };
type Snapshot = Record<string, Entry>;
type Tables = Record<string, { rows: number; digest: string }>;
type Copier = typeof copyTree;
type Difference = { step: 'move' | 'way back'; what: string; name: string; why: string };

function snapshot(dir: string, base = dir, out: Snapshot = {}): Snapshot {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full);
    const st = fs.lstatSync(full);
    const mode = st.mode & 0o7777;
    if (entry.isSymbolicLink()) out[rel] = { kind: 'link', mode, hash: fs.readlinkSync(full) };
    else if (entry.isDirectory()) { out[rel] = { kind: 'dir', mode, hash: '' }; snapshot(full, base, out); }
    else out[rel] = { kind: 'file', mode, hash: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') };
  }
  return out;
}

function compareFiles(before: Snapshot, after: Snapshot): { name: string; why: string }[] {
  const out: { name: string; why: string }[] = [];
  for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const a = before[name];
    const b = after[name];
    if (!b) out.push({ name, why: 'missing after' });
    else if (!a) out.push({ name, why: 'new after' });
    else if (a.kind !== b.kind) out.push({ name, why: 'was a ' + a.kind + ', is a ' + b.kind });
    else if (a.hash !== b.hash) out.push({ name, why: a.kind === 'link' ? 'the link points elsewhere' : 'the content differs' });
    else if (a.mode !== b.mode) out.push({ name, why: 'mode ' + a.mode.toString(8) + ' became ' + b.mode.toString(8) });
  }
  return out;
}

function compareTables(before: Tables, after: Tables): { name: string; why: string }[] {
  const out: { name: string; why: string }[] = [];
  for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const a = before[name];
    const b = after[name];
    if (!b) out.push({ name, why: 'missing after' });
    else if (!a) out.push({ name, why: 'new after' });
    else if (a.rows !== b.rows) out.push({ name, why: a.rows + ' rows became ' + b.rows });
    else if (a.digest !== b.digest) out.push({ name, why: 'the rows differ' });
  }
  return out;
}

function copyTree(from: string, to: string): void {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
}

function rehearseFiles(volumes: Record<string, string>, work: string, copy: Copier = copyTree): Difference[] {
  const found: Difference[] = [];
  for (const [name, source] of Object.entries(volumes)) {
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) throw new Error('volume ' + name + ': ' + source + ' is not a folder');
    const before = snapshot(source);
    const k3s = path.join(work, 'k3s', name);
    const compose = path.join(work, 'compose', name);
    copy(source, k3s);
    for (const d of compareFiles(before, snapshot(k3s))) found.push({ step: 'move', what: 'file', name: name + '/' + d.name, why: d.why });
    copy(k3s, compose);
    for (const d of compareFiles(before, snapshot(compose))) found.push({ step: 'way back', what: 'file', name: name + '/' + d.name, why: d.why });
  }
  return found;
}

async function tablesOf(url: string): Promise<Tables> {
  const Sql = (globalThis as any).Bun && (globalThis as any).Bun.SQL;
  if (!Sql) throw new Error('reading tables needs Bun');
  const sql = new Sql(url);
  try {
    const names: { table_name: string }[] = await sql.unsafe("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name");
    const out: Tables = {};
    for (const { table_name } of names) {
      const q = '"' + table_name.replace(/"/g, '""') + '"';
      const [row] = await sql.unsafe('SELECT count(*)::int AS rows, coalesce(md5(string_agg(t::text, E\'\\n\' ORDER BY t::text)), \'\') AS digest FROM ' + q + ' t');
      out[table_name] = { rows: Number(row.rows), digest: String(row.digest) };
    }
    return out;
  } finally { await sql.close(); }
}

type Databases = { source: string; target: string; back: string };
type Hooks = { read?: typeof tablesOf; move?: typeof movePostgres };

async function movePostgres(from: string, to: string, dir: string): Promise<void> {
  const made = await dump({ url: from, dir });
  if (!made.ok || !made.file) throw new Error('the dump failed: ' + made.error);
  await restore({ url: to, file: path.join(dir, made.file) });
}

async function rehearseTables(dbs: Databases, work: string, hooks: Hooks = {}): Promise<Difference[]> {
  const urls = [dbs.source, dbs.target, dbs.back];
  if (new Set(urls).size !== 3) throw new Error('--database, --target and --back must be three different databases');
  const read = hooks.read || tablesOf;
  const move = hooks.move || movePostgres;
  const found: Difference[] = [];
  const dir = path.join(work, 'dumps');
  const before = await read(dbs.source);
  const afterTarget = await read(dbs.target);
  if (Object.keys(afterTarget).length) throw new Error('--target is not empty: the restore needs an empty database');
  if (Object.keys(await read(dbs.back)).length) throw new Error('--back is not empty: the restore needs an empty database');
  await move(dbs.source, dbs.target, path.join(dir, 'move'));
  for (const d of compareTables(before, await read(dbs.target))) found.push({ step: 'move', what: 'table', name: d.name, why: d.why });
  await move(dbs.target, dbs.back, path.join(dir, 'back'));
  for (const d of compareTables(before, await read(dbs.back))) found.push({ step: 'way back', what: 'table', name: d.name, why: d.why });
  return found;
}

function report(found: Difference[], urls: string[] = []): string {
  if (!found.length) return 'The state is the same after the move and after the way back.';
  const lines = found.map((d) => 'DIFFERS (' + d.step + ') ' + d.what + ' ' + d.name + ': ' + d.why);
  return urls.reduce((text, url) => (url ? text.split(url).join('[database]') : text), lines.join('\n'));
}

async function main(argv: string[], hooks: Hooks = {}): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { volume: { type: 'string', multiple: true }, work: { type: 'string' }, database: { type: 'string' }, target: { type: 'string' }, back: { type: 'string' } } });
  const urls = [values.database, values.target, values.back];
  const given = urls.filter(Boolean).length;
  const volumes: Record<string, string> = {};
  for (const v of values.volume || []) {
    const at = v.indexOf('=');
    if (at < 1) { console.error('--volume needs NAME=FOLDER, not ' + v); return 2; }
    volumes[v.slice(0, at)] = path.resolve(v.slice(at + 1));
  }
  if (given !== 0 && given !== 3) { console.error('--database, --target and --back go together'); return 2; }
  if (!Object.keys(volumes).length && !given) { console.error('Nothing to rehearse: give --volume NAME=FOLDER, or --database, --target and --back.'); return 2; }
  const work = values.work ? path.resolve(values.work) : fs.mkdtempSync(path.join(os.tmpdir(), 'b58-move-'));
  if (fs.existsSync(work) && fs.readdirSync(work).length) { console.error(work + ' is not empty: give a new folder with --work'); return 2; }
  for (const source of Object.values(volumes)) if (work === source || work.startsWith(source + path.sep)) { console.error('--work must not be inside a volume'); return 2; }
  fs.mkdirSync(work, { recursive: true, mode: 0o700 });
  const found: Difference[] = [];
  try {
    found.push(...rehearseFiles(volumes, work));
    if (given) found.push(...await rehearseTables({ source: values.database!, target: values.target!, back: values.back! }, work, hooks));
  } catch (e) {
    console.error('The rehearsal stopped: ' + urls.reduce<string>((text, url) => (url ? cleaned(text, url) : text), String(e && (e as Error).message ? (e as Error).message : e)));
    return 2;
  }
  console.log(report(found, urls.filter(Boolean) as string[]));
  console.log('Work folder: ' + work);
  return found.length ? 1 : 0;
}

export { snapshot, compareFiles, compareTables, rehearseFiles, rehearseTables, report, main };
export type { Snapshot, Tables, Difference, Copier };

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
