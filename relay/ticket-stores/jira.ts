// A ticket store on Jira Cloud (REST API version 3), so a room can keep its tickets in Jira while code and pull
// requests stay on GitHub. It is off unless the relay starts with RELAY_TICKET_STORE=relay/ticket-stores/jira.ts.
// This is part 1: the smallest store the mirror can write to. Part 2 owes the signed approval note, so until then a person
// who can edit an issue's properties in Jira can change approvedBy and the other room fields, and this store does not
// check them. It never calls the real Jira in a test: relay/test/fake-jira.ts stands in.
//
// Settings (each can also be given to open() as url, project, user, token, statusMap):
//   RELAY_JIRA_URL      the site address, https://name.atlassian.net (http only for localhost)
//   RELAY_JIRA_PROJECT  the project key. KEY is the room channel's project, or office=KEY,demo=KEY2 for one project
//                       for each channel named. A channel with no project has no tickets and cannot file one. The id of a
//                       ticket is the issue key as text, such as KEY-12, and an id of another project is no ticket here.
//   RELAY_JIRA_USER     the account email, and RELAY_JIRA_TOKEN the API token, sent as basic auth. The token is never logged.
//   RELAY_JIRA_STATUS_MAP  JSON that maps a room status to the name of a status in the project, merged over the default:
//                       triage, ready and parked to To Do, started to In Progress, done and rejected to Done. The default
//                       works in a project with only those three statuses and no change in Jira.
//   RELAY_JIRA_ISSUE_TYPE  the type of an issue the room files (Task)
//   RELAY_JIRA_CACHE_MS (10 seconds) and RELAY_JIRA_FULL_READ_MS (5 minutes), as for the GitHub store.
//
// How a ticket is kept:
//   title      the issue's summary
//   body       the issue's description in Jira's document format (ADF). The body is plain text: each line is a paragraph, so
//              a line of markdown stays as typed. Read back, a description made in Jira is flattened to text with a line for
//              each block, a list item shown as "- " or "1. ", and what has no text left out.
//   status     the label b58-triage, b58-ready, b58-started, b58-done, b58-rejected or b58-parked says the room's status, and
//              the issue is moved with a transition to the project's status that the map names. An issue that has no such
//              label, or whose label does not fit its Jira status (someone moved it in Jira), shows the first room status the
//              map sends to its Jira status. check() reads the project's statuses and throws, with the list of them, when a
//              status the map names is not there. Every call runs it first, so a bad map is an error at start.
//   b58-test   the one label with the b58- prefix that is kept when a write sets the labels: the rehearsal (relay/jira-rehearsal.ts) marks its issues with it
//   priority   the label b58-priority-high, -normal or -low
//   blockedBy  a Jira link of type Blocks ("is blocked by"), for an id that is an issue key. Any other blocker stays in the
//              room's property.
//   the room's own fields (kind, repo, base, createdBy, fromPr, order, mark, hold, approvedBy and the rest) are one issue
//              property, b58. approvedAt is stamped when approvedBy becomes you or Lead.
//   notes      a comment that starts with "office-note by NAME" on its first line, written by the account this store signs in
//              as. A comment by anyone else is not a note, so what a person types in Jira never reaches a brief.
//
// A write checks its blockers and its transition before it changes anything, and a create that fails after the issue was made
// deletes the issue, so a failure leaves no half-made ticket.
// list() asks for everything the first time, then only for issues changed in the last minutes since the previous read
// (updated >= -Nm, with two minutes to spare), and asks for everything again every RELAY_JIRA_FULL_READ_MS. It pages.
// A 429 waits for the Retry-After seconds Jira gives (at most 5 minutes) and tries again, up to 5 times in all. A 401 is one clear
// error, and is never tried again.
import { keepLines, noHidden, oneLine } from '../clean.ts';

const DEFAULT_MAP = { triage: 'To Do', ready: 'To Do', parked: 'To Do', started: 'In Progress', done: 'Done', rejected: 'Done' };
const STATUSES = Object.keys(DEFAULT_MAP);
const PRIORITIES = ['high', 'normal', 'low'];
const LABEL = 'b58-';
const TEST_LABEL = 'b58-test';
const PROP = 'b58';
const ISSUE = /^([A-Z][A-Z0-9_]*)-[1-9]\d{0,9}$/;
const NOTE = /^office-note by ([^\n]{1,60})\n([\s\S]*)$/;
const NATIVE = ['id', 'title', 'body', 'status', 'priority', 'blockedBy', 'notes', 'createdAt', 'updatedAt', 'issueUrl'];
const FIELDS = 'summary,description,labels,status,issuelinks,created,updated,comment';
const MAX_TRIES = 5, MAX_WAIT_MS = 5 * 60 * 1000, MAX_NOTE = 2000;
const approves = (by) => by === 'you' || by === 'Lead';
const clean = (v) => noHidden(keepLines(v));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const number = (key) => Number(String(key).split('-')[1]);

function inline(n) {
  if (!n) return '';
  if (n.type === 'text') return n.text || '';
  if (n.type === 'hardBreak') return '\n';
  if (n.attrs && (n.attrs.text || n.attrs.url)) return n.attrs.text || n.attrs.url;
  return (n.content || []).map(inline).join('');
}
function lines(n, out) {
  if (!n) return;
  if (n.type === 'doc' || n.type === 'blockquote' || n.type === 'listItem') { for (const c of n.content || []) lines(c, out); return; }
  if (n.type === 'bulletList' || n.type === 'orderedList') {
    (n.content || []).forEach((item, i) => {
      const sub = [];
      lines(item, sub);
      sub.forEach((l, j) => out.push((j ? '  ' : n.type === 'bulletList' ? '- ' : (i + 1) + '. ') + l));
    });
    return;
  }
  out.push(...inline(n).split('\n'));
}
const fromAdf = (doc) => {
  if (!doc) return '';
  if (typeof doc === 'string') return doc;
  const out = [];
  lines(doc, out);
  return out.join('\n');
};
const toAdf = (text) => (text ? { type: 'doc', version: 1, content: text.split('\n').map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' })) } : null);

function projects(spec) {
  const out = new Map();
  for (const part of String(spec || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [channel, key] = part.includes('=') ? part.split('=').map((s) => s.trim()) : ['office', part];
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error('RELAY_JIRA_PROJECT: ' + key + ' is not a project key such as KEY');
    out.set(channel, key);
  }
  return out;
}

function open(options?) {
  const o = options || {};
  const pick = (v, env) => String(v !== undefined ? v : process.env[env] || '').trim();
  const url = pick(o.url, 'RELAY_JIRA_URL').replace(/\/+$/, ''), user = pick(o.user, 'RELAY_JIRA_USER'), token = pick(o.token, 'RELAY_JIRA_TOKEN');
  const keys = projects(pick(o.project, 'RELAY_JIRA_PROJECT'));
  for (const [what, v] of [['RELAY_JIRA_URL', url], ['RELAY_JIRA_USER', user], ['RELAY_JIRA_TOKEN', token], ['RELAY_JIRA_PROJECT', keys.size ? 'x' : '']]) if (!v) throw new Error(what + ' is not set. The Jira store needs RELAY_JIRA_URL, RELAY_JIRA_PROJECT, RELAY_JIRA_USER and RELAY_JIRA_TOKEN.');
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error('RELAY_JIRA_URL must start with https://, since the token goes with every call.');
  let given = o.statusMap;
  if (given === undefined && process.env.RELAY_JIRA_STATUS_MAP) {
    try { given = JSON.parse(process.env.RELAY_JIRA_STATUS_MAP); } catch (e) { throw new Error('RELAY_JIRA_STATUS_MAP is not JSON: ' + e.message); }
  }
  const map = Object.assign({}, DEFAULT_MAP, given || {});
  for (const k of Object.keys(map)) if (!STATUSES.includes(k) || typeof map[k] !== 'string' || !map[k]) throw new Error('RELAY_JIRA_STATUS_MAP: ' + k + ' is not a room status (' + STATUSES.join(', ') + ') with a Jira status name');
  const TYPE = pick(o.issueType, 'RELAY_JIRA_ISSUE_TYPE') || 'Task';
  const msOf = (v, env, def) => { const n = Number(v !== undefined ? v : process.env[env] || def); return Number.isFinite(n) && n >= 0 ? n : def; };
  const TTL = msOf(o.cacheMs, 'RELAY_JIRA_CACHE_MS', 10000), FULL_EVERY = msOf(o.fullReadMs, 'RELAY_JIRA_FULL_READ_MS', 5 * 60 * 1000);
  const clock = o.now || Date.now;
  const doFetch = o.fetch || fetch;
  const sleep = o.sleep || ((ms) => new Promise((done) => setTimeout(done, ms)));
  const auth = 'Basic ' + Buffer.from(user + ':' + token).toString('base64');
  const keyOf = (project) => keys.get(project) || null;
  const idOf = (project, id) => { const k = keyOf(project); const m = ISSUE.exec(String(id)); return k && m && m[1] === k ? String(id) : null; };

  async function call(method, path, body?, allow?) {
    for (let tries = 1; ; tries++) {
      const res = await doFetch(url + '/rest/api/3' + path, { method, headers: { authorization: auth, accept: 'application/json', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (res.status === 429 && tries < MAX_TRIES) {
        const after = Number(res.headers.get('retry-after'));
        await sleep(Math.min(MAX_WAIT_MS, Number.isFinite(after) && after >= 0 ? after * 1000 : 5000));
        continue;
      }
      if (res.ok) { const text = await res.text(); return text ? JSON.parse(text) : null; }
      if (allow && allow.includes(res.status)) return null;
      if (res.status === 401) throw Object.assign(new Error('Jira refused the sign-in (401). Check RELAY_JIRA_USER and RELAY_JIRA_TOKEN. Nothing was tried again.'), { status: 401 });
      let said = '';
      try { const j = JSON.parse(await res.text()); said = [].concat(j.errorMessages || [], Object.values(j.errors || {}), j.message ? [j.message] : []).join('; '); } catch (e) { said = ''; }
      throw Object.assign(new Error('Jira said ' + res.status + ' to ' + method + ' ' + path.split('?')[0] + (said ? ': ' + oneLine(said, 300) : '')), { status: res.status });
    }
  }

  let me = null;
  const checked = new Map();
  async function check(project) {
    const key = keyOf(project);
    if (!key) throw new Error('No Jira project keeps the tickets of channel ' + project + '. Set RELAY_JIRA_PROJECT.');
    if (!me) me = (await call('GET', '/myself')).accountId;
    if (!checked.has(key)) {
      const found = await call('GET', '/project/' + key + '/statuses');
      const names = [...new Set((found || []).flatMap((t) => (t.statuses || []).map((s) => s.name)))];
      const missing = STATUSES.filter((s) => !names.some((n) => same(n, map[s])));
      if (missing.length) throw new Error('RELAY_JIRA_STATUS_MAP names a status the Jira project ' + key + ' does not have: ' + missing.map((s) => s + ' to "' + map[s] + '"').join(', ') + '. The project\'s statuses are: ' + names.join(', ') + '.');
      checked.set(key, true);
    }
  }

  const statusOf = (labels, jira) => {
    const mine = labels.map((l) => l.slice(LABEL.length)).find((s, i) => labels[i].startsWith(LABEL) && STATUSES.includes(s));
    if (mine && same(map[mine], jira)) return mine;
    return STATUSES.find((s) => same(map[s], jira)) || 'triage';
  };
  const labelsOf = (ticket, labels) => labels.filter((l) => !l.startsWith(LABEL) || l === TEST_LABEL).concat(LABEL + ticket.status, LABEL + 'priority-' + ticket.priority);
  const blockerKeys = (f) => (f.issuelinks || []).filter((l) => l.type && l.type.name === 'Blocks' && l.inwardIssue).map((l) => ({ id: l.id, key: l.inwardIssue.key }));
  function notesOf(f) {
    return ((f.comment && f.comment.comments) || []).filter((c) => c.author && c.author.accountId === me).flatMap((c) => {
      const m = NOTE.exec(fromAdf(c.body));
      return m ? [{ by: oneLine(m[1], 60), text: clean(m[2]).slice(0, MAX_NOTE), at: new Date(c.created).toISOString() }] : [];
    });
  }
  function ticketOf(issue): Record<string, any> {
    const f = issue.fields, room = (issue.properties && issue.properties[PROP]) || {}, labels = f.labels || [];
    const priority = PRIORITIES.find((p) => labels.includes(LABEL + 'priority-' + p)) || 'normal';
    const keysIn = blockerKeys(f).map((b) => b.key);
    const rest = {};
    for (const [k, v] of Object.entries(room)) if (!NATIVE.includes(k)) rest[k] = v;
    return Object.assign(rest, {
      id: issue.key, title: oneLine(f.summary), body: clean(fromAdf(f.description)), status: statusOf(labels, f.status && f.status.name), priority,
      blockedBy: keysIn.concat((Array.isArray(room.blockedBy) ? room.blockedBy : []).map(String)),
      notes: notesOf(f), createdAt: new Date(f.created).toISOString(), updatedAt: new Date(f.updated).toISOString(), issueUrl: url + '/browse/' + issue.key
    });
  }
  const copy = (t) => JSON.parse(JSON.stringify(t));
  const roomOf = (ticket) => {
    const out = {};
    for (const [k, v] of Object.entries(ticket)) if (!NATIVE.includes(k) && v !== undefined) out[k] = v;
    const rest = (ticket.blockedBy || []).map(String).filter((b) => !ISSUE.test(b));
    return rest.length ? Object.assign(out, { blockedBy: rest }) : out;
  };
  const fresh = (t) => {
    const ticket = Object.assign({ priority: 'normal', status: 'triage', blockedBy: [] }, t);
    ticket.title = oneLine(ticket.title, 255) || 'Untitled';
    ticket.body = clean(ticket.body || '').trim().slice(0, 30000);
    if (!STATUSES.includes(ticket.status)) throw new Error('Status ' + ticket.status + ' is not one of ' + STATUSES.join(', ') + '.');
    if (!PRIORITIES.includes(ticket.priority)) ticket.priority = 'normal';
    return ticket;
  };
  const readOne = (key, allow?) => call('GET', '/issue/' + key + '?fields=' + FIELDS + '&properties=' + PROP, undefined, allow);

  async function transition(key, status, current?) {
    const want = map[status];
    if (current && same(current, want)) return null;
    const found = await call('GET', '/issue/' + key + '/transitions');
    const hit = ((found && found.transitions) || []).find((t) => t.to && same(t.to.name, want));
    if (!hit) throw new Error('Jira has no transition for ' + key + ' to "' + want + '" (room status ' + status + ').');
    return () => call('POST', '/issue/' + key + '/transitions', { transition: { id: hit.id } });
  }
  async function blockersCheck(project, ticket, now) {
    const want = (ticket.blockedBy || []).map(String).filter((b) => ISSUE.test(b));
    const add = want.filter((b) => !now.some((n) => n.key === b)), drop = now.filter((n) => !want.includes(n.key));
    for (const b of add) if (!(await readOne(b, [404]))) throw new Error('Blocker ' + b + ' is not an issue in Jira.');
    return { add, drop };
  }
  async function linkBlockers(key, { add, drop }) {
    for (const b of add) await call('POST', '/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key }, outwardIssue: { key: b } });
    for (const d of drop) await call('DELETE', '/issueLink/' + d.id);
  }

  const caches = new Map();
  const cacheOf = (project) => { if (!caches.has(project)) caches.set(project, { tickets: new Map(), listedAt: 0, fullAt: 0, busy: null }); return caches.get(project); };
  const sorted = (c) => [...c.tickets.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || number(a.id) - number(b.id)).map(copy);
  async function refresh(project, c) {
    await check(project);
    const began = clock(), full = !c.listedAt || began - c.fullAt >= FULL_EVERY;
    const jql = 'project = ' + keyOf(project) + (full ? '' : ' AND updated >= -' + (Math.ceil((began - c.listedAt) / 60000) + 2) + 'm') + ' ORDER BY created ASC';
    const got = [];
    for (let token = null; ;) {
      const page = await call('GET', '/search/jql?jql=' + encodeURIComponent(jql) + '&maxResults=100&fields=' + FIELDS + '&properties=' + PROP + (token ? '&nextPageToken=' + encodeURIComponent(token) : ''));
      got.push(...(page.issues || []));
      if (page.isLast || !page.nextPageToken) break;
      token = page.nextPageToken;
    }
    if (full) c.tickets.clear();
    for (const issue of got) c.tickets.set(issue.key, ticketOf(issue));
    c.listedAt = began;
    if (full) c.fullAt = began;
  }
  const keep = (project, t) => { cacheOf(project).tickets.set(t.id, t); return copy(t); };

  async function write(project, key, ticket, issue) {
    const f = issue ? issue.fields : null;
    const before = issue ? ticketOf(issue) : null;
    const now = f ? blockerKeys(f) : [];
    const links = await blockersCheck(project, ticket, now);
    const move = await transition(key, ticket.status, f && f.status.name);
    if (move) await move();
    await linkBlockers(key, links);
    const labels = labelsOf(ticket, (f && f.labels) || []);
    const fields: Record<string, any> = {};
    if (!before || before.title !== ticket.title) fields.summary = ticket.title;
    if (!before || before.body !== ticket.body) fields.description = toAdf(ticket.body);
    if (!f || JSON.stringify(labels.slice().sort()) !== JSON.stringify(f.labels.slice().sort())) fields.labels = labels;
    if (Object.keys(fields).length) await call('PUT', '/issue/' + key, { fields });
    const room = roomOf(ticket);
    if (!before || JSON.stringify(roomOf(before)) !== JSON.stringify(room)) await call('PUT', '/issue/' + key + '/properties/' + PROP, room);
    return keep(project, ticketOf(await readOne(key)));
  }

  return {
    name: 'jira',
    check,
    async list(project) {
      if (!keyOf(project)) return [];
      const c = cacheOf(project);
      if (!c.listedAt || clock() - c.listedAt >= TTL) {
        if (!c.busy) c.busy = refresh(project, c).finally(() => { c.busy = null; });
        await c.busy;
      }
      return sorted(c);
    },
    triaged(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.status === 'triage').map((t) => ({ id: t.id, title: t.title })); },
    held(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.mark === 'hold' && t.holdUntil).map((t) => ({ id: t.id, title: t.title, status: t.status, mark: t.mark, holdReason: t.holdReason, holdUntil: t.holdUntil })); },
    readyCount(project) { return [...cacheOf(project).tickets.values()].filter((t) => t.status === 'ready').length; },
    async get(project, id) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      const issue = await readOne(key, [404]);
      if (!issue) { cacheOf(project).tickets.delete(key); return null; }
      return keep(project, ticketOf(issue));
    },
    async create(project, fields) {
      await check(project);
      const ticket = fresh(fields);
      for (const k of ['id', 'createdAt', 'updatedAt', 'notes']) delete ticket[k];
      if (approves(ticket.approvedBy)) ticket.approvedAt = new Date(clock()).toISOString();
      const made = await call('POST', '/issue', { fields: { project: { key: keyOf(project) }, summary: ticket.title, description: toAdf(ticket.body), issuetype: { name: TYPE }, labels: labelsOf(ticket, []) } });
      try {
        const issue = await readOne(made.key);
        return await write(project, made.key, ticket, Object.assign({}, issue, { fields: Object.assign({}, issue.fields, { labels: [] }) }));
      } catch (e) {
        await call('DELETE', '/issue/' + made.key).catch(() => {});
        throw e;
      }
    },
    async addNote(project, id, note) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      if (!(await readOne(key, [404]))) return null;
      const by = oneLine(note.by, 60), text = clean(note.text).trim().slice(0, MAX_NOTE);
      await call('POST', '/issue/' + key + '/comment', { body: toAdf('office-note by ' + by + '\n' + text) });
      return keep(project, ticketOf(await readOne(key)));
    },
    async update(project, id, changes) {
      const key = idOf(project, id);
      if (!key) return null;
      await check(project);
      const issue = await readOne(key, [404]);
      if (!issue) return null;
      const { id: _id, createdAt: _at, updatedAt: _up, notes: _notes, ...rest } = changes;
      const before = ticketOf(issue);
      const ticket = fresh(Object.assign({}, before, rest));
      if ('approvedBy' in rest && rest.approvedBy !== before.approvedBy) ticket.approvedAt = approves(rest.approvedBy) ? new Date(clock()).toISOString() : null;
      return write(project, key, ticket, issue);
    }
  };
}
export { open, fromAdf, toAdf, DEFAULT_MAP };
