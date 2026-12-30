// The record audit of finished tickets on Jira (ticket 2269, part 9 of 2258). It reads finished tickets from the Jira project and says, for each, which part of the record is missing.
//   bun relay/ticket.ts jira-audit [N]     N finished tickets (default 20, at most 100), newest first. It needs RELAY_JIRA_URL, _PROJECT, _USER and _TOKEN in its environment (the room's .env), as the start check does.
//                                          Exit 0 when every record is complete, 1 when a record misses a part, 2 when it could not read Jira or was used wrong. It writes nothing to Jira, so a refused write has no part in it (2253).
//   It reads Jira itself, so it works the same with Jira as the ticket store and as the mirror: the room's comments, the remote link and the fields are the same in both.
// A finished ticket is an issue with the label b58-done. The parts, and where each is read:
//   PR link          a remote link to a GitHub PR, or the PR link field (RELAY_JIRA_FIELD_PR_LINK) with a value
//   evidence         the room's comment "Evidence from the PR description:" (the comment that says none was given does not count)
//   review verdict   the room's comment "Review verdict:"
//   CI line          the room's comment "CI at the merge:"
//   agent            the agent field (RELAY_JIRA_AGENT_FIELD) with a value, the label b58-dev-NAME, or a room comment that ends "By: NAME."
//   times            the project's Start date field (RELAY_JIRA_START_FIELD) with a date, or a worklog. A project with no Start date field and no time tracking cannot hold times: the part is not audited, and the answer says so in one line.
// The room's comments are the comments that start "office-note by". What a person typed in Jira never counts. The signature is not checked here: the audit reads, it does not trust.
// A reviewer or tokens field with no value is not a missing part (ticket 2358 fills them): they are not in the list.
// Doubles (doubles(o), ticket 2444): `bun relay/ticket.ts jira-audit doubles` lists the issues of the project, finished or not, that hold one room ticket: the same title and the same body, compared after whitespace is folded.
//   One line for each group, the keys oldest first, so a double shows up (B58-212 and B58-213). Exit 0 with no double, 1 with one. It names, it never deletes or merges. An issue with a title and no body is a double of another only when both have no body.
// Text from Jira goes through oneLine and the key scrub; the site address, the account and the token are never printed (redactJira).
// Health (health(options)): view() is { at, days: 7, checked, complete, share, error } or null while Jira is neither the store nor the mirror, or before the first pass. It audits up to 50 tickets finished in the last 7 days,
// at most once in RELAY_JIRA_AUDIT_MS (15 minutes), in the background; a pass that fails keeps the last answer and says the error as one line. share is complete over checked, as a whole percent, or null with nothing checked.
// Tests: relay/test/jira-audit.test.ts, on the fake Jira.
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';
import { readJira, redactJira } from './jira-settings.ts';
import { namesOf, sameName } from './jira-facts.ts';
import { isJira } from './jira-start.ts';
import { fromAdf } from './ticket-stores/jira.ts';

export const PARTS = ['PR link', 'evidence', 'review verdict', 'CI line', 'agent', 'times'] as const;
export type Part = (typeof PARTS)[number];
const DONE = 'b58-done';
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d{0,9}$/;
const NOTE = /^office-note by [^\n]{1,60}\nsig [0-9a-f]{32}\n([\s\S]*)$/;
const BY = /\bBy: [^\n.]{1,60}\.\s*$/m;
const clean = (text: unknown, limit = 200) => oneLine(scrub(String(text == null ? '' : text)), limit);

type Where = { startId: string | null; agentId: string | null; prLinkId: string | null; timeOn: boolean };
type Issue = { key: string; fields: Record<string, any> };

export function roomText(comments: any[]): string[] {
  return (Array.isArray(comments) ? comments : []).flatMap((c) => {
    const m = NOTE.exec(fromAdf(c && c.body));
    return m ? [m[1].trim()] : [];
  });
}

export function missingParts(issue: Issue, links: any[], worklogs: any[], where: Where): Part[] {
  const f = issue.fields || {}, texts = roomText(f.comment && f.comment.comments);
  const has = (v: any) => v !== undefined && v !== null && String(v).trim() !== '';
  const lacks = new Set<Part>();
  const linked = (Array.isArray(links) ? links : []).some((l) => l && l.object && PR_URL.test(String(l.object.url || '')));
  if (!linked && !(where.prLinkId && has(f[where.prLinkId]))) lacks.add('PR link');
  if (!texts.some((t) => /^Evidence from the PR description:/.test(t))) lacks.add('evidence');
  if (!texts.some((t) => /^Review verdict:/.test(t))) lacks.add('review verdict');
  if (!texts.some((t) => /^CI at the merge:/.test(t))) lacks.add('CI line');
  const labelled = (f.labels || []).some((l: string) => /^b58-dev-.+/.test(String(l)));
  if (!labelled && !(where.agentId && has(f[where.agentId])) && !texts.some((t) => BY.test(t))) lacks.add('agent');
  const began = where.startId && has(f[where.startId]);
  if (where.startId || where.timeOn) { if (!began && !(Array.isArray(worklogs) && worklogs.length)) lacks.add('times'); }
  return PARTS.filter((p) => lacks.has(p));
}

export function lineOf(r: { key: string; title: string; missing: Part[] }): string {
  return r.key + '  ' + (r.missing.length ? 'missing: ' + r.missing.join(', ') : 'complete') + '  ' + clean(r.title, 80);
}

type Options = { env?: Record<string, string | undefined>; doFetch?: typeof fetch; now?: () => number; days?: number };

async function audit(count: number, o: Options = {}) {
  const e = o.env || process.env, doFetch = o.doFetch || fetch, now = (o.now || Date.now)();
  const read = readJira(e);
  if ('error' in read) throw new Error(clean(redactJira(read.error, e), 300));
  const s = read.settings;
  const call = async (path: string) => {
    let r: Response;
    try { r = await doFetch(s.url + '/rest/api/3' + path, { redirect: 'manual', headers: { authorization: 'Basic ' + Buffer.from(s.user + ':' + s.token).toString('base64'), accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); } catch (err) { throw new Error(redactJira('Jira at ' + s.host + ' did not answer (' + clean(err && (err as Error).message, 120) + ').', e)); }
    if (!r.ok) throw new Error(redactJira('Jira at ' + s.host + ' answered ' + r.status + ' to ' + path.split('?')[0].replace(/[A-Z][A-Z0-9_]*-\d+/g, 'KEY') + '.', e));
    return r.json();
  };
  const tolerant = async (path: string) => { try { return await call(path); } catch { return null; } };
  const all = await tolerant('/field');
  const names = namesOf(e), startName = String(e.RELAY_JIRA_START_FIELD || '').trim() || 'Start date';
  const find = (name: string | undefined, type?: string) => { const h = name && Array.isArray(all) ? all.find((x) => x && sameName(x.name, name) && (!type || (x.schema && x.schema.type === type))) : null; return h ? String(h.id) : null; };
  const config = await tolerant('/configuration');
  const where: Where = { startId: find(startName, 'date'), agentId: find(names.agent), prLinkId: find(names.prLink), timeOn: !!config && config.timeTrackingEnabled === true };
  const fields = ['summary', 'labels', 'comment', 'updated', ...[where.startId, where.agentId, where.prLinkId].filter(Boolean)].join(',');
  const jql = 'project = ' + s.project + ' AND labels = ' + DONE + (o.days ? ' AND updated >= -' + o.days + 'd' : '') + ' ORDER BY updated DESC';
  const found: Issue[] = [];
  for (let token = ''; found.length < count;) {
    const page = await call('/search/jql?jql=' + encodeURIComponent(jql) + '&maxResults=' + Math.min(100, count) + '&fields=' + encodeURIComponent(fields) + (token ? '&nextPageToken=' + encodeURIComponent(token) : ''));
    for (const i of (page && page.issues) || []) {
      const f = (i && i.fields) || {};
      if ((f.labels || []).includes(DONE) && (!o.days || Date.parse(f.updated) >= now - o.days * 86400000)) found.push(i);
    }
    if (!page || page.isLast !== false || !page.nextPageToken) break;
    token = page.nextPageToken;
  }
  found.sort((a, b) => Date.parse(b.fields.updated) - Date.parse(a.fields.updated));
  const results = [];
  for (const issue of found.slice(0, count)) {
    const links = await call('/issue/' + issue.key + '/remotelink');
    const logs = await call('/issue/' + issue.key + '/worklog');
    results.push({ key: String(issue.key), title: clean(issue.fields.summary, 120), missing: missingParts(issue, links, (logs && logs.worklogs) || [], where) });
  }
  const unaudited = where.startId || where.timeOn ? null : 'The project has no ' + startName + ' field and no time tracking, so times are not audited.';
  return { results, unaudited, complete: results.filter((r) => !r.missing.length).length };
}

const fold = (text: unknown) => String(text == null ? '' : text).replace(/\s+/g, ' ').trim();

export function doublesOf(issues: Issue[]): string[][] {
  const groups = new Map<string, Issue[]>();
  for (const i of issues) {
    const f = (i && i.fields) || {}, id = JSON.stringify([fold(f.summary), fold(fromAdf(f.description))]);
    groups.set(id, [...(groups.get(id) || []), i]);
  }
  const num = (k: string) => Number(/(\d+)$/.exec(k)?.[1] || 0);
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.map((i) => String(i.key)).sort((a, b) => num(a) - num(b)));
}

async function doubles(o: Options = {}): Promise<string[][]> {
  const e = o.env || process.env, doFetch = o.doFetch || fetch;
  const read = readJira(e);
  if ('error' in read) throw new Error(clean(redactJira(read.error, e), 300));
  const s = read.settings, issues: Issue[] = [];
  const jql = 'project = ' + s.project + ' ORDER BY created ASC';
  for (let token = ''; ;) {
    let r: Response;
    const path = '/search/jql?jql=' + encodeURIComponent(jql) + '&maxResults=100&fields=summary,description' + (token ? '&nextPageToken=' + encodeURIComponent(token) : '');
    try { r = await doFetch(s.url + '/rest/api/3' + path, { redirect: 'manual', headers: { authorization: 'Basic ' + Buffer.from(s.user + ':' + s.token).toString('base64'), accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); } catch (err) { throw new Error(redactJira('Jira at ' + s.host + ' did not answer (' + clean(err && (err as Error).message, 120) + ').', e)); }
    if (!r.ok) throw new Error(redactJira('Jira at ' + s.host + ' answered ' + r.status + ' to /search/jql.', e));
    const page: any = await r.json();
    issues.push(...((page && page.issues) || []));
    if (!page || page.isLast !== false || !page.nextPageToken) break;
    token = page.nextPageToken;
  }
  return doublesOf(issues);
}

async function runDoubles(o: Options, out: typeof console.log): Promise<number> {
  let found: string[][];
  try { found = await doubles(o); } catch (e) { console.error('jira-audit: ' + clean((e as Error).message, 300)); return 2; }
  for (const g of found) out('double  ' + g.join(', '));
  out(found.length ? found.length + (found.length === 1 ? ' room ticket' : ' room tickets') + ' held by more than one Jira issue.' : 'No room ticket is held by more than one Jira issue.');
  return found.length ? 1 : 0;
}

const share = (complete: number, checked: number) => (checked ? Math.round((complete / checked) * 100) : null);

async function run(args: string[], o: Options = {}, out: typeof console.log = console.log): Promise<number> {
  const raw = args[0];
  if (raw === 'doubles' && args.length === 1) return runDoubles(o, out);
  if (args.length > 1 || (raw !== undefined && !/^[1-9]\d{0,2}$/.test(raw)) || Number(raw) > 100) { console.error('Use: ticket.ts jira-audit [N], N from 1 to 100.'); return 2; }
  let r;
  try { r = await audit(raw === undefined ? 20 : Number(raw), o); } catch (e) { console.error('jira-audit: ' + clean((e as Error).message, 300)); return 2; }
  for (const x of r.results) out(lineOf(x));
  out('Checked ' + r.results.length + ' finished ' + (r.results.length === 1 ? 'ticket' : 'tickets') + ': ' + r.complete + ' complete' + (r.results.length ? ' (' + share(r.complete, r.results.length) + '%).' : '.'));
  if (r.unaudited) out(r.unaudited);
  return r.results.length === r.complete ? 0 : 1;
}

function health(options: Options & { ttlMs?: number } = {}) {
  const e = options.env || process.env;
  const ttl = options.ttlMs || (Number(e.RELAY_JIRA_AUDIT_MS) > 0 ? Number(e.RELAY_JIRA_AUDIT_MS) : 15 * 60 * 1000);
  const clock = options.now || Date.now;
  let last: any = null, tried = -Infinity, running: Promise<void> | null = null;
  const used = () => isJira(e.RELAY_TICKET_STORE) || isJira(e.RELAY_TICKET_MIRROR);
  const refresh = (): Promise<void> => {
    if (running) return running;
    tried = clock();
    running = audit(50, { ...options, days: 7 }).then((r) => { last = { at: new Date(clock()).toISOString(), days: 7, checked: r.results.length, complete: r.complete, share: share(r.complete, r.results.length), error: null }; }, (err) => { last = Object.assign({ at: null, days: 7, checked: 0, complete: 0, share: null }, last, { error: clean(err && err.message, 300) }); }).finally(() => { running = null; });
    return running;
  };
  return {
    view() {
      if (!used()) return null;
      if (clock() - tried >= ttl) refresh();
      return last;
    },
    refresh
  };
}

export { audit, run, health, doubles };
