// The store line on Health and the store watch (ticket 1977, part 2 of 1944). Each minute (RELAY_STORE_HEALTH_TICK_MS for a test) it reads
// the store in use (relay/store.ts status), the last backup (relay/backup.ts) and, through relay/store-health-plan.ts, judges two things:
// a save queue that has not drained for 5 minutes, and a backup older than 36 hours (Postgres only). Each is one Needs you item (kinds
// store-queue and store-backup) while it holds, and one push through relay/alert.ts, the push module, for each time it starts to hold.
//
//   view(now)       the answer's health.store, and GET /health with the key: { store, lastSaveAt, queue, backup: { at, ok, error } | null }.
//                   store is files or postgres, lastSaveAt a time as text or null, queue the saves waiting. backup is null for the files store;
//                   for postgres its at is the newest good dump (null when none), ok and error say whether the last try worked.
//   checkAtStart()  at start with the Postgres store: runs the pg_dump check (relay/backup-tools.ts), says a failure in one log line, and sweeps at once. toolNow() is its answer.
//                   While it fails the check runs again each pass, silently, so a fix without a restart clears it. While it fails, health.store.backup is red (ok false, error its line) and Needs you has one high item, kind backup-tool.
//   mirror()        the ticket mirror line, null while the mirror is off: { tickets, queue, oldest, compare: { at, count } | null } (relay/ticket-compare.ts view,
//                   set by relay/tickets.ts through setMirror). GET /health with the key has it as mirror, and Metrics as health.mirror.
//   ticketStore()   the Jira ticket store line, null while the store is not Jira (relay/jira-outbox.ts health, set by relay/tickets.ts through setTicketStore):
//                   { store, lastGoodReadAt, lastError, queue, oldest, since }. GET /health with the key has it as ticketStore, and Metrics as health.ticketStore.
//                   The watch also reads its trouble(): when Jira has not answered for 15 minutes it is one Needs you item (kind ticket-store).
//                   The watch also reads the ticket mirror's trouble() (setMirror's second argument): the oldest unsent write older than 15 minutes is one
//                   Needs you item (kind ticket-mirror), and after 60 minutes one push. See relay/store-health-plan.ts.
//   sweep(now, push, look)  one pass, with the push and the facts handed in so a test runs it on a fake clock. needsOf() is the items.
import * as store from './store.ts';
import * as alert from './alert.ts';
import * as backup from './backup.ts';
import { oneLine } from './clean.ts';
import { storeName, databaseUrl } from './store-start.ts';
import { check as checkTool } from './backup-tools.ts';
import { bunDb } from './store-postgres.ts';
import { planOf, sent } from './store-health-plan.ts';

const EVERY_MS = Number(process.env.RELAY_STORE_HEALTH_TICK_MS) > 0 ? Number(process.env.RELAY_STORE_HEALTH_TICK_MS) : 60 * 1000;
const BOOT = Date.now();
let track: Record<string, any> | null = null;
let shown: { id: string; kind: string; line: string }[] = [];
let sweeping = false;
let tool: { ok: boolean; line: string | null } | null = null;
const toolNow = () => tool;

const iso = (at) => (Number.isFinite(at) ? new Date(at).toISOString() : null);

function look() {
  const s = store.inUse().status ? store.inUse().status() : { queue: 0, lastSaveAt: null };
  const name = storeName();
  let tried = null, good = null, known = true;
  if (name === 'postgres') {
    try { tried = backup.last(); good = backup.newestDump(); } catch (e) { known = false; console.error('Store watch: could not read the backup folder: ' + e.message); }
  }
  return { store: name, queue: s.queue, lastSaveAt: s.lastSaveAt, lastBackupAt: good, backupKnown: known, tried, tool, ticketTrouble: ticketOutbox ? ticketOutbox.trouble() : null, mirrorTrouble: mirrorWatch ? mirrorWatch() : null };
}

function backupView(f) {
  const bad = f.tool && f.tool.ok === false;
  const error = bad ? f.tool.line : f.tried && f.tried.error ? String(f.tried.error) : null;
  return { at: iso(f.lastBackupAt), ok: bad ? false : f.tried ? f.tried.ok === true : null, error };
}

function view() {
  const f = look();
  return {
    store: f.store, lastSaveAt: iso(f.lastSaveAt), queue: f.queue,
    backup: f.store === 'postgres' ? backupView(f) : null
  };
}

async function sweep(now = Date.now(), push = (body, title?) => alert.sendRetry(body, undefined, undefined, { title }), facts = look) {
  if (sweeping) return;
  sweeping = true;
  try {
    const f = facts();
    const plan = planOf({ now, store: f.store, queue: f.queue, lastSaveAt: f.lastSaveAt, lastBackupAt: f.lastBackupAt, backupKnown: f.backupKnown, lastTry: f.tried, tool: f.tool, ticketTrouble: f.ticketTrouble, mirrorTrouble: f.mirrorTrouble, since: BOOT, canPush: alert.configured(), track });
    track = plan.track;
    shown = plan.items;
    for (const p of plan.pushes) if (await push(p.line, p.title)) track = sent(track, p.kind, now);
  } catch (e) { console.error('Store watch: ' + e.message); } finally { sweeping = false; }
}

let ticketOutbox: { health: () => unknown; trouble: () => { since: number; queue: number; error: string | null } | null } | null = null;
const setTicketStore = (outbox: typeof ticketOutbox) => { ticketOutbox = outbox; };
const ticketStore = () => (ticketOutbox ? ticketOutbox.health() : null);

let mirrorView: () => unknown = () => null;
let mirrorWatch: (() => { since: number; queue: number; ticket: string; error: string | null } | null) | null = null;
const setMirror = (fn: () => unknown, trouble?: typeof mirrorWatch) => { mirrorView = fn; mirrorWatch = trouble || null; };
const mirror = () => mirrorView();

async function checkAtStart(options: { name?: string; check?: () => Promise<{ ok: boolean; line: string | null }>; log?: typeof console.error; quiet?: boolean } = {}) {
  const name = options.name || storeName();
  if (name !== 'postgres') { tool = null; return; }
  const log = options.log || console.error;
  const serverMajor = async () => {
    const db = bunDb(databaseUrl());
    try { const rows = await db.run('SHOW server_version_num'); return Math.floor(Number(rows[0] && rows[0].server_version_num) / 10000); } finally { await db.close(); }
  };
  try { tool = await (options.check || (() => checkTool({ serverMajor })))(); } catch (e) { tool = { ok: false, line: oneLine('No database backup can be made: ' + String(e && e.message ? e.message : e), 300) }; }
  if (!tool.ok && tool.line && !options.quiet) log(tool.line);
  await sweep();
}

const needsOf = () => shown;
function begin() {
  checkAtStart();
  setInterval(() => (tool && !tool.ok ? checkAtStart({ quiet: true }) : sweep()), EVERY_MS).unref();
}

export { begin, checkAtStart, toolNow, backupView, sweep, needsOf, view, mirror, setMirror, ticketStore, setTicketStore, EVERY_MS };
