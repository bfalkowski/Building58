// The relay itself, which relay/server.ts loads in the worker process. It passes commands from outside callers
// (curl, a script, an agent) to a page running the world, and passes results and events back. See relay/server.ts
// for how it starts, and RELAY.md for the routes.
// At start it begins the building page send (relay/building-beacon.ts); on a signal it sends once more with up false, within 1 second, beside the store flush.
// The order at start matters, as the tests show: The sweep must run after restoreAll, and works only because terminal.start is synchronous: a restored
// session is in runningIn at once, so its checkout is kept. If start ever becomes async, await
// the restore first, or the sweep removes a checkout a reviewer is coming back to.
// With the Postgres store, backup.begin starts the daily database dump (relay/backup.ts).
// At start storeHealth.begin checks pg_dump (relay/backup-tools.ts) and the image version file (relay/image-need.ts) gives Needs you its item.
// GET /health with the key adds store and ticketStore (relay/store-health.ts): the store in use, the last save, the saves waiting and the last backup.
// Hooks that queued while the relay was down are replayed after reviews.begin, or reviews would ignore a queued PR or push.
// Files are served by an allow-list (F8), with no key: the top index.html, the files in a world's folder and in shared/,
// and the docs in DOCS, each with a type in TYPES. The real path of a file, after symlinks, must stay inside the root and pass the same refusals (no dot folder, relay/ or node_modules), or it gets 404. Anything else, such as a note or an export left in the relay's
// folder, gets 404. /health answers { ok: true } alone without the key, and its channels and world with it.
// A web page the person visits can send requests to the relay on localhost (F7). So the relay starts only with a key of
// MIN_KEY characters or more, sends no CORS headers (its own page needs none, and a page on another site cannot read
// its answers), and holds an address that sends too many wrong keys (relay/key-guesses.ts).
// The relay key is never put in a cookie: a browser sends a cookie for localhost to every port on localhost, so any
// server a session starts there could read it. The room page keeps the key in its own storage (shared/key.js) and
// sends it as Authorization: Bearer. OLD_COOKIE is the name older relays used: a page load clears it, and the relay
// no longer reads it.

const KEY_GIVEN = process.env.RELAY_KEY_RANDOM === '1' ? '' : process.env.RELAY_KEY || '';
const KEY_SET = process.env.RELAY_KEY || '';
delete process.env.RELAY_KEY; delete process.env.RELAY_KEY_RANDOM;

import http from 'http';
import fs from 'fs';
import * as api from './api-schemas.ts';
import * as store from './store.ts';
import * as state from './state.ts';
import * as backup from './backup.ts';
import * as buildingBeacon from './building-beacon.ts';
import * as storeHealth from './store-health.ts';
import { databaseUrl } from './store-start.ts';
import * as websocket from './websocket.ts';
import * as roundSeats from './round-seats.ts';
import { tokenReaches } from './token-routes.ts';
import { guesses } from './key-guesses.ts';
import path from 'path';
import crypto from 'crypto';
import * as cfAccess from './cf-access.ts';
import { pageScriptAt } from './page-script.ts';
import { settled } from './settled.ts';

const ROOT = path.resolve(process.env.RELAY_ROOT || path.join(import.meta.dirname, '..'));
const ROOT_REAL = fs.realpathSync(ROOT);

function worldIn(dir) {
  let w;
  try { w = JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'world.json'), 'utf8')); } catch { return null; }
  if (!w || typeof w.name !== 'string' || typeof w.channel !== 'string') return null;
  const roster = typeof w.roster === 'string' && /^[\w-]+\.js$/.test(w.roster) ? w.roster : null;
  return { dir, name: w.name, channel: w.channel, port: Number(w.port) || null, sessions: w.sessions === true, roster };
}
function worlds() {
  return fs.readdirSync(ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
    .map((d) => worldIn(d.name)).filter(Boolean).sort((a, b) => a.dir.localeCompare(b.dir));
}
const WORLD = (process.env.RELAY_WORLD || '').replace(/\/+$/, '');
if ((process.env.RELAY_WORLD && !WORLD) || (WORLD && !/^[\w-]+$/.test(WORLD))) { console.error('RELAY_WORLD is ' + process.env.RELAY_WORLD + ', but it must be one folder name, such as the folder of a world in ' + ROOT + '.'); process.exit(1); }
const ONE = WORLD ? worldIn(WORLD) : null;
if (WORLD && !ONE) { console.error('RELAY_WORLD is ' + WORLD + ', but ' + path.join(ROOT, WORLD, 'world.json') + ' is missing or has no name and channel.'); process.exit(1); }

const SESSIONS = !ONE || ONE.sessions;
if (SESSIONS) store.secure(state.dir());
const office = SESSIONS ? await import('./room-modules.ts') : null;
if (office) {
  const w = (ONE ? [ONE] : worlds()).find((x) => x.sessions && x.roster);
  if (w) {
    try { office.terminal.setRoster(pageScriptAt(path.join(ROOT, w.dir, w.roster))); } catch (e) { console.error('Could not read the roster ' + path.join(w.dir, w.roster) + ', so sessions have no names: ' + e.message); }
  }
}
const LEAD_CHANNEL = office ? ((ONE ? [ONE] : worlds()).find((x) => x.sessions) || {}).channel || null : null;
const ROUTES = office ? ['terminal', 'tasks', 'checkouts', 'reviews', 'autopilot', 'config', 'rules', 'tickets', 'huddles', 'chat', 'floor', 'update', 'coo', 'metrics', 'jams', 'lessons', 'failures', 'leadStuck', 'leadCommands', 'security', 'acceptanceRun', 'prWatch', 'managerWatch', 'games', 'needsYou', 'ready', 'oldRelays', 'pause', 'shadow', 'about', 'waitsRoute', 'epics'].map((k) => office[k]) : [];

const PORT = Number(process.env.PORT || (ONE && ONE.port) || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const MIN_KEY = 24;
const KEY = KEY_SET || crypto.randomBytes(12).toString('hex');
if (KEY.length < MIN_KEY) { console.error('RELAY_KEY has ' + KEY.length + ' characters. Use a key of ' + MIN_KEY + ' or more, so a web page cannot guess it. Make one with: openssl rand -hex 16'); process.exit(1); }
let REMOTE = null;
try { const cfg = cfAccess.fromEnv(process.env); REMOTE = cfg && cfAccess.gate(cfg); } catch (e) { console.error(e.message); process.exit(1); }
const WEBHOOK_URL = process.env.RELAY_WEBHOOK_URL || '';
const WEBHOOK_AUTH = process.env.RELAY_WEBHOOK_AUTH || '';
const WEBHOOK_TYPES = (process.env.RELAY_WEBHOOK_TYPES || 'result,run.started,run.live,run.off,thing.added,dale.said,dale.moved,phone.rang')
  .split(',').map((s) => s.trim()).filter(Boolean);
const MAX_EVENTS = 2000, MAX_RESULTS = 500, MAX_BODY = 256 * 1024, DRAIN_MS = 5000;

const channels = new Map<any, any>();
function channel(name) {
  if (!channels.has(name)) {
    channels.set(name, { name, pages: [], pending: new Map<any, any>(), results: new Map<any, any>(), events: [], rseq: 0, lastSeen: null });
  }
  return channels.get(name);
}
const CHANNEL_RE = /^[A-Za-z0-9_-]{1,64}$/;

function send(res, status, body, headers?) {
  const data = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  res.writeHead(status, Object.assign({
    'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  }, headers || {}));
  res.end(data);
}
function problem(res, status, error, message, extra?) { send(res, status, Object.assign({ ok: false, error, message }, extra || {})); }
const OLD_COOKIE = 'relay_key_' + PORT;
function givenKey(req, url) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : (url.searchParams.get('key') || '');
}
function sameKey(given) {
  const a = Buffer.from(given), b = Buffer.from(KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function authorized(req, url) { return sameKey(givenKey(req, url)); }
const keyGuesses = guesses();
const HELD_WORDS = 'Too many wrong relay keys came from this address within a minute, so the relay refuses every key from it for a minute. Try again after the seconds in Retry-After.';
function held(req, url) {
  const given = givenKey(req, url), who = req.socket.remoteAddress || '';
  if (!given || (office && office.terminal.agentFor(req))) return false;
  if (keyGuesses.heldFor(who)) return true;
  if (!sameKey(given)) keyGuesses.miss(who, crypto.createHash('sha256').update(given).digest('hex'));
  return false;
}
function hasOldCookie(req) { return String(req.headers.cookie || '').split(';').some((part) => part.split('=')[0].trim() === OLD_COOKIE); }
function readJson(req): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks: any[] = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { req.removeAllListeners('data'); req.resume(); const cut = setTimeout(() => req.destroy(), DRAIN_MS); cut.unref(); req.once('close', () => clearTimeout(cut)); reject(Object.assign(new Error('The body is too large.'), { status: 413 })); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) { resolve({}); return; }
      try { resolve(JSON.parse(text)); } catch (e) { reject(Object.assign(new Error('The body is not valid JSON.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary' };
const DOCS = ['/docs/openapi.json'];
function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { send(res, 404, 'Not found'); return; }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(ROOT, '.' + rel);
  const parts = rel.split('/');
  const refused = (p) => p.startsWith('.') || /[^\x20-\x7e]/.test(p) || ['node_modules', 'relay'].includes(p.toLowerCase());
  if (!file.startsWith(ROOT + path.sep) || parts.some(refused)) {
    send(res, 404, 'Not found'); return;
  }
  if (ONE && rel === '/index.html') { res.writeHead(302, { Location: '/' + ONE.dir + '/' + url.search + url.hash }); res.end(); return; }
  const folders = new Set(['shared', ...(ONE ? [ONE] : worlds()).map((w) => w.dir)]);
  if (parts.length === 2 && folders.has(parts[1])) { res.writeHead(301, { Location: url.pathname + '/' + url.search }); res.end(); return; }
  const listed = rel === '/index.html' || DOCS.includes(rel) || (parts.length > 2 && folders.has(parts[1]));
  if (!listed || !TYPES[path.extname(file).toLowerCase()]) { send(res, 404, 'Not found'); return; }
  fs.realpath(file, (rerr, real) => {
    const inside = !rerr && real.startsWith(ROOT_REAL + path.sep) && !real.slice(ROOT_REAL.length).split(path.sep).some(refused);
    if (!inside) { send(res, 404, 'Not found'); return; }
    fs.stat(real, (err, st) => {
    if (!err && st.isDirectory()) {
      res.writeHead(301, { Location: url.pathname + '/' + url.search }); res.end(); return;
    }
    if (err || !st.isFile()) { send(res, 404, 'Not found'); return; }
    const head = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (rel.endsWith('.html') && hasOldCookie(req)) head['Set-Cookie'] = OLD_COOKIE + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';
    res.writeHead(200, head);
    fs.createReadStream(real).pipe(res);
    });
  });
}

let pageSeq = 0;
const throughTunnel = (req) => cfAccess.CF_HEADERS.some((h) => req.headers[h] !== undefined) || !!(REMOTE && REMOTE.applies(req));
const visibleCount = (ch) => ch.pages.filter((p) => p.visible).length;
function openStream(req, res, ch, url) {
  res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }));
  res.write('retry: 2000\n\n');
  const page = { id: ++pageSeq, res, since: new Date().toISOString(), visible: true, tunnel: throughTunnel(req) };
  ch.pages.push(page); ch.lastSeen = page.since;
  const board = !!office && url.searchParams.get('board') === '1' && office.boardPush.sends(req, PORT);
  res.write('event: hello\ndata: ' + JSON.stringify({ channel: ch.name, page: page.id, tickets: board }) + '\n\n');
  if (board) office.boardPush.watch(req, res, ch.name, log);
  log('page connected to', ch.name, (page.tunnel ? 'through a tunnel ' : '') + '(' + ch.pages.length + ' open)');
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => {
    clearInterval(ping);
    ch.pages = ch.pages.filter((p) => p !== page);
    log('page left', ch.name, '(' + ch.pages.length + ' open)');
  });
}
function finish(ch, id, result) {
  const entry = ch.results.get(id);
  if (!entry || entry.status === 'done') return;
  entry.status = 'done'; entry.result = result; entry.doneAt = new Date().toISOString();
  const waiter = ch.pending.get(id);
  if (waiter) { ch.pending.delete(id); waiter(entry); }
}
function addEvents(ch, list) {
  const added: any[] = [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const ev = Object.assign({ rseq: ++ch.rseq, receivedAt: new Date().toISOString() }, e);
    ch.events.push(ev); added.push(ev);
  }
  if (ch.events.length > MAX_EVENTS) ch.events.splice(0, ch.events.length - MAX_EVENTS);
  ch.lastSeen = new Date().toISOString();
  if (WEBHOOK_URL) {
    const out = added.filter((e) => WEBHOOK_TYPES.includes(e.type));
    if (out.length) {
      const headers: Record<string, any> = { 'Content-Type': 'application/json' };
      if (WEBHOOK_AUTH) headers.Authorization = WEBHOOK_AUTH;
      fetch(WEBHOOK_URL, { method: 'POST', headers, body: JSON.stringify({ channel: ch.name, events: out }) })
        .catch((err) => log('webhook failed:', err.message));
    }
  }
}

function pickPage(ch) {
  const local = ch.pages.filter((p) => !p.tunnel);
  const pool = local.length ? local : ch.pages;
  const shown = pool.filter((p) => p.visible);
  return shown.length ? shown[shown.length - 1] : pool[pool.length - 1];
}
function sendCommand(ch, command) {
  const page = pickPage(ch);
  if (!page) return null;
  const id = crypto.randomUUID();
  ch.results.set(id, { id, status: 'pending', command, sentAt: new Date().toISOString(), page });
  if (ch.results.size > MAX_RESULTS) ch.results.delete(ch.results.keys().next().value);
  page.res.write('event: command\ndata: ' + JSON.stringify({ id, command }) + '\n\n');
  return id;
}
function reply(entry, ch) {
  const r = entry.result || {};
  return Object.assign({ id: entry.id, channel: ch.name, action: entry.command.action }, r);
}

const nothingHere = (req, res) => { if (req.method === 'GET') send(res, 404, 'Not found'); else problem(res, 404, 'not_found', 'There is nothing here.'); };
async function handle(req, res) {
  if (req.url.startsWith('//')) { nothingHere(req, res); return; }
  if (REMOTE && REMOTE.applies(req) && !await REMOTE.allows(req)) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('Forbidden'); return; }
  const url = new URL(req.url, 'http://relay');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (held(req, url)) { const s = keyGuesses.heldFor(req.socket.remoteAddress || ''); send(res, 429, { ok: false, error: 'too_many_wrong_keys', message: HELD_WORDS, retryAfter: s }, { 'Retry-After': String(s) }); return; }

  if (url.pathname === '/health') {
    if (!authorized(req, url)) { send(res, 200, { ok: true }); return; }
    const restore = office && !localOnly(req, PORT) ? { restore: office.sessions.restored } : {};
    send(res, 200, Object.assign({ ok: true, world: ONE ? ONE.dir : null, channels: [...channels.values()].map((c) => ({ channel: c.name, pages: c.pages.length, pagesVisible: visibleCount(c) })), store: storeHealth.view(), mirror: storeHealth.mirror(), ticketStore: storeHealth.ticketStore() }, restore));
    return;
  }
  const m = url.pathname.match(/^\/channels\/([^/]+)(\/[^?]*)?$/);
  if (!m) { if (req.method === 'GET') serveStatic(req, res, url); else nothingHere(req, res); return; }
  if (office && !hooksOpen && req.method === 'POST' && m[2] === '/commands') {
    const body = await readJson(req).catch(() => null);
    if (body && body.action === 'hook' && body.event && typeof body.event === 'object' && !localOnly(req, PORT)) {
      const h = String(req.headers.authorization || ''), secret = req.headers['x-office-token'] || (h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('key') || '');
      earlyHooks.push({ to: 'http://127.0.0.1:' + PORT + '/channels/' + m[1] + '/commands', auth: hookQueue.hash(secret), event: Object.assign({ at: Date.now() }, body.event) });
      send(res, 202, { ok: true, status: 'queued' });
    } else problem(res, 503, 'starting', 'The relay is starting. Try again in a moment.');
    return;
  }

  const agent = authorized(req, url) || !office ? null : office.terminal.agentFor(req);
  const seat = !!(agent && office.games.isSeat(agent));
  const plays = req.method === 'POST' && m[2] === '/play';
  const tokenMay = agent && agent.channel === m[1] && tokenReaches(agent, req.method, m[2] || '', seat);
  if (!authorized(req, url) && !tokenMay && (seat || (office && plays))) { problem(res, 403, 'forbidden', seat ? 'A seat in a round only plays, with bun "$OFFICE_PLAY".' : 'Only a seat in the round that runs can play.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/tickets\/[\w-]{1,64}\/order$/.test(m[2] || '')) { problem(res, 403, 'forbidden', 'Only the person sets a ticket\'s priority and place in the work order, and a PM or Lead they let set it.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && m[2] === '/shadow') { problem(res, 403, 'person_only', 'Only the person turns shadow mode on or off.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && m[2] === '/shadow/answer') { problem(res, 403, 'forbidden', 'Only the Lead answers for the shadow of rungs 3 and 4.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && m[2] === '/settings') { problem(res, 403, 'person_only', 'Only the person changes the settings, PM trust included.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/tickets\/[\w-]{1,64}\/advice$/.test(m[2] || '')) { problem(res, 403, 'forbidden', 'Only the PM answers the check of a ticket.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && m[2] === '/pause/test-notification') { problem(res, 403, 'person_only', 'Only the person sends a test notification.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/(pause|resume)$/.test(m[2] || '')) { problem(res, 403, 'person_only', 'Only the person pauses or resumes the room, and the manager pauses it while the person allows that.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/tickets\/[\w-]{1,64}\/pm-approve$/.test(m[2] || '')) { problem(res, 403, 'forbidden', 'Only the PM approves a ticket through this route, and only for the kinds the person lists in The PM may approve.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/proposals(\/|$)/.test(m[2] || '')) { problem(res, 403, 'forbidden', 'Only the PM reads and decides the proposals. A session proposes a ticket with ticket.ts create.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/rules(\/|$)/.test(m[2] || '')) { problem(res, 403, 'person_only', 'Only the person adds, changes or removes a standing rule. A session can read the list.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/tickets\/[\w-]{1,64}\/edit$/.test(m[2] || '')) { problem(res, 403, 'forbidden', 'Only the person, the PM and the Lead edit a ticket.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && req.method === 'POST' && m[2] === '/merge') { problem(res, 403, 'forbidden', 'Only the person, and the Lead while Let the Lead merge is on, merge through the relay. Every merge passes the same checks as Autopilot\'s.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/tickets\/[\w-]{1,64}\/propose$/.test(m[2] || '')) { problem(res, 403, 'forbidden', 'Only the PM and the Lead propose to replace, merge or close a ticket, or to change its blockers. File a ticket instead.'); return; }
  if (!authorized(req, url) && agent && agent.role === 'pm' && agent.channel === m[1] && /^\/tickets\/[\w-]{1,64}\/(move|start)$/.test(m[2] || '')) { problem(res, 403, 'forbidden', 'The PM does not move or start a ticket, or change its base or kind. It edits the title and body of tickets in Triage or Ready, and with PM trust at Order or above, their priority and place.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.role === 'manager' && agent.channel === m[1]) { problem(res, 403, 'forbidden', 'The manager\'s token reaches only what the watch and the brake need: its notes, lowering the trust level, the jam log, the metrics, filing and noting tickets, and the chat board. It cannot start, move, merge or close work, or change a setting.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && m[2] === '/waits') { problem(res, 403, 'person_only', 'Only the person and the manager read the work table.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && m[2] === '/jams') { problem(res, 403, 'person_only', 'Only the person writes or reads the jam log.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && agent.channel === m[1] && /^\/lessons(\/|$)/.test(m[2] || '')) { problem(res, 403, 'person_only', 'Only the person changes a lesson. A Dev, reviewer, PM or Lead can list lessons and post a finding.'); return; }
  if (!authorized(req, url) && !tokenMay && agent && m[2] === '/floor') { problem(res, 401, 'unauthorized', 'Only the Lead can read the floor.'); return; }
  if (!authorized(req, url) && !tokenMay) { problem(res, 401, 'unauthorized', agent ? 'This session can only list and file tickets, and read and post on the chat board. Only a Lead you have let move the board can do that, and only one you have let start tickets can start one.' : (givenKey(req, url) ? 'That key is not this relay\'s key. Use the key the relay was started with (RELAY_KEY): the link bun run office prints has it, after key=.' : 'Send the relay key as "Authorization: Bearer <key>" or ?key=<key>.')); return; }
  let name = '';
  try { name = decodeURIComponent(m[1]); } catch { name = ''; }
  const rest = m[2] || '';
  if (!CHANNEL_RE.test(name)) { problem(res, 400, 'bad_channel', 'A channel name is 1 to 64 letters, numbers, dashes or underscores.'); return; }
  const ch = channel(name);

  try {
    const asked = api.requestSchema(req.method, rest);
    const body = asked ? await readJson(req) : undefined;
    const wrong = asked ? api.check(asked.schema, body, { typesOnly: true }) : [];
    if (wrong.length) { problem(res, 400, 'bad_type', wrong[0]); return; }
    const bodyOf = asked ? () => Promise.resolve(body) : readJson;
    const ctx = { port: PORT, key: KEY, agent, send, problem, readJson: bodyOf, log, command: (c, cmd) => sendCommand(channel(c), cmd) };
    for (const part of ROUTES) if (await part.handle(req, res, name, rest, ctx)) return;
    if (req.method === 'GET' && rest === '') {
      send(res, 200, { ok: true, channel: name, pagesConnected: ch.pages.length, pagesVisible: visibleCount(ch), lastSeen: ch.lastSeen,
        pending: [...ch.results.values()].filter((r) => r.status === 'pending').length, events: ch.events.length, lastEventSeq: ch.rseq });
      return;
    }
    if (req.method === 'GET' && rest === '/stream') { openStream(req, res, ch, url); return; }

    if (req.method === 'POST' && rest === '/results') {
      const body = await readJson(req);
      if (!body.id || !ch.results.has(body.id)) { problem(res, 404, 'unknown_command', 'No command with that id.'); return; }
      finish(ch, body.id, body.result && typeof body.result === 'object' ? body.result : { ok: false, error: 'bad_result', message: 'The page sent no result.' });
      send(res, 200, { ok: true });
      return;
    }
    const pm = rest.match(/^\/pages\/(\d+)$/);
    if (req.method === 'POST' && pm) {
      const body = await readJson(req);
      const page = ch.pages.find((p) => p.id === Number(pm[1]));
      if (!page) { problem(res, 404, 'unknown_page', 'No page with that id on this channel.'); return; }
      const visible = body.visible !== false;
      if (page.visible !== visible) log('page on', name, visible ? 'is on screen' : 'is hidden, so its world is paused');
      page.visible = visible;
      send(res, 200, { ok: true, page: page.id, visible });
      return;
    }
    if (req.method === 'POST' && rest === '/events') {
      const body = await readJson(req);
      addEvents(ch, Array.isArray(body.events) ? body.events : []);
      send(res, 200, { ok: true, lastEventSeq: ch.rseq });
      return;
    }

    if (req.method === 'POST' && rest === '/commands') {
      const command = Object.assign({}, await bodyOf(req));
      const wait = command.wait !== undefined ? command.wait !== false && command.wait !== 'false' : url.searchParams.get('wait') !== 'false';
      const timeout = Math.min(120, Math.max(1, Number(command.timeout || url.searchParams.get('timeout') || 30)));
      delete command.wait; delete command.timeout;
      if (!command.action || typeof command.action !== 'string') { problem(res, 400, 'bad_command', 'The body needs an "action", for example {"action": "add", "thing": "dog"}.'); return; }
      if (agent) {
        const ev = command.event && typeof command.event === 'object' ? command.event : null, sid = ev ? String(ev.session_id || '') : '';
        if (command.action !== 'hook' || !ev || !sid || (ev.hook_event_name !== 'SessionStart' && !agent.sessionId.startsWith(sid))) { problem(res, 403, 'forbidden', 'A session\'s token sends only the hooks of its own session.'); return; }
        if (ev.hook_event_name === 'SessionStart' && office && office.terminal.heldByOther(name, agent.id, sid, ev.full_session_id)) { problem(res, 403, 'forbidden', 'Another session holds that session id.'); return; }
        command.event = Object.assign({}, ev, { terminal: agent.id });
      }
      if (office && command.action === 'hook' && command.event && typeof command.event === 'object' && office.games.isSeat({ id: command.event.terminal }, name)) {
        command.event = roundSeats.quiet(command.event);
      }
      if (command.action === 'hook') {
        if (office && !localOnly(req, PORT)) {
          if (hookQueue.waiting(stateDir())) replayHooks(hookQueue.take(stateDir()));
          noteHook(name, command.event);
        }
        if (command.event && typeof command.event.hook_event_name === 'string') settled('hook:' + command.event.hook_event_name);
      }
      const id = sendCommand(ch, command);
      if (!id) { problem(res, 503, 'no_page', 'No page is connected to channel "' + name + '". Open the world with ?channel=' + name + '&key=<key>.'); return; }
      log(name, '<-', JSON.stringify(command));
      if (!wait) { send(res, 202, { ok: true, id, channel: name, status: 'pending' }); return; }
      const entry: any = await new Promise((resolve) => {
        const timer = setTimeout(() => { ch.pending.delete(id); resolve(null); }, timeout * 1000);
        ch.pending.set(id, (e) => { clearTimeout(timer); resolve(e); });
      });
      if (!entry) {
        const sent = ch.results.get(id), hidden = !!(sent && sent.page && !sent.page.visible);
        problem(res, 504, 'timeout', 'The page did not answer within ' + timeout + ' seconds. ' + (hidden
          ? 'Its tab is hidden, so the world is paused. Bring the world\'s tab to the front.'
          : 'The world only runs while its page is on screen.'), { id, pageHidden: hidden });
        return;
      }
      log(name, '->', JSON.stringify(entry.result));
      send(res, 200, reply(entry, ch));
      return;
    }
    const cm = rest.match(/^\/commands\/([0-9a-f-]{36})$/);
    if (req.method === 'GET' && cm) {
      const entry = ch.results.get(cm[1]);
      if (!entry) { problem(res, 404, 'unknown_command', 'No command with that id.'); return; }
      send(res, 200, entry.status === 'done' ? Object.assign({ status: 'done' }, reply(entry, ch)) : { ok: true, id: entry.id, status: 'pending' });
      return;
    }
    if (req.method === 'GET' && rest === '/events') {
      const since = Number(url.searchParams.get('since') || 0);
      const types = (url.searchParams.get('types') || '').split(',').map((s) => s.trim()).filter(Boolean);
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit') || 200)));
      const list = ch.events.filter((e) => e.rseq > since && (!types.length || types.includes(e.type))).slice(0, limit);
      send(res, 200, { ok: true, channel: name, events: list, lastEventSeq: ch.rseq });
      return;
    }
    problem(res, 404, 'not_found', 'Unknown route. See RELAY.md.');
  } catch (err) {
    if (err.status === 413) res.setHeader('Connection', 'close');
    problem(res, err.status || 500, err.status ? 'bad_request' : 'error', err.message);
  }
}

import * as hookQueue from './hook-queue.ts';
import * as hook from './office-hook.ts';
import { localOnly } from './local-only.ts';
const stateDir = () => state.dir();
let hooksOpen = false;
const earlyHooks: any[] = [];
function noteHook(name, event) {
  for (const k of ['terminal', 'tasks', 'prComments', 'huddles', 'reviews', 'coo', 'security', 'acceptanceRun', 'chat']) office[k].noteHook(name, event);
  if (office) office.workflowPush.noteHook(name, event);
}
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
function replayHooks(entries) {
  let applied = 0;
  for (const e of entries) {
    let to;
    try { to = new URL(e.to); } catch (err) { continue; }
    const cm = to.pathname.match(/^\/channels\/([^/]+)\/commands$/);
    if (!cm || !LOCAL.has(to.hostname) || Number(to.port) !== PORT) continue;
    let name;
    try { name = decodeURIComponent(cm[1]); } catch (err) { continue; }
    if (!CHANNEL_RE.test(name)) continue;
    const event = Object.assign({}, e.event);
    if (e.auth !== hookQueue.hash(KEY)) {
      const t = office.terminal.everyone().find((x) => x.token && hookQueue.hash(x.token) === e.auth), sid = String(event.session_id || '');
      if (!t || t.channel !== name || !sid || (event.hook_event_name !== 'SessionStart' && !t.sessionId.startsWith(sid))) continue;
      event.terminal = t.id;
    }
    noteHook(name, event);
    sendCommand(channel(name), { action: 'hook', event, source: 'claude-code' });
    applied++;
  }
  if (entries.length) log('Hooks sent while the relay was away: applied ' + applied + ' of ' + entries.length + '.');
}

const server = http.createServer((req, res) => { handle(req, res).catch((err) => problem(res, 500, 'error', err.message)); });
async function upgrade(req, socket, head) {
  const { refuse, wantsSocket } = websocket;
  const url = new URL(req.url, 'http://relay');
  const m = url.pathname.match(/^\/channels\/([^/]+)\/terminals\/([0-9a-f]{12})\/keys$/);
  if (!m || !office) { refuse(socket, 404, 'Not Found', 'not_found', 'There is nothing here.'); return; }
  if (REMOTE && REMOTE.applies(req) && !await REMOTE.allows(req)) { refuse(socket, 403, 'Forbidden', 'forbidden', 'Forbidden'); return; }
  if (held(req, url)) { refuse(socket, 429, 'Too Many Requests', 'too_many_wrong_keys', HELD_WORDS); return; }
  let name = '';
  try { name = decodeURIComponent(m[1]); } catch { name = ''; }
  if (!authorized(req, url) && !office.terminal.takeTicket(url.searchParams.get('ticket'), name, m[2])) { refuse(socket, 401, 'Unauthorized', 'unauthorized', 'Send the relay key as "Authorization: Bearer <key>" or ?key=<key>, or a ticket from POST /terminals/{id}/keys-ticket as ?ticket=.'); return; }
  if (!CHANNEL_RE.test(name)) { refuse(socket, 400, 'Bad Request', 'bad_channel', 'A channel name is 1 to 64 letters, numbers, dashes or underscores.'); return; }
  if (!wantsSocket(req)) { refuse(socket, 426, 'Upgrade Required', 'upgrade_required', 'This route is a WebSocket. Send an Upgrade: websocket request.'); return; }
  office.terminal.keys(req, socket, head, name, m[2], PORT);
}
server.on('upgrade', (req, socket, head) => { upgrade(req, socket, head).catch((err) => { try { websocket.refuse(socket, 500, 'Internal Server Error', 'error', err.message); } catch (e) { socket.destroy(); } }); });
server.on('error', (err: any) => {
  if (err.code === 'EADDRINUSE') {
    console.error('Port ' + PORT + ' is already in use, probably by a relay that is still running.');
    console.error('Stop it (find it with: lsof -i :' + PORT + '), or start this one on another port, for example: PORT=' + (PORT + 1) + ' bun run relay');
  } else {
    console.error('The relay could not start: ' + err.message);
  }
  process.exit(1);
});
server.listen(PORT, HOST, async () => {
    console.log('Relay on http://' + HOST + ':' + PORT + ', on Bun ' + process.versions.bun);
    const shown = process.stdout.isTTY || process.env.RELAY_STDOUT_TTY === '1';
    const keyFile = path.join(stateDir(), 'relay-key');
    if (shown) console.log('Key: ' + KEY + (KEY_GIVEN ? '' : '  (random; set RELAY_KEY to choose one)'));
    else {
      let saved = false;
      if (!KEY_GIVEN && office) {
        try { fs.mkdirSync(stateDir(), { recursive: true }); fs.writeFileSync(keyFile, KEY + '\n', { mode: 0o600 }); fs.chmodSync(keyFile, 0o600); saved = true; }
        catch (e) { console.log('The relay key could not be saved to ' + keyFile + ': ' + e.message); }
      }
      console.log('Key: hidden (this output is not a terminal' + (KEY_GIVEN ? '; it is the RELAY_KEY you set)' : '; it is random, ' + (saved ? 'read it from ' + keyFile : 'set RELAY_KEY to choose one') + ')'));
    }
    for (const w of ONE ? [ONE] : worlds()) console.log('Open ' + w.name + ': http://localhost:' + PORT + '/' + w.dir + '/?channel=' + encodeURIComponent(w.channel) + '&key=' + (shown ? KEY : '<your relay key>'));
    if (WEBHOOK_URL) console.log('Webhook: ' + WEBHOOK_URL + ' for ' + WEBHOOK_TYPES.join(', '));
    if (!office) return;
    const { terminal, chat, sessions, reviews, autopilot, checkouts, leadCheck, pmSort } = office;
    if (terminal.ENABLED) console.log('Claude Code panel: on, for the room page on this computer only.');
    chat.started();
    if (terminal.ENABLED) {
      try { await terminal.connectHost(log); } catch (e) { console.error(e.message); process.exit(1); }
    }
    await office.oldRelays.begin({ port: PORT, defaultPort: (ONE && ONE.port) || 8787, host: HOST, world: WORLD, log });
    sessions.restoreAll({ port: PORT, key: KEY, log, command: (c, cmd) => sendCommand(channel(c), cmd) });
    sessions.startLead(LEAD_CHANNEL, { port: PORT, key: KEY, log, command: (c, cmd) => sendCommand(channel(c), cmd) });
    office.pmSeat.begin(LEAD_CHANNEL, { port: PORT, key: KEY, log, command: (c, cmd) => sendCommand(channel(c), cmd) });
    office.managerSeat.begin(LEAD_CHANNEL, { port: PORT, key: KEY, log, command: (c, cmd) => sendCommand(channel(c), cmd) });
    office.metrics.useReady(office.tickets.readySampleOf);
    office.metrics.start(LEAD_CHANNEL);
    office.spendCap.start(LEAD_CHANNEL);
    reviews.begin({ port: PORT, key: KEY, log, command: (c, cmd) => sendCommand(channel(c), cmd) });
    office.workflowPush.begin();
    autopilot.begin({ port: PORT, key: KEY, log, command: (c, cmd) => sendCommand(channel(c), cmd) });
    office.update.begin({ port: PORT, key: KEY, log });
    office.prWatch.begin({ log });
    office.refused.begin({ log });
    office.idleDev.begin({ log });
    if (databaseUrl()) backup.begin(databaseUrl());
    office.mechanic.begin({ log });
    office.ladder.begin({ log });
    office.leftoversWatch.begin({ log });
    office.wipSnapshots.begin({ log, list: () => office.tasks.channels().flatMap((ch) => office.tasks.list(ch)).filter((t) => t.worktree && t.repo && t.state !== 'done').map((t) => ({ id: t.id, folder: t.worktree, repo: t.repo })) });
    office.oldCheckouts.begin({
      log,
      tasks: () => office.tasks.channels().flatMap((ch) => office.tasks.list(ch)).map((t) => ({ id: t.id, state: t.state, repo: t.repo, worktree: t.worktree, branch: t.branch, pr: t.pr, doneAt: office.oldCheckouts.doneAtOf(t) })),
      prState: (t) => office.oldCheckouts.prStateOf(t),
      busy: (folder) => !!(terminal.runningIn(folder) || terminal.leadIn(folder)),
    });
    office.overlap.begin({ log });
    office.stuckJobs.begin();
    office.managerWatch.begin({ log });
    office.tasks.begin({ log });
    office.ready.begin({ log });
    office.failures.begin();
    office.flake.begin();
    office.networkRerun.begin();
    office.ciCancelled.begin();
    office.mainRed.begin();
    office.mainRevert.begin();
    office.swarm.begin({ port: PORT, key: KEY, log, command: (c, cmd) => sendCommand(channel(c), cmd) });
    office.rollbackSignals.begin();
    office.leadStuck.begin();
    office.needsAlert.begin();
    office.gates.begin();
    office.quietRoom.begin();
    office.epics.begin();
    office.storeHealth.begin();
    buildingBeacon.begin({ key: KEY, items: () => office.needsYou.itemsOf(LEAD_CHANNEL, Date.now()).shown });
    office.awake.begin({ log });
    hooksOpen = true;
    try { const n = hook.dropStaleHooks(); if (n) log('Took ' + n + ' stale office-hook.js hooks out of the global Claude settings.'); } catch (e) { log('Could not clean the global hook settings: ' + e.message); }
    replayHooks(hookQueue.take(stateDir()).concat(earlyHooks.splice(0)).sort((a, b) => a.event.at - b.event.at));
    setTimeout(() => replayHooks(hookQueue.take(stateDir())), 3000).unref();
    hookQueue.watch(stateDir(), () => replayHooks(hookQueue.take(stateDir())));
    office.stuck.begin();
    office.spinWatch.begin();
    office.stuckWatch.begin();
    office.promptLimit.begin({ everyone: office.terminal.everyone, refuse: office.terminal.refusePermission, answer: office.terminal.answerQuestion });
    office.githubPass.begin();
    leadCheck.begin();
    pmSort.begin();
    checkouts.sweep().catch((e) => log('Could not tidy the checkouts: ' + e.message));
  });

const stopAll = () => { if (office) { office.awake.release(); office.terminal.close(); } };
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, async () => { (await import('./room-health.ts')).stopping(); stopAll(); const told = buildingBeacon.close(); if (!await store.flushWithin(store.inUse(), 5000)) console.error('The store did not finish its writes (in 5 seconds, or it failed), so the worker exits without them.'); await told; process.exit(0); });
process.on('exit', stopAll);
const supervisor = process.ppid;
setInterval(() => { if (process.ppid !== supervisor) { log('The supervisor is gone, so the relay stops.'); stopAll(); buildingBeacon.close().then(() => process.exit(0)); } }, 2000).unref();
