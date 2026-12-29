// A ticket store on GitHub issues, through `gh api`, so it uses your gh login and needs no new key.
// It is off unless the relay starts with RELAY_TICKET_STORE=relay/ticket-stores/github.ts.
//
// RELAY_TICKET_REPO says which repo keeps a channel's tickets:
//   RELAY_TICKET_REPO=owner/repo                       the room channel
//   RELAY_TICKET_REPO=office=owner/repo,demo=owner/b   one repo for each channel named; others have none
// A channel with no repo has no tickets and cannot file one. Two channels cannot name one repo: tasks
// belong to a channel, so the other channel would see a started ticket with no task and offer Start again.
//
// How a ticket is kept:
//   id         the issue number, as text
//   title      the issue's title
//   body       the issue's body, with a hidden note at the end for what GitHub has no place for
//              (repo, base, createdBy and anything else the relay gives it). The relay signs the note
//              and the issue number with a key kept on this computer (RELAY_TICKET_KEY_FILE,
//              github-store.key in the state folder, or RELAY_TICKET_KEY in the room's .env, which wins and
//              is the same on every machine that runs the room), and reads a note only when the signature holds.
//              Otherwise the ticket's repo is RELAY_TICKET_FOLDER (by default the folder that holds
//              this code), it has no base, so it starts from that folder's branch, and createdBy is the
//              issue's author on GitHub. A note that does not check is kept as it is on every write, except
//              a write the person makes (update with { person: true }), which signs a new note. unreadNotes(project)
//              says which tickets hold a signed note this key cannot check, and the relay logs that once.
//   approvedAt    when a person (or the Lead) approves, the note keeps the time, so Autopilot can tell an old approval.
//   approvedText  when a person (or the Lead) approves, the note keeps a hash of the title and of the body as read
//              then. A read whose title or body no longer matches shows the ticket in Triage with no approval and with
//              changedOnGitHub: { fields: ['title', 'body'] }, until it is approved again (which stores the new hash)
//              or rejected. A ticket approved before this has no hash: the first read takes its text as approved and
//              writes the hash. GitHub has no conditional update for an issue, so the write is read back: if the
//              title or body is not what was hashed, the hash is dropped and the ticket goes to Triage. An edit
//              made between the check and the write is overwritten by the write and cannot be seen.
//              After the read-back the store settles ticket-approval:kept:<n>, :undone:<n> or :failed:<n> (relay/settled.ts), so a test edits only after that.
//              A ticket that has started, or closed, is not checked.
//   builtFrom  when a ticket starts (update with builtFrom: { title, body }, the text the Dev is briefed with), the note
//              keeps the time and a hash of that text: builtFrom: { at, title, body }. Read back while the ticket is
//              started, a title or body that no longer matches adds changedSinceStart: { fields }. Sending the change
//              to the Dev writes builtFrom again with the new text, which clears it. It reuses approvedText's hashes.
//   repo       the note keeps the repo by its GitHub name, owner/name, read from the folder's origin, so
//              the tickets do not name a folder on one computer. Read back, the name becomes this
//              computer's clone of it: RELAY_TICKET_FOLDER if that is a clone of it, or else the folder of
//              that name in RELAY_REPOS_DIR (by default the folder that holds RELAY_TICKET_FOLDER) whose
//              origin is that repo. A note from before that names a folder this computer does not have is
//              read the same way, by the folder's name. A folder whose origin is not on GitHub is kept as
//              a folder.
//   status     triage, ready, parked and started are the labels office:triage, office:ready, office:parked, office:started.
//              done is closed as completed, and rejected is closed as not planned.
//   kind       the relay's note keeps it. A note with no kind takes it from the label kind:<kind> when the label
//              names one kind the room knows (docs, tests, bug, feature, jam), so a ticket filed on GitHub has one. Two
//              kind labels with feature among them make it feature. The label kind:feature always wins, even over a
//              kind in the note, so a feature waits for the person. The next write keeps the kind in the note, and a write with no kind takes the known kind labels off.
//   priority   the label office:priority-high, -normal or -low
//   blockedBy  GitHub's issue dependencies. A blocker that is not an issue in the repo stays in the note.
//   close comment  update(project, id, changes, { closeNote }) posts closeNote (relay/close-comment.ts) as a plain comment, with no note marker,
//              when the write turns an open issue into a closed one, so the issue page links the PR. A write to an issue
//              that is already closed posts nothing, so a second close does not post twice. A failed post is logged, and the close stands.
//   one write at a time  update() for one issue waits for the update before it, then reads the issue again; if the issue
//              already has the title, body, labels and state the write would send, it sends no PATCH (so two closes
//              of one issue send one, and GitHub's 422 for the second never comes). Updates to different issues run together.
//              A GitHub error keeps its message, with its resource, field and code, in the log line.
//   issueUrl   the issue's page on GitHub, read from GitHub each time and never written into the note.
//   notes      the issue's comments that begin with a note marker the relay signed with the same key: who wrote
//              the note, and the text after it. A comment without a marker that checks is not a note, so what
//              someone types on GitHub never reaches a brief. A note's time is the comment's. The relay reads
//              comments again only when the issue's updated time or comment count changes.
// The labels are made the first time they are needed. An issue is a ticket only if it has an office:
// label, so someone who can label the repo's issues can file one on GitHub by adding office:triage.
//
// list() is cached for RELAY_TICKET_CACHE_MS (10 seconds by default). After that the Board gets the
// cached list at once while a new one is fetched, so a change made on GitHub shows a poll later.
// What the relay writes through this store shows at once. A read that waits for the first list may take an
// options.signal. Readers share one refresh. When the signal aborts, that reader stops waiting and fails at once; the
// gh child is killed only if no other reader (the Board, or the background refresh after the cache ages) still waits
// on that refresh. Only the list's own gh call is covered, not the per-issue blocker and note reads after it.
//
// The first time a refresh or a get reads an issue it has not seen, and not on the first read after the relay starts, the
// store checks it against the open tickets with likelyTwins (relay/ticket-twins.ts). A ticket with twins
// carries them as likely on every read after that, and the check is never run for it again. A ticket the relay
// filed through this store is never checked here: the relay checks it when it files it.
//
// A ticket's blockers cost one request each, so the store keeps what it read for each issue and reads
// them again only when the issue's updated time or GitHub's blocker counts in the list have changed.
// The copies are saved to github-cache.json beside the key (options.cacheFile) after each refresh that changed them, with a hash of the
// signing key: a file saved under another key is not used. A restart then reads the comments and the blockers only of tickets whose
// updated time or counts changed since. Only the first start, or one with no saved file, reads the comments and the blockers of
// every ticket that has any. A read that fails does not stop the others: each one's copy is kept and saved, so the next try reads only the ones that failed. A refresh does that for up to 8 tickets at once (options.readsAtOnce), not one by one, so
// a cold start of several hundred tickets takes a fraction of the time. The Board is built when all of them are in: until
// then the room page shows Loading (office/tickets.js), and a read that fails shows its words on the Board (relay/board-push.ts).
// An update reads them fresh before it writes, so it never changes blockers from an old copy.
// The built tickets and the since time are saved in the same file, under the same key check, so the first list after a restart asks
// only for what changed since the saved time and the full list comes after RELAY_TICKET_FULL_READ_MS as usual. A saved ticket is
// replaced when the list returns it. Comments of closed tickets are still read: they cost one request once, are kept by the
// stamp above, and a closed ticket's notes show on the Board.
// What the relay writes is kept the same way, with the time GitHub gave the write.
//
// A write to an issue that fails waits before its next try: RELAY_TICKET_RETRY_MS (15 seconds) after the
// first failure, then twice as long each time, up to RELAY_TICKET_RETRY_CAP_MS (5 minutes). A write in that
// wait asks GitHub nothing and fails at once. writeErrors(project) names each issue whose last write failed:
// { id, what, message, tries, at, nextAt }, where message is what GitHub said. A write that goes through clears it,
// and so does a read of the issue that shows what the write wanted, such as an issue closed by hand, or that comes
// after the wait. The tries are kept until a write goes through, so the next failure waits longer still.
import { keepLines, oneLine, noHidden } from '../clean.ts';
import { execFileSync } from 'child_process';
import * as door from '../gh.ts';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as state from '../state.ts';
import { settled } from '../settled.ts';
import * as store from '../store.ts';
import { likelyTwins } from '../ticket-twins.ts';

const STATUS_LABELS = { triage: 'office:triage', ready: 'office:ready', parked: 'office:parked', started: 'office:started' };
const PRIORITIES = ['high', 'normal', 'low'];
const KIND_PREFIX = 'kind:';
const LABEL_KINDS = ['docs', 'tests', 'bug', 'feature', 'jam'];
const COLORS = { 'office:triage': 'fbca04', 'office:ready': '0e8a16', 'office:parked': 'bfd4f2', 'office:started': '1d76db', 'office:priority-high': 'd93f0b', 'office:priority-normal': 'c5def5', 'office:priority-low': 'ededed' };
const MAX_TITLE = 80, MAX_BODY = 8000;
const LABEL_EXISTS = 422;
const ISSUE_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/;
const NATIVE = ['id', 'title', 'body', 'status', 'priority', 'blockedBy', 'notes', 'createdAt', 'updatedAt', 'issueUrl', 'changedOnGitHub', 'changedSinceStart'];
const NOTE_MARK = /^<!-- office-note (\{(?:(?!-->).)*\}) -->\n?/s;
const MAX_NOTE = 2000;
const MENTION = /@(?=[A-Za-z0-9])/g;
const MENTION_SAFE = /@\u200b(?=[A-Za-z0-9])/g;
const NOTE = /\n*<!-- office (\{(?:(?!-->).)*\}) -->\s*$/s;
const clean = (v) => noHidden(keepLines(v));
const isNumber = (id) => /^[1-9]\d{0,9}$/.test(String(id));

function repos(spec) {
  const out = new Map();
  for (const part of String(spec || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [channel, repo] = part.includes('=') ? part.split('=').map((s) => s.trim()) : ['office', part];
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some((x) => /^\.+$/.test(x))) throw new Error('RELAY_TICKET_REPO: ' + repo + ' is not owner/repo');
    const twin = [...out].find(([c, r]) => c !== channel && r.toLowerCase() === repo.toLowerCase());
    if (twin) throw new Error('RELAY_TICKET_REPO: channels ' + twin[0] + ' and ' + channel + ' both name ' + repo + '. Give each channel its own repo.');
    out.set(channel, repo);
  }
  return out;
}

function open(options) {
  const o = options || {};
  const map = repos(o.repo !== undefined ? o.repo : process.env.RELAY_TICKET_REPO);
  const msOf = (v, env, def) => { const n = Number(v !== undefined ? v : process.env[env] || def); return Number.isFinite(n) && n >= 0 ? n : def; };
  const ttl = Number(o.cacheMs !== undefined ? o.cacheMs : process.env.RELAY_TICKET_CACHE_MS || 10000);
  const BASE_TTL = Number.isFinite(ttl) && ttl >= 0 ? ttl : 10000;
  const TTL_NOW = () => (door.paused() ? Infinity : BASE_TTL * door.spacing());
  const READ_AT_ONCE = Math.max(1, Math.floor(Number(o.readsAtOnce)) || 8);
  const FULL_EVERY_MS = msOf(o.fullReadMs, 'RELAY_TICKET_FULL_READ_MS', 5 * 60 * 1000);
  const repoOf = (project) => map.get(project) || null;
  const RETRY = msOf(o.retryMs, 'RELAY_TICKET_RETRY_MS', 15000), CAP = msOf(o.retryCapMs, 'RELAY_TICKET_RETRY_CAP_MS', 300000);
  const clock = o.now || Date.now;
  const FOLDER = o.folder || process.env.RELAY_TICKET_FOLDER || path.resolve(import.meta.dirname, '..', '..');
  const DIRS = String(o.reposDir || process.env.RELAY_REPOS_DIR || path.dirname(FOLDER)).split(/[,:]/).filter(Boolean).map((d) => path.resolve(d));
  const origins = new Map();
  function originOf(folder) {
    if (!origins.has(folder)) {
      let name = null;
      try {
        const url = execFileSync('git', ['-C', folder, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
        const m = url.match(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
        name = m ? m[1] + '/' + m[2] : null;
      } catch (e) { name = null; }
      origins.set(folder, name);
    }
    return origins.get(folder);
  }
  const REPO_NAME = /^[\w.-]+\/[\w.-]+$/;
  function nameOf(repo) {
    if (typeof repo !== 'string' || !repo || REPO_NAME.test(repo)) return repo;
    return (fs.existsSync(repo) && originOf(repo)) || repo;
  }
  function folderOf(repo) {
    if (typeof repo !== 'string' || !repo) return repo;
    if (REPO_NAME.test(repo)) {
      const base = repo.split('/')[1];
      const hit = [FOLDER].concat(DIRS.map((d) => path.join(d, base))).find((f) => fs.existsSync(f) && String(originOf(f) || '').toLowerCase() === repo.toLowerCase());
      return hit || path.join(DIRS[0], base);
    }
    if (fs.existsSync(repo)) return repo;
    const base = path.basename(repo);
    return [FOLDER].concat(DIRS.map((d) => path.join(d, base))).find((f) => path.basename(f) === base && fs.existsSync(f)) || repo;
  }
  const KEY_FILE = o.keyFile || state.file('github-store.key', 'RELAY_TICKET_KEY_FILE');
  const ENV_KEY = String(o.key !== undefined ? o.key : process.env.RELAY_TICKET_KEY || '');
  let key = ENV_KEY ? crypto.createHash('sha256').update('office-ticket-key\n' + ENV_KEY).digest() : null;
  function keyNow() {
    if (key) return key;
    try { key = fs.readFileSync(KEY_FILE); } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
      try { fs.writeFileSync(KEY_FILE, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch (e2) { if (e2.code !== 'EEXIST') throw e2; }
      key = fs.readFileSync(KEY_FILE);
    }
    return key;
  }
  const signOf = (note, number) => crypto.createHmac('sha256', keyNow()).update(number + '\n' + JSON.stringify(note)).digest('hex').slice(0, 32);
  const signed = (note, number) => Object.assign({}, note, { sig: signOf(note, number) });
  function trusted(note, number) {
    if (!note || typeof note !== 'object' || Array.isArray(note) || typeof note.sig !== 'string' || !/^[0-9a-f]{32}$/.test(note.sig)) return null;
    const { sig, ...rest } = note;
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(signOf(rest, number))) ? rest : null;
  }

  function problemsOf(out) {
    let body;
    try { body = JSON.parse(out); } catch (e) { return ''; }
    const list = body && Array.isArray(body.errors) ? body.errors : [];
    const parts = list.slice(0, 5).map((x) => (x && typeof x === 'object' ? ['resource', 'field', 'code', 'message'].map((k) => (typeof x[k] === 'string' ? k + ' ' + oneLine(x[k], k === 'message' ? 200 : 40) : '')).filter(Boolean).join(' ') : ''));
    const said = parts.filter(Boolean).join('; ');
    return said ? ' (' + said + ')' : '';
  }

  function failure(r, method, route) {
    if (r.err.code === 'ENOENT') return new Error('Could not run gh: ' + r.err.message);
    const err = r.stderr, m = /HTTP (\d{3})/.exec(err);
    const said = problemsOf(r.stdout);
    const e: any = new Error('gh api ' + method + ' ' + route + ': ' + (err.trim() || 'exit ' + (r.err.code || r.err.signal)) + said);
    e.status = m ? Number(m[1]) : 0;
    e.github = err.trim().replace(/^gh: /, '') + said;
    return e;
  }
  async function api(method, route, input?, paginate?, signal?) {
    if (paginate && method === 'GET') {
      const r = await door.pages(route, { cmd: o.gh, signal });
      if (r.err) throw failure(r, method, route);
      return r.pages;
    }
    const args = ['api', '--method', method, route, ...(input ? ['--input', '-'] : []), ...(paginate ? ['--paginate', '--slurp'] : [])];
    const r = await door.exec(args, { cmd: o.gh, input: input ? JSON.stringify(input) : '', signal });
    if (r.err) throw failure(r, method, route);
    try { return r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null; } catch (e) { throw new Error('gh api ' + route + ' did not print JSON'); }
  }
  const gone = (e) => e.status === 404 || e.status === 410;

  const made = new Set();
  async function ensureLabels(repo, names) {
    for (const name of names) {
      if (made.has(repo + ' ' + name)) continue;
      try { await api('POST', '/repos/' + repo + '/labels', { name, color: COLORS[name] || 'ededed', description: 'Kept by the room relay' }); } catch (e) { if (e.status !== LABEL_EXISTS) throw e; }
      made.add(repo + ' ' + name);
    }
  }

  const hashOf = (text) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 32);
  const textHashes = (t) => ({ title: hashOf(t.title), body: hashOf(t.body) });
  const approvedNow = (t) => t.approvedBy === 'you' || t.approvedBy === 'Lead' || (!('approvedBy' in t) && t.createdBy === 'you');
  const differing = (hashes, t) => (hashes && typeof hashes === 'object' ? ['title', 'body'].filter((k) => hashes[k] !== hashOf(t[k])) : []);
  const changedFields = (t) => differing(t.approvedText, t);
  const noteOf = (body) => { const m = NOTE.exec(body || ''); if (!m) return null; try { return JSON.parse(m[1]); } catch (e) { return null; } };
  const withNote = (text, note, number) => (text ? text + '\n\n' : '') + '<!-- office ' + JSON.stringify(signed(note, number)).replace(/>/g, '\\u003e') + ' -->';
  const labelNames = (issue) => (issue.labels || []).map((l) => String(l.name || l));
  const lower = (issue) => labelNames(issue).map((l) => l.toLowerCase());
  const isTicket = (issue) => !issue.pull_request && lower(issue).some((l) => l.startsWith('office:'));
  const signedNote = (issue) => { try { const n = noteOf(issue.body); return !!n && typeof n === 'object' && typeof n.sig === 'string' && /^[0-9a-f]{32}$/.test(n.sig); } catch (e) { return false; } };
  const unreadIssue = (issue) => issue.state !== 'closed' && signedNote(issue) && !trusted(noteOf(issue.body), issue.number);
  const foreignNote = (issue) => { const m = NOTE.exec(issue.body || ''); return m && !trusted(noteOf(issue.body), issue.number) ? m[0].replace(/^\n+/, '') : null; };
  const sameRepo = (issue, repo) => !issue.repository_url || issue.repository_url.toLowerCase().endsWith('/repos/' + repo.toLowerCase());

  const noteSign = (by, text, number) => crypto.createHmac('sha256', keyNow()).update('note\n' + number + '\n' + by + '\n' + text).digest('hex').slice(0, 32);
  function noteOfComment(c, number) {
    const m = NOTE_MARK.exec(c.body || '');
    if (!m) return null;
    let mark;
    try { mark = JSON.parse(m[1]); } catch (e) { return null; }
    if (!mark || typeof mark.by !== 'string' || typeof mark.sig !== 'string' || !/^[0-9a-f]{32}$/.test(mark.sig)) return null;
    const text = String(c.body).slice(m[0].length).trim().replace(MENTION_SAFE, '@');
    if (!crypto.timingSafeEqual(Buffer.from(mark.sig), Buffer.from(noteSign(mark.by, text, number)))) return null;
    return { by: oneLine(mark.by, 60), at: c.created_at, text: clean(text).slice(0, MAX_NOTE) };
  }
  const noteReads = new Map();
  const blockerReads = new Map();
  const CACHE_FILE = o.cacheFile || path.join(path.dirname(KEY_FILE), 'github-cache.json');
  const keyId = () => crypto.createHmac('sha256', keyNow()).update('cache').digest('hex').slice(0, 16);
  let cacheLoaded = false, cacheDirty = false, savedLists: any = {};
  function loadReads() {
    if (cacheLoaded) return;
    cacheLoaded = true;
    const saved: any = store.load(CACHE_FILE, {}, store.isRecord);
    if (saved.key !== keyId()) return;
    if (saved.v === 1 && store.isRecord(saved.lists)) savedLists = saved.lists;
    for (const [k, v] of Object.entries(saved.notes || {}) as any) if (v && typeof v.stamp === 'string' && Array.isArray(v.notes)) noteReads.set(k, v);
    for (const [k, v] of Object.entries(saved.blockers || {}) as any) if (v && typeof v.stamp === 'string' && Array.isArray(v.blockers)) blockerReads.set(k, v);
  }
  function saveReads() {
    if (!cacheDirty) return;
    cacheDirty = false;
    try { store.save(CACHE_FILE, { key: keyId(), v: 1, notes: Object.fromEntries(noteReads), blockers: Object.fromEntries([...blockerReads].filter(([, v]) => v.blockers.length)), lists: Object.assign({}, savedLists, Object.fromEntries([...caches].filter(([, c]: any) => c.repo && c.sinceAt).map(([k, c]: any) => [k, { repo: c.repo, sinceAt: c.sinceAt, tickets: [...c.tickets.values()], unread: [...c.unread] }]))) }, { compact: true }); } catch (e) { console.error('Ticket store (github): could not save the read cache: ' + oneLine(e.message, 200)); }
  }
  const noteStamp = (issue) => [issue.updated_at, issue.comments].join(' ');
  async function notesOf(repo, issue) {
    if (!issue.comments) return [];
    loadReads();
    const key = repo + ' #' + issue.number, read = noteReads.get(key);
    if (read && issue.updated_at && read.stamp === noteStamp(issue)) return read.notes.map(copy);
    const pages = await api('GET', '/repos/' + repo + '/issues/' + issue.number + '/comments?per_page=100', null, true);
    const notes = (pages || []).flat().map((c) => noteOfComment(c, issue.number)).filter(Boolean);
    noteReads.set(key, { stamp: noteStamp(issue), notes });
    cacheDirty = true;
    return notes.map(copy);
  }

  function ticketOf(issue, blockers, notes?) {
    let mine = null;
    try { mine = trusted(noteOf(issue.body), issue.number); } catch (e) { /* a note that cannot be checked is not read */ }
    const note = mine || { repo: FOLDER, createdBy: issue.user && issue.user.login ? clean(issue.user.login).slice(0, 39) + ' on GitHub' : 'GitHub' };
    const labels = lower(issue);
    const status = issue.state === 'closed'
      ? (issue.state_reason === 'not_planned' || issue.state_reason === 'duplicate' ? 'rejected' : 'done')
      : (Object.keys(STATUS_LABELS).find((s) => labels.includes(STATUS_LABELS[s])) || 'triage');
    const priority = PRIORITIES.find((p) => labels.includes('office:priority-' + p)) || 'normal';
    const { blockedBy: extra, ...rest } = note;
    const named = [...new Set(labels.filter((l) => l.startsWith(KIND_PREFIX)).map((l) => l.slice(KIND_PREFIX.length)).filter((k) => LABEL_KINDS.includes(k)))];
    if (named.includes('feature')) rest.kind = 'feature';
    else if (!(typeof rest.kind === 'string' && rest.kind) && named.length === 1) rest.kind = named[0];
    if ('repo' in rest) rest.repo = folderOf(rest.repo);
    const text = {
      title: clean(issue.title).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE),
      body: clean(String(issue.body || '').replace(NOTE, '')).trim().slice(0, MAX_BODY)
    };
    const fields = status === 'triage' || status === 'ready' ? changedFields(Object.assign({}, rest, text)) : [];
    const since = status === 'started' && rest.builtFrom ? differing(rest.builtFrom, text) : [];
    return Object.assign({}, rest, text, since.length ? { changedSinceStart: { fields: since } } : {}, {
      id: String(issue.number),
      status: fields.length ? 'triage' : status, priority,
      blockedBy: [...new Set([...blockers.map(String), ...(Array.isArray(extra) ? extra.map(String) : [])])],
      ...(notes && notes.length ? { notes } : {}),
      ...(ISSUE_URL.test(String(issue.html_url)) ? { issueUrl: issue.html_url } : {}),
      createdAt: issue.created_at,
      updatedAt: issue.updated_at
    }, fields.length ? { approvedBy: 'none', changedOnGitHub: { fields } } : {});
  }
  const dbIds = new Map();
  const stampOf = (issue) => { const s = issue.issue_dependencies_summary || {}; return [issue.updated_at, s.total_blocked_by, s.blocked_by].join(' '); };
  const remember = (repo, issue, blockers) => {
    loadReads();
    const k = repo + ' #' + issue.number, was = blockerReads.get(k), stamp = stampOf(issue);
    if (!was || was.stamp !== stamp || was.blockers.join() !== blockers.join()) cacheDirty = true;
    blockerReads.set(k, { stamp, blockers: blockers.slice() });
    return blockers;
  };
  async function blockersOf(repo, issue, fresh?) {
    const s = issue.issue_dependencies_summary;
    if (s && !s.total_blocked_by && !s.blocked_by) return remember(repo, issue, []);
    loadReads();
    const read = blockerReads.get(repo + ' #' + issue.number);
    if (!fresh && read && issue.updated_at && read.stamp === stampOf(issue)) return read.blockers.slice();
    let list;
    try { list = await api('GET', '/repos/' + repo + '/issues/' + issue.number + '/dependencies/blocked_by?per_page=100'); } catch (e) {
      if (gone(e)) return [];
      throw e;
    }
    const here = (list || []).filter((b) => sameRepo(b, repo));
    for (const b of here) dbIds.set(repo + ' #' + b.number, b.id);
    return remember(repo, issue, here.map((b) => b.number));
  }
  async function dbId(repo, n) {
    const key = repo + ' #' + n;
    if (!dbIds.has(key)) { try { dbIds.set(key, (await api('GET', '/repos/' + repo + '/issues/' + n)).id); } catch (e) { if (gone(e)) return null; throw e; } }
    return dbIds.get(key);
  }
  async function fetchOne(repo, n) {
    let issue;
    try { issue = await api('GET', '/repos/' + repo + '/issues/' + n); } catch (e) { if (gone(e)) return null; throw e; }
    if (!issue || !isTicket(issue)) return null;
    dbIds.set(repo + ' #' + issue.number, issue.id);
    return ticketOf(issue, await blockersOf(repo, issue), await notesOf(repo, issue));
  }

  const caches = new Map();
  const cacheOf = (project) => { if (!caches.has(project)) caches.set(project, { tickets: new Map(), listedAt: 0, repo: null, started: false, sinceAt: null, fullAt: 0, writes: 0, wrote: new Map(), wroteAt: new Map(), refreshing: null, readers: 0, control: null, unread: new Set(), told: false, seen: new Set(), twins: new Map() }); return caches.get(project); };
  const copy = (t) => (t ? JSON.parse(JSON.stringify(t)) : null);
  const shown = (c, t) => (c.twins.has(t.id) ? Object.assign(copy(t), { likely: copy(c.twins.get(t.id)) }) : copy(t));
  const keep = (project, t) => { const c = cacheOf(project); c.seen.add(t.id); c.tickets.set(t.id, t); c.wrote.set(t.id, ++c.writes); c.wroteAt.set(t.id, Date.now()); return shown(c, t); };
  const sorted = (c) => [...c.tickets.values()].sort((a, b) => Number(a.id) - Number(b.id)).map((t) => shown(c, t));

  function refresh(project, repo, signal?) {
    const c = cacheOf(project);
    const running = c.refreshing || begin(project, repo);
    c.readers++;
    if (!signal) return running;
    return new Promise((resolve, reject) => {
      const leave = () => {
        if (--c.readers === 0 && c.refreshing === running) c.control.abort();
        reject(new Error('The ticket read was given up on.'));
      };
      if (signal.aborted) { leave(); return; }
      signal.addEventListener('abort', leave, { once: true });
      running.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
    });
  }

  async function atOnce(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0, failed = null;
    const lane = async () => {
      while (next < items.length) {
        const i = next++;
        try { out[i] = await fn(items[i]); } catch (e) { failed = failed || e; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
    if (failed) throw failed;
    return out;
  }

  function restore(project, repo, c) {
    loadReads();
    const saved = savedLists[project];
    if (!saved || saved.repo !== repo || typeof saved.sinceAt !== 'string' || !Array.isArray(saved.tickets)) return;
    const tickets = saved.tickets.filter((t) => t && typeof t.id === 'string');
    c.tickets = new Map(tickets.map((t) => [t.id, t]));
    for (const t of tickets) c.seen.add(t.id);
    c.unread = new Set((Array.isArray(saved.unread) ? saved.unread : []).map(String));
    c.sinceAt = saved.sinceAt; c.listedAt = Date.now(); c.fullAt = c.listedAt;
  }

  function begin(project, repo) {
    const c = cacheOf(project);
    c.readers = 0;
    if (!c.listedAt) restore(project, repo, c);
    c.control = new AbortController();
    const signal = c.control.signal;
    const began = Date.now(), seen = c.writes;
    c.refreshing = (async () => {
      c.repo = repo;
      const full = !c.listedAt || !c.sinceAt || began - c.fullAt > FULL_EVERY_MS;
      const pages = await api('GET', '/repos/' + repo + '/issues?state=all&sort=created&direction=asc&per_page=100' + (full ? '' : '&since=' + encodeURIComponent(c.sinceAt)), null, true, signal);
      const all = (pages || []).flat();
      const issues = all.filter(isTicket);
      const fresh = full ? new Map() : new Map(c.tickets), unread = full ? new Set() : new Set(c.unread);
      if (!full) for (const issue of all) if (!isTicket(issue)) { fresh.delete(String(issue.number)); unread.delete(String(issue.number)); }
      for (const issue of issues) {
        if (unreadIssue(issue)) unread.add(String(issue.number)); else unread.delete(String(issue.number));
        dbIds.set(repo + ' #' + issue.number, issue.id);
      }
      const built = await atOnce(issues, READ_AT_ONCE, async (issue) => ticketOf(issue, await blockersOf(repo, issue), await notesOf(repo, issue)));
      issues.forEach((issue, i) => fresh.set(String(issue.number), built[i]));
      if (full) {
        const listed = new Set(issues.map((i) => repo + ' #' + i.number));
        for (const reads of [noteReads, blockerReads]) for (const k of [...reads.keys()]) if (k.startsWith(repo + ' #') && !listed.has(k)) { reads.delete(k); cacheDirty = true; }
      }
      const newest = all.reduce((m, i) => (i.updated_at && i.updated_at > m ? i.updated_at : m), full ? '' : c.sinceAt);
      if (full || newest !== c.sinceAt) cacheDirty = true;
      c.sinceAt = newest || null;
      if (full) c.fullAt = began;
      for (const [id, n] of c.wrote) if (n > seen && c.tickets.has(id)) fresh.set(id, c.tickets.get(id));
      warnOfTwins(c, fresh, !c.started);
      c.started = true;
      c.tickets = fresh; c.listedAt = began; c.unread = unread;
      if (unread.size && !c.told) {
        c.told = true;
        console.error('Ticket store (github): ' + unreadLine(unread.size));
      }
      settleAll(project, fresh);
      for (const issue of issues) await baseline(repo, issue);
    })().finally(() => { c.refreshing = null; saveReads(); });
    return c.refreshing;
  }

  async function baseline(repo, issue) {
    if (issue.state === 'closed' || !lower(issue).includes(STATUS_LABELS.ready)) return;
    let note;
    try { note = trusted(noteOf(issue.body), issue.number); } catch (e) { return; }
    if (!note || note.approvedText || !approvedNow(note)) return;
    try {
      const now = await api('GET', '/repos/' + repo + '/issues/' + issue.number);
      if (now.body !== issue.body || now.title !== issue.title) return;
      const read = ticketOf(now, []);
      const text = String(now.body || '').replace(NOTE, '').trimEnd();
      const wrote = withNote(text, Object.assign({}, note, { approvedText: textHashes(read) }), issue.number);
      await api('PATCH', '/repos/' + repo + '/issues/' + issue.number, { body: wrote });
      const after = await api('GET', '/repos/' + repo + '/issues/' + issue.number);
      if (after.title !== now.title || after.body !== wrote) { await unapprove(repo, after, note); settled('ticket-approval:undone:' + issue.number); } else settled('ticket-approval:kept:' + issue.number);
    } catch (e) { settled('ticket-approval:failed:' + issue.number); console.error('Ticket store (github): could not keep the approved text of #' + issue.number + ': ' + oneLine(e.message, 200)); }
  }

  async function unapprove(repo, issue, note) {
    const { approvedText: _hashes, ...rest } = note;
    const labels = labelNames(issue).filter((l) => l.toLowerCase() !== STATUS_LABELS.ready).concat(STATUS_LABELS.triage);
    await ensureLabels(repo, [STATUS_LABELS.triage]);
    await api('PATCH', '/repos/' + repo + '/issues/' + issue.number, { labels, body: withNote(String(issue.body || '').replace(NOTE, '').trimEnd(), Object.assign(rest, { approvedBy: 'none' }), issue.number) });
    console.error('Ticket store (github): #' + issue.number + ' was edited while its approval was being kept, so it is back in Triage.');
  }

  function warnOfTwins(c, fresh, first) {
    for (const t of fresh.values()) {
      if (c.seen.has(t.id)) continue;
      c.seen.add(t.id);
      if (first) continue;
      const twins = likelyTwins(t, [...fresh.values()]);
      if (twins.length) c.twins.set(t.id, twins);
    }
  }

  const unreadLine = (n) => n + (n === 1 ? ' ticket has a note' : ' tickets have notes') + ' signed with another key: approvals and order are not read. Give this room the key the notes were signed with (copy github-store.key from the old state folder, or set RELAY_TICKET_KEY in .env to the same value on every machine), or approve each ticket again.';

  async function setBlockers(repo, n, now, want) {
    const nums = want.filter((id) => isNumber(id) && Number(id) !== Number(n));
    const stay = [];
    for (const id of nums) {
      if (now.includes(Number(id))) continue;
      const blocker = await dbId(repo, id);
      if (!blocker) { stay.push(id); continue; }
      await api('POST', '/repos/' + repo + '/issues/' + n + '/dependencies/blocked_by', { issue_id: blocker });
    }
    for (const id of now) {
      if (nums.includes(String(id))) continue;
      const blocker = await dbId(repo, id);
      if (blocker) await api('DELETE', '/repos/' + repo + '/issues/' + n + '/dependencies/blocked_by/' + blocker);
    }
    return want.filter((id) => !nums.includes(id)).concat(stay);
  }
  function shape(ticket, labels, extra, number) {
    const ours = Object.values(STATUS_LABELS).concat(PRIORITIES.map((p) => 'office:priority-' + p));
    const kind = typeof ticket.kind === 'string' && ticket.kind ? ticket.kind : null;
    const next = labels.filter((l) => !ours.includes(l.toLowerCase()) && !(l.toLowerCase().startsWith(KIND_PREFIX) && (kind || LABEL_KINDS.includes(l.toLowerCase().slice(KIND_PREFIX.length)))));
    if (STATUS_LABELS[ticket.status]) next.push(STATUS_LABELS[ticket.status]);
    next.push('office:priority-' + (PRIORITIES.includes(ticket.priority) ? ticket.priority : 'normal'));
    if (kind) next.push(KIND_PREFIX + kind);
    const note: Record<string, any> = {};
    for (const [k, v] of Object.entries(ticket)) if (!NATIVE.includes(k)) note[k] = k === 'repo' ? nameOf(v) : v;
    if (extra.length) note.blockedBy = extra;
    const closed = ticket.status === 'done' || ticket.status === 'rejected';
    return {
      title: ticket.title, body: withNote(ticket.body || '', note, number), labels: next,
      state: closed ? 'closed' : 'open', ...(closed ? { state_reason: ticket.status === 'done' ? 'completed' : 'not_planned' } : {})
    };
  }
  const warned = new Set();
  const lines = new Map();
  const failed = new Map();
  const failsOf = (project) => { if (!failed.has(project)) failed.set(project, new Map()); return failed.get(project); };
  const whatOf = (changes, n) => (changes.status === 'done' || changes.status === 'rejected' ? 'close' : changes.status ? 'move' : 'update') + ' issue #' + n;
  const secondsTo = (at) => { const s = Math.max(1, Math.ceil((at - clock()) / 1000)); return s < 120 ? s + (s === 1 ? ' second' : ' seconds') : Math.round(s / 60) + ' minutes'; };
  function waiting(f) {
    const e: any = new Error('The relay could not ' + f.what + ' on GitHub: ' + f.message + ' Its next try is in ' + secondsTo(f.nextAt) + '.');
    e.waits = true;
    return e;
  }
  const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  function settle(project, t) {
    const f = failsOf(project).get(t.id);
    if (!f) return;
    if (Object.entries(f.want).every(([k, v]) => same(t[k], v))) failsOf(project).delete(t.id);
    else if (clock() >= f.nextAt) f.shown = false;
  }
  function settleAll(project, tickets) {
    for (const id of [...failsOf(project).keys()]) if (!tickets.has(id)) failsOf(project).delete(id);
    for (const t of tickets.values()) settle(project, t);
  }
  async function written(project, id, changes, write) {
    const fails = failsOf(project), key = String(id), was = fails.get(key);
    if (was && clock() < was.nextAt) throw waiting(was);
    try {
      const out = await write();
      fails.delete(key);
      return out;
    } catch (e) {
      if (e.refused) throw e;
      const tries = (was ? was.tries : 0) + 1, at = clock();
      const message = oneLine(e.github || e.message, 300).replace(/([^.!?])$/, '$1.');
      const { id: _id, createdAt: _at, updatedAt: _up, ...want } = changes;
      fails.set(key, { id: key, what: whatOf(changes, key), message, tries, at, nextAt: at + Math.min(CAP, RETRY * 2 ** (tries - 1)), want, shown: true });
      throw e;
    }
  }
  const ourLabels = (patch) => patch.labels.filter((l) => l.startsWith('office:') || l.startsWith(KIND_PREFIX));

  return {
    name: 'github',
    repoOf,
    async list(project, options) {
      const repo = repoOf(project);
      if (!repo) return [];
      const c = cacheOf(project);
      if (!c.listedAt) await refresh(project, repo, options && options.signal);
      else if (Date.now() - c.listedAt > TTL_NOW()) refresh(project, repo).catch((e) => console.error('Ticket store (github): ' + e.message));
      return sorted(c);
    },
    async get(project, id, options?) {
      const repo = repoOf(project);
      if (!repo || !isNumber(id)) return null;
      const c = cacheOf(project);
      if (!(options && options.fresh) && c.tickets.has(String(id)) && (Date.now() - c.listedAt <= TTL_NOW() || Date.now() - (c.wroteAt.get(String(id)) || 0) <= TTL_NOW())) return shown(c, c.tickets.get(String(id)));
      if (!(options && options.fresh) && (!c.listedAt || Date.now() - c.listedAt > TTL_NOW())) {
        try { await refresh(project, repo); } catch (e) { console.error('Ticket store (github): ' + e.message); }
        if (c.tickets.has(String(id))) return shown(c, c.tickets.get(String(id)));
      }
      const t = await fetchOne(repo, id);
      if (t) {
        settle(project, t);
        if (c.listedAt && !c.seen.has(t.id)) {
          const twins = likelyTwins(t, [...c.tickets.values()]);
          if (twins.length) c.twins.set(t.id, twins);
        }
        return keep(project, t);
      }
      c.tickets.delete(String(id));
      failsOf(project).delete(String(id));
      return null;
    },
    async create(project, fields) {
      const repo = repoOf(project);
      if (!repo) throw new Error('No GitHub repo keeps the tickets of channel ' + project + '. Set RELAY_TICKET_REPO.');
      const want = (fields.blockedBy || []).map(String);
      const ticket = Object.assign({}, fields);
      for (const k of ['id', 'createdAt', 'updatedAt']) delete ticket[k];
      if (approvedNow(ticket)) Object.assign(ticket, { approvedAt: new Date(clock()).toISOString(), approvedText: textHashes({ title: clean(ticket.title).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE), body: clean(ticket.body || '').trim().slice(0, MAX_BODY) }) });
      await ensureLabels(repo, ourLabels(shape(ticket, [], [], 0)));
      let issue = await api('POST', '/repos/' + repo + '/issues', { title: ticket.title, body: ticket.body || '' });
      const n = issue.number;
      dbIds.set(repo + ' #' + n, issue.id);
      try {
        const extra = await setBlockers(repo, n, [], want);
        issue = await api('PATCH', '/repos/' + repo + '/issues/' + n, shape(ticket, labelNames(issue), extra, n));
        return keep(project, ticketOf(issue, remember(repo, issue, want.filter((id) => !extra.includes(id)).map(Number))));
      } catch (e) {
        await api('PATCH', '/repos/' + repo + '/issues/' + n, { state: 'closed', state_reason: 'not_planned' }).catch(() => {});
        throw e;
      }
    },
    triaged(project) {
      return [...cacheOf(project).tickets.values()].filter((t) => t.status === 'triage').sort((a, b) => Number(a.id) - Number(b.id)).map((t) => ({ id: t.id, title: t.title }));
    },
    held(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.mark === 'hold' && t.holdUntil).map((t) => ({ id: t.id, title: t.title, status: t.status, mark: t.mark, holdReason: t.holdReason, holdUntil: t.holdUntil })); },
    parked(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.status === 'parked' && t.wake).map((t) => ({ id: t.id, title: t.title, status: t.status, parkedReason: t.parkedReason, wake: t.wake })); },
    statusOf(project, id) { const t = [...cacheOf(project).tickets.values()].find((x) => x.id === id); return t ? t.status : null; },
    readyCount(project) { const c = cacheOf(project); if (!c.listedAt) return null; return [...c.tickets.values()].filter((t) => t.status === 'ready').length; },
    changedTickets(project) {
      return [...cacheOf(project).tickets.values()].filter((t) => t.changedOnGitHub).sort((a, b) => Number(a.id) - Number(b.id)).map((t) => ({ id: t.id, title: t.title, fields: t.changedOnGitHub.fields.slice() }));
    },
    unreadNotes(project) {
      const ids = [...cacheOf(project).unread].sort((a, b) => Number(a) - Number(b));
      return { count: ids.length, ids, line: ids.length ? unreadLine(ids.length) : null };
    },
    writeErrors(project) {
      return [...failsOf(project).values()].filter((f) => f.shown).sort((a, b) => Number(a.id) - Number(b.id)).map(({ id, what, message, tries, at, nextAt }) => ({ id, what, message, tries, at, nextAt }));
    },
    async addNote(project, id, note) {
      const repo = repoOf(project);
      if (!repo || !isNumber(id)) return null;
      let issue;
      try { issue = await api('GET', '/repos/' + repo + '/issues/' + id); } catch (e) { if (gone(e)) return null; throw e; }
      if (!isTicket(issue)) return null;
      const by = oneLine(note.by, 60), text = noHidden(clean(note.text)).trim().slice(0, MAX_NOTE);
      const mark = JSON.stringify({ by, sig: noteSign(by, text, issue.number) }).replace(/>/g, '\\u003e');
      await api('POST', '/repos/' + repo + '/issues/' + issue.number + '/comments', { body: '<!-- office-note ' + mark + ' -->\n' + text.replace(MENTION, '@\u200b') });
      issue = await api('GET', '/repos/' + repo + '/issues/' + issue.number);
      return keep(project, ticketOf(issue, await blockersOf(repo, issue), await notesOf(repo, issue)));
    },
    async update(project, id, changes, options?) {
      const repo = repoOf(project);
      if (!repo || !isNumber(id)) return null;
      const key = repo + ' #' + id, behind = lines.get(key) || Promise.resolve();
      const mine = behind.then(() => written(project, id, changes, () => write(project, repo, id, changes, !!(options && options.person), options && options.closeNote)));
      const tail = mine.then(() => {}, () => {});
      lines.set(key, tail);
      tail.then(() => { if (lines.get(key) === tail) lines.delete(key); });
      return mine;
    }
  };
  function sameIssue(issue, patch) {
    const norm = (v) => (v === null || v === undefined ? '' : v);
    const closed = patch.state === 'closed';
    return issue.title === patch.title && norm(issue.body) === norm(patch.body) && issue.state === patch.state
      && (!closed || issue.state_reason === patch.state_reason)
      && JSON.stringify(labelNames(issue).map((l) => l.toLowerCase()).sort()) === JSON.stringify(patch.labels.map((l) => l.toLowerCase()).sort());
  }

  async function write(project, repo, id, changes, person, closeNote?) {
    let issue;
    try { issue = await api('GET', '/repos/' + repo + '/issues/' + id); } catch (e) { if (gone(e)) return null; throw e; }
    if (!isTicket(issue)) return null;
    const now = await blockersOf(repo, issue, true);
    const held = await notesOf(repo, issue);
    const { id: _id, createdAt: _at, updatedAt: _up, notes: _notes, ...rest } = changes;
    const before = ticketOf(issue, now, held);
    const ticket = Object.assign({}, before, rest);
    const want = (ticket.blockedBy || []).map(String);
    if (rest.builtFrom) ticket.builtFrom = { at: new Date(clock()).toISOString(), ...textHashes(rest.builtFrom) };
    if ('approvedBy' in rest) { if (approvedNow(ticket)) { ticket.approvedText = textHashes(ticket); if (!before.approvedAt || !approvedNow(before)) ticket.approvedAt = new Date(clock()).toISOString(); } else { delete ticket.approvedText; delete ticket.approvedAt; } }
    else if (ticket.approvedText && !ticket.changedOnGitHub && ('title' in rest || 'body' in rest)) ticket.approvedText = textHashes(ticket);
    const foreign = person ? null : foreignNote(issue);
    if (foreign) {
      const held = Object.keys(rest).filter((k) => !NATIVE.includes(k)).concat('blockedBy' in rest && want.some((b) => !isNumber(b)) ? ['blockedBy'] : []);
      if (held.length) throw Object.assign(new Error('Issue #' + issue.number + ' has a note this relay\'s key did not sign, so its ' + held.join(', ') + ' cannot change. Check RELAY_TICKET_KEY_FILE, or take the note out of the issue.'), { refused: true });
      if (!warned.has(repo + ' #' + issue.number)) { warned.add(repo + ' #' + issue.number); console.error('Ticket store (github): issue #' + issue.number + ' has a note this relay\'s key did not sign. It is kept as it is, and the ticket works in ' + FOLDER + '.'); }
    }
    const extra = 'blockedBy' in rest ? await setBlockers(repo, issue.number, now, want) : want.filter((b) => !now.includes(Number(b)));
    const patch = shape(ticket, labelNames(issue), extra, issue.number);
    if (foreign) patch.body = (ticket.body ? ticket.body + '\n\n' : '') + foreign;
    const after = sameIssue(issue, patch) ? issue : await ensureLabels(repo, ourLabels(patch)).then(() => api('PATCH', '/repos/' + repo + '/issues/' + issue.number, patch));
    cacheOf(project).unread.delete(String(issue.number));
    if (closeNote && issue.state !== 'closed' && after.state === 'closed') {
      try { await api('POST', '/repos/' + repo + '/issues/' + issue.number + '/comments', { body: noHidden(oneLine(closeNote, 800)).replace(MENTION, '@\u200b') }); } catch (e) { console.error('Ticket store (github): issue #' + issue.number + ' closed, but the comment that names its PR was not posted: ' + e.message); }
    }
    return keep(project, ticketOf(after, remember(repo, after, want.filter((b) => !extra.includes(b)).map(Number)), held));
  }
}
export { open, repos };
