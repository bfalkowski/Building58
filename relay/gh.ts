// The one door to GitHub for the relay (T-264). GitHub gives an account 5000 core API calls an hour, shared by
// every room on it, and the relay's timers used it up. Everything that runs gh goes through here (exec or run),
// except relay/container-setup.ts, which signs gh in once at start (relay/test/gh-one-door.test.ts), so that:
//   - each call is counted by kind and by PR, and a line saying so is logged every few minutes;
//   - one PR lookup is shared: the checks that want a PR's state ask pr(), which asks gh once for every field
//     any of them wants, and keeps the answer for a few seconds, or for minutes while the PR waits on the person;
//   - the relay backs off as the hour's calls run out: it reads gh api rate_limit (which costs no call) every
//     minute, for core and GraphQL (gh pr view spends GraphQL), whichever is lower, and reads X-RateLimit-Remaining, -Limit and -Reset
//     from each page of a list it asks for (pages, gh api -i), whichever is lower. It polls less often below half, a quarter and a tenth left.
//   - the request budget (T-1951 part 2): under 20 percent of the limit left, until the reset, exec sends only writes (a merge, a comment, a label,
//     a post) and the reads that ask for the reserve (opts.reserve, Autopilot's fresh read before a merge), and paused() is true, so the timers
//     make no background read. At 0 left, exec sends no request at all (but the free rate_limit read) until the reset time, and there is no retry:
//     a refused call fails at once with a line saying when it starts again, and the first call at or after the reset goes out. At 0 the relay makes
//     one push through relay/alert.ts for that window (the reset time names the window; a restart may make it once more), and limitOf() gives the
//     Needs you item (relay/needs-you.ts), which is gone at the reset. The push module of 1927 replaces alert.ts when it lands.
//   - a read of a list (pages) sends the ETag it last got for that URL and page as If-None-Match, and keeps the body: GitHub answers 304 with no body, a 304 costs no
//     call against the limit, and the kept body is read again. The cache is keyed by command, full URL and page, holds at most 300 pages and 24 MB, and drops a page after an hour.
// A call a person or a session asked for (a merge, a comment, a label) always goes through, and so does Autopilot's fresh read of a PR just before it merges (pr with reserve: true), which spends the last calls.
import { execFile } from 'child_process';
import fs from 'fs';
import * as alert from './alert.ts';

const GH = process.env.GH_CMD || 'gh';
const FIELDS = 'state,headRefOid,mergeable,mergeStateStatus,statusCheckRollup,mergedAt,body';
const FRESH_MS = process.env.RELAY_GH_FRESH_MS ? Math.max(0, Number(process.env.RELAY_GH_FRESH_MS) || 0) : 8000;
const QUIET_MS = FRESH_MS ? 5 * 60 * 1000 : 0;
const FILES_MS = QUIET_MS;
const LIMIT_EVERY_MS = 60 * 1000;
const REPORT_EVERY_MS = 5 * 60 * 1000;
const KEEP_MS = 10 * 60 * 1000;

const calls = [];
let made = 0;
const prOf = (args) => (args.join(' ').match(/(?:\/pull\/|\bpulls?\/|\bpr \w+ )(\d+)/) || [])[1] || null;
const kindOf = (args) => (args[0] === 'api' ? 'api ' + String(args.find((a, i) => i > 0 && !a.startsWith('-') && !/^(--method|-X|--input|-f|-F|-H|--jq|-q)$/.test(args[i - 1])) || '').replace(/^\//, '').replace(/^repos\/[^/]+\/[^/]+\//, '').replace(/\d+/g, 'N').split('?')[0] : args.slice(0, 2).join(' '));
const taps = [];
const tap = (fn) => { taps.push(fn); };
function count(args) {
  const at = Date.now();
  made++;
  const sort = sortOf(args);
  for (const fn of taps) { try { fn(sort, at); } catch (e) { console.error('A GitHub call counter failed: ' + e.message); } }
  calls.push({ at, kind: kindOf(args), pr: prOf(args) });
  while (calls.length && calls[0].at < at - KEEP_MS) calls.shift();
}
function usage(minutes) {
  const since = Date.now() - (minutes || 5) * 60 * 1000, kinds = {}, prs = {};
  let total = 0;
  for (const c of calls) {
    if (c.at < since) continue;
    total++;
    kinds[c.kind] = (kinds[c.kind] || 0) + 1;
    if (c.pr) prs['#' + c.pr] = (prs['#' + c.pr] || 0) + 1;
  }
  return { total, kinds, prs };
}
const top = (o) => Object.entries<number>(o).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => k + ' ' + n).join(', ');

const WRITES = ['merge', 'close', 'reopen', 'comment', 'edit', 'ready', 'review'];
function dropAfterWrite(args) {
  if (args[0] !== 'pr' || !WRITES.includes(args[1]) || !args[2]) return;
  views.delete(args[2]);
  flights.delete(args[2]);
  kept.clear();
}
const WRITE_VERBS = ['merge', 'close', 'reopen', 'comment', 'edit', 'ready', 'review', 'create', 'delete', 'lock', 'unlock', 'rerun', 'cancel', 'run', 'set', 'add', 'remove'];
const isWrite = (args) => (args[0] === 'api'
  ? (args[1] === 'graphql' ? args.some((a) => /^(query|q)=\s*mutation\b/.test(a)) : args.some((a, i) => (/^(-X|--method)$/i.test(a) && !/^get$/i.test(args[i + 1] || '')) || (i > 0 && /^(--input|-f|-F|--field|--raw-field)$/.test(a))))
  : WRITE_VERBS.includes(args[1]));
const SORTS = ['list', 'comments', 'read', 'write', 'merge'];
function sortOf(args) {
  const route = args[0] === 'api' ? String(args.find((a, i) => i > 0 && !a.startsWith('-') && !/^(--method|-X|--input|-f|-F|-H|--jq|-q)$/.test(args[i - 1])) || '').split('?')[0].replace(/\/+$/, '') : '';
  if (args[0] === 'pr' && args[1] === 'merge') return 'merge';
  if (args[0] === 'api' && isWrite(args) && /\/merge$/.test(route)) return 'merge';
  if (isWrite(args)) return 'write';
  if (args.includes('--comments') || /\/comments\b/.test(route)) return 'comments';
  if (args[1] === 'list') return 'list';
  if (args[0] === 'api' && args[1] !== 'graphql') { const last = route.split('/').pop() || ''; return /^(\d+|[0-9a-f]{40}|rate_limit)$/.test(last) ? 'read' : 'list'; }
  return 'read';
}
const hhmm = (at) => new Date(at).toISOString().slice(11, 16) + 'Z';
function stopped(args, reserve) {
  if (args[0] === 'api' && args[1] === 'rate_limit') return '';
  const reset = budget.reset;
  if (budget.remaining === null || !budget.limit || !reset || Date.now() >= reset) return '';
  if (budget.remaining <= 0) return 'GitHub\'s request limit is used up, so the relay sends no request until ' + hhmm(reset);
  if (budget.remaining / budget.limit < LOW_SHARE && !reserve && !isWrite(args)) return 'GitHub\'s request limit is under ' + LOW_SHARE * 100 + ' percent, so the relay sends only writes until ' + hhmm(reset);
  return '';
}
function exec(args, { cwd, timeout = 30000, maxBuffer = 16 * 1024 * 1024, input, quiet, cmd, signal, reserve }: Record<string, any> = {}): Promise<any> {
  const why = stopped(args, reserve);
  if (why) { announce(); return Promise.resolve({ err: Object.assign(new Error(why), { code: 'RATE_BUDGET' }), stdout: '', stderr: why }); }
  if (!quiet) count(args);
  return new Promise((resolve) => {
    const child = execFile(cmd || GH, args, { cwd: cwd && fs.existsSync(cwd) ? cwd : undefined, timeout, maxBuffer, signal, env: Object.assign({}, process.env, { GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' }) }, (err, stdout, stderr) => { dropAfterWrite(args); resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }); });
    if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(input || ''); }
  });
}
const said = (r) => (r.err.code === 'ENOENT' ? 'gh is not installed' : r.err.killed ? 'gh did not answer in time' : String(r.stderr || r.err.message).trim().split('\n')[0].slice(0, 200) || 'gh failed');
async function run(args, opts?): Promise<any> {
  const r = await exec(args, opts);
  if (r.err) throw new Error(said(r));
  return r.stdout;
}

const LOW_SHARE = 0.2;
const budget = { remaining: null, limit: null, reset: null };
let announced = null;
function limitOf(now = Date.now()) {
  return budget.remaining !== null && budget.remaining <= 0 && budget.reset && now < budget.reset ? { reset: budget.reset } : null;
}
const limitPush = (reset) => ({ title: 'GitHub limit hit', body: 'Nothing to do: the relay starts again by itself at ' + hhmm(reset) + '.' });
function announce() {
  const at = limitOf();
  if (!at || announced === at.reset) return;
  announced = at.reset;
  const m = limitPush(at.reset);
  alert.send(m.body, undefined, { title: m.title }).catch(() => false);
}
function readHeaders(head) {
  const remaining = Number(head['x-ratelimit-remaining']), limit = Number(head['x-ratelimit-limit']), reset = Number(head['x-ratelimit-reset']) * 1000;
  if (head['x-ratelimit-remaining'] === undefined || !Number.isFinite(remaining) || !(limit > 0) || !Number.isFinite(reset)) return;
  const live = budget.remaining !== null && budget.reset && Date.now() < budget.reset;
  if (live && remaining / limit > budget.remaining / budget.limit) return;
  Object.assign(budget, { remaining, limit, reset });
  announce();
}
async function readLimit() {
  const r = await exec(['api', 'rate_limit'], { timeout: 10000, quiet: true });
  if (r.err) return;
  try {
    const res = JSON.parse(r.stdout).resources;
    const tight = ['core', 'graphql'].map((k) => res[k]).filter((x) => x && Number.isFinite(x.remaining) && x.limit > 0).sort((a, b) => a.remaining / a.limit - b.remaining / b.limit)[0];
    if (tight) { Object.assign(budget, { remaining: tight.remaining, limit: tight.limit, reset: tight.reset * 1000 }); announce(); }
  } catch (e) { return; }
}
function spacing() {
  if (budget.remaining === null) return 1;
  if (budget.reset && Date.now() > budget.reset) return 1;
  const share = budget.remaining / budget.limit;
  return share >= 0.5 ? 1 : share >= 0.25 ? 2 : share >= 0.1 ? 4 : 8;
}
function paused() {
  return budget.remaining !== null && !!budget.limit && budget.remaining / budget.limit < LOW_SHARE && !!budget.reset && Date.now() < budget.reset;
}
const budgetNote = () => (budget.remaining === null ? '' : ' ' + budget.remaining + ' of ' + budget.limit + ' calls left' + (spacing() > 1 ? ', polling ' + spacing() + ' times slower' : '') + (paused() ? ', paused until ' + new Date(budget.reset).toISOString().slice(11, 16) + 'Z' : '') + '.');

const waiters = [];
const waiting = (fn) => waiters.push(fn);
const onPerson = (pr) => waiters.some((fn) => { try { return !!fn(pr); } catch (e) { return false; } });
const freshMs = (pr) => Math.round((onPerson(pr) ? QUIET_MS : FRESH_MS) * spacing());

const views = new Map(), flights = new Map(), listings = new Map();
function pr(link, cwd?, opts?) {
  const o = opts || {};
  const now = Date.now(), have = views.get(link);
  const age = have ? now - have.at : Infinity;
  const held = paused() && !(o.fresh && o.reserve);
  if (have && !o.fresh && (age < freshMs(link) || (have.until && now < have.until) || paused())) return Promise.resolve(have.value);
  if (held) return Promise.reject(new Error('GitHub\'s hourly limit is nearly used up, so the relay waits until ' + new Date(budget.reset).toISOString().slice(11, 16) + 'Z'));
  if (flights.has(link) && !o.fresh) return flights.get(link);
  const p = run(['pr', 'view', link, '--json', FIELDS], { cwd, timeout: 30000, reserve: !!(o.fresh && o.reserve) }).then((out) => {
    const value = JSON.parse(out);
    if (flights.get(link) === p) views.set(link, { at: Date.now(), value });
    return value;
  }).finally(() => { if (flights.get(link) === p) flights.delete(link); });
  flights.set(link, p);
  return p;
}
const kept = new Map(), sharing = new Map();
async function shared(key, link, fetch) {
  const have = kept.get(key);
  if (have && (Date.now() - have.at < freshMs(link) || paused())) return have.value;
  if (paused()) return { held: 'GitHub\'s hourly limit is nearly used up, so the relay waits until ' + new Date(budget.reset).toISOString().slice(11, 16) + 'Z' };
  if (sharing.has(key)) return sharing.get(key);
  const p = fetch().then((value) => {
    if (value === null || (value && !value.failed)) kept.set(key, { at: Date.now(), value });
    return value;
  }).finally(() => { if (sharing.get(key) === p) sharing.delete(key); });
  sharing.set(key, p);
  return p;
}
const SLOWER = 4;
const due = (lastAt, everyMs, link?) => Date.now() - (lastAt || 0) >= everyMs * (spacing() * (onPerson(link) ? SLOWER : 1) - 0.5);
function forget(link) { views.delete(link); }
function seed(link, value, ttlMs) { views.set(link, { at: Date.now(), value, until: Date.now() + ttlMs }); }

async function files(link, head, cwd?) {
  const m = link.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/);
  const have = listings.get(link);
  if (have && head && have.head === head && Date.now() - have.at < FILES_MS) return have.files;
  const out = await run(['api', '--paginate', '--slurp', 'repos/' + m[1] + '/pulls/' + m[2] + '/files?per_page=100'], { cwd });
  const list = JSON.parse(out).flat().flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
  if (head) listings.set(link, { head, files: list, at: Date.now() });
  return list;
}

async function diff(link, cwd?) {
  return run(['pr', 'diff', link], { cwd });
}

const ETAG_MAX = 300, ETAG_BYTES = 24 * 1024 * 1024, ETAG_KEEP_MS = 60 * 60 * 1000, MAX_PAGES = 100;
const etags = new Map();
let etagBytes = 0, notModified = 0;
function etagDrop(key) {
  const x = etags.get(key);
  if (x) { etagBytes -= x.body.length; etags.delete(key); }
}
function etagKeep(key, etag, body, next) {
  etagDrop(key);
  if (!etag || body.length > ETAG_BYTES / 4) return;
  etags.set(key, { etag, body, next, at: Date.now() });
  etagBytes += body.length;
  for (const [k, x] of etags) {
    if (etags.size <= ETAG_MAX && etagBytes <= ETAG_BYTES && Date.now() - x.at < ETAG_KEEP_MS) break;
    etagDrop(k);
  }
}
function headOf(stdout) {
  const text = stdout.replace(/\r\n/g, '\n'), at = text.indexOf('\n\n');
  const lines = (at < 0 ? text : text.slice(0, at)).split('\n');
  const status = Number((/^HTTP\/\S+\s+(\d{3})/.exec(lines[0]) || [])[1]) || 0, head: Record<string, string> = {};
  for (const l of lines.slice(1)) { const i = l.indexOf(':'); if (i > 0) head[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
  return { status, head, body: at < 0 ? '' : text.slice(at + 2) };
}
async function pages(route, opts: Record<string, any> = {}): Promise<any> {
  const out = [];
  for (let n = 1; n <= MAX_PAGES; n++) {
    const url = route + (route.includes('?') ? '&' : '?') + 'page=' + n, key = (opts.cmd || GH) + ' ' + url;
    const have = etags.get(key);
    if (have && Date.now() - have.at >= ETAG_KEEP_MS) etagDrop(key);
    const known = etags.get(key);
    const r = await exec(['api', '-i', ...(known ? ['-H', 'If-None-Match: ' + known.etag] : []), url], opts);
    const got = headOf(r.stdout);
    readHeaders(got.head);
    let body, next;
    if (got.status === 304 && known) {
      notModified++;
      known.at = Date.now();
      etags.delete(key);
      etags.set(key, known);
      body = known.body;
      next = known.next;
    } else if (r.err || got.status < 200 || got.status > 299) {
      etagDrop(key);
      return { err: r.err || new Error('HTTP ' + got.status), stdout: got.body, stderr: r.stderr };
    } else {
      body = got.body.trim();
      next = /rel="next"/.test(got.head.link || '');
      etagKeep(key, got.head.etag, body, next);
    }
    try { out.push(JSON.parse(body)); } catch (e) { return { err: new Error('gh api ' + route + ' did not print JSON'), stdout: '', stderr: 'gh sent something unreadable' }; }
    if (!next) return { pages: out };
  }
  return { pages: out };
}

function report() {
  const u = usage(5);
  if (u.total) console.log(new Date().toISOString().slice(11, 19), 'GitHub calls in the last 5 minutes: ' + u.total + ' (' + top(u.kinds) + (notModified ? '; ' + notModified + ' unchanged reads answered 304' : '') + '; by PR ' + (top(u.prs) || 'none') + ').' + budgetNote());
}
if (process.env.RELAY_GH_BUDGET !== 'off') {
  setInterval(() => { readLimit().catch(() => {}); }, LIMIT_EVERY_MS).unref();
  setInterval(report, REPORT_EVERY_MS).unref();
}

const notModifiedCount = () => notModified;
const madeCount = () => made;
export { sortOf, SORTS, tap, madeCount as made, notModifiedCount as notModified, pages, seed, due, count, exec, run, said, pr, shared, forget, files, diff, usage, spacing, paused, waiting, onPerson, readLimit, budget, limitOf, limitPush, FIELDS };
