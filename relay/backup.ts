// The Postgres store's backup (ticket 1944, part 1): a dump of the database with pg_dump in custom format, once a day, kept 14 days, and a
// restore with pg_restore. Both run only where the room runs the Postgres store (RELAY_STORE=postgres). The folder is RELAY_BACKUP_DIR, or
// <state folder>/backups, mode 0700, in the state volume. A dump is named building58-<UTC date and time>.dump: the name holds no host, user or password.
// The sslmode, sslrootcert, sslcert, sslkey and sslcrl of the connection string go to them as PGSSLMODE, PGSSLROOTCERT, PGSSLCERT, PGSSLKEY and PGSSLCRL.
// The password goes to pg_dump and pg_restore only in their environment (PGPASSWORD), never on the command line, in a log line, or in a file name.
// Anything the programs print is cleaned of the password and the connection string before it is logged or kept.
// A dump is written to <name>.partial and renamed when pg_dump ends well, so a failed or killed dump leaves no half file under the name of a
// dump, and the dumps already there stay: the old dumps are pruned only after a good one. A dump, or a .partial left by a killed relay, older than 14 days (by its name) is removed.
// newestDump(dir) is the time of the newest dump by its name, or null: the last backup the Health line and the store watch (relay/store-health.ts) read.
// <folder>/last-backup.json (always a file, written by the files store, whatever store the room uses) holds the last try: { at, ok, file, bytes, error }, where file and error are null when they do not apply. It is read by last().
// The relay (relay/worker.ts) calls begin(): it dumps at start when the last good dump is more than 24 hours old (or none), then checks each hour.
// Restore: restore(file) loads a dump into the database the connection string names, which must be empty: pg_restore runs in one transaction and
// stops at the first error, so a database that holds tables changes nothing. Steps for a person are in docs/postgres.md. As a command:
//   bun relay/backup.ts dump       makes a dump now
//   bun relay/backup.ts restore FILE
// both read RELAY_DATABASE_URL and exit 1 with a line that says why.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { oneLine } from './clean.ts';
import { dir as stateDir } from './state.ts';
import { files } from './store.ts';

const KEEP_DAYS = 14;
const DAY = 24 * 3600 * 1000;
const DUE = DAY;
const CHECK = 3600 * 1000;
const NAME = /^building58-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.dump$/;
const STATUS = 'last-backup.json';

type Parts = { host: string; port: string; user: string; db: string; password: string; ssl: string; files: Record<string, string> };
type Done = { code: number; text: string };
type Runner = typeof run;
type Last = { at: string; ok: boolean; file: string | null; bytes: number | null; error: string | null };

const SSL_FILES: Record<string, string> = { sslrootcert: 'PGSSLROOTCERT', sslcert: 'PGSSLCERT', sslkey: 'PGSSLKEY', sslcrl: 'PGSSLCRL' };
function sslFiles(u: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [param, name] of Object.entries(SSL_FILES)) { const v = u.searchParams.get(param); if (v) out[name] = v; }
  return out;
}

function parts(url: string): Parts {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error('the database connection string is not a valid address'); }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') throw new Error('the database connection string is not a postgres address');
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!db) throw new Error('the database connection string names no database');
  return { host: decodeURIComponent(u.hostname), port: u.port || '5432', user: decodeURIComponent(u.username), db, password: decodeURIComponent(u.password), ssl: u.searchParams.get('sslmode') || '', files: sslFiles(u) };
}

function cleaned(text: unknown, url: string, max = 300): string {
  let t = String(text && (text as any).message ? (text as any).message : text);
  const p = url ? parts(url) : null;
  for (const secret of [url, p && p.password]) if (secret) t = t.split(secret).join('[database]');
  return oneLine(t, max);
}

const run = (program: string, args: string[], env: Record<string, string>) => new Promise<Done>((resolve) => {
  execFile(program, args, { env: { PATH: process.env.PATH || '', LANG: 'C', ...env }, maxBuffer: 1 << 20, timeout: 30 * 60 * 1000 }, (e, out, err) => {
    resolve({ code: e ? (typeof (e as any).code === 'number' ? (e as any).code : 1) : 0, text: String(err || '') + String(out || '') + (e && !err ? String(e.message) : '') });
  });
});

const environment = (p: Parts) => ({ PGPASSWORD: p.password, ...(p.ssl ? { PGSSLMODE: p.ssl } : {}), ...p.files });
const connect = (p: Parts) => ['--host', p.host, '--port', p.port, '--username', p.user, '--no-password'];

function folder(dir?: string): string {
  const given = dir || process.env.RELAY_BACKUP_DIR;
  if (given) return path.resolve(given);
  return path.join(stateDir(), 'backups');
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}
function takenAt(name: string): number | null {
  const m = name.match(NAME);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

function prune(dir: string, now: Date, days = KEEP_DAYS): string[] {
  const gone: string[] = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const at = takenAt(name.replace(/\.partial$/, ''));
    if (at !== null && now.getTime() - at > days * DAY) { fs.rmSync(path.join(dir, name), { force: true }); gone.push(name); }
  }
  return gone;
}

function last(dir?: string): Last | null {
  return files().load(path.join(folder(dir), STATUS), null);
}
function record(dir: string, entry: Last) {
  files().save(path.join(dir, STATUS), entry);
}

async function dump(options: { url: string; dir?: string; now?: Date; runner?: Runner }): Promise<Last> {
  const now = options.now || new Date();
  const dir = folder(options.dir);
  const runner = options.runner || run;
  const p = parts(options.url);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = 'building58-' + stamp(now) + '.dump';
  const final = path.join(dir, name);
  const partial = final + '.partial';
  let entry: Last;
  try {
    const done = await runner('pg_dump', ['--format=custom', '--no-owner', '--file', partial, ...connect(p), '--dbname', p.db], environment(p));
    if (done.code !== 0) throw new Error('pg_dump stopped with code ' + done.code + ': ' + cleaned(done.text, options.url));
    fs.chmodSync(partial, 0o600);
    fs.renameSync(partial, final);
    entry = { at: now.toISOString(), ok: true, file: name, bytes: fs.statSync(final).size, error: null };
  } catch (e) {
    fs.rmSync(partial, { force: true });
    entry = { at: now.toISOString(), ok: false, file: null, bytes: null, error: cleaned(e, options.url) };
  }
  record(dir, entry);
  if (entry.ok) prune(dir, now);
  else console.error('The database backup failed: ' + entry.error);
  return entry;
}

async function restore(options: { url: string; file: string; runner?: Runner }): Promise<void> {
  const p = parts(options.url);
  if (!fs.existsSync(options.file)) throw new Error('there is no dump at ' + options.file);
  const done = await (options.runner || run)('pg_restore', ['--no-owner', '--exit-on-error', '--single-transaction', ...connect(p), '--dbname', p.db, options.file], environment(p));
  if (done.code !== 0) throw new Error('pg_restore stopped with code ' + done.code + ', and the database is unchanged (the restore needs an empty database): ' + cleaned(done.text, options.url));
}

function due(dir: string | undefined, now: Date): boolean {
  const good = newestDump(dir);
  return good === null || now.getTime() - good >= DUE;
}
function newestDump(dir?: string): number | null {
  const d = folder(dir);
  const times = (fs.existsSync(d) ? fs.readdirSync(d) : []).map(takenAt).filter((t): t is number => t !== null);
  return times.length ? Math.max(...times) : null;
}

function begin(url: string, dir?: string): () => void {
  let busy = false;
  const tick = async () => {
    if (busy || !due(dir, new Date())) return;
    busy = true;
    try { await dump({ url, dir }); } catch (e) { console.error('The database backup could not start: ' + cleaned(e, url)); } finally { busy = false; }
  };
  tick();
  const timer = setInterval(tick, CHECK);
  timer.unref();
  return () => clearInterval(timer);
}

if (import.meta.main) {
  const [command, file] = process.argv.slice(2);
  const url = (process.env.RELAY_DATABASE_URL || '').trim();
  const stop = (e) => { console.error(cleaned(e, url)); process.exit(1); };
  if (!url) stop('RELAY_DATABASE_URL is not set.');
  if (command === 'dump') dump({ url }).then((r) => { if (!r.ok) process.exit(1); console.log('Wrote ' + r.file + ' (' + r.bytes + ' bytes).'); }, stop);
  else if (command === 'restore' && file) restore({ url, file: path.resolve(file) }).then(() => console.log('Restored ' + file + '.'), stop);
  else stop('Use: bun relay/backup.ts dump, or bun relay/backup.ts restore FILE');
}

export { parts, cleaned, folder, stamp, takenAt, prune, last, newestDump, dump, restore, due, begin, KEEP_DAYS, NAME };
export type { Runner, Last };
