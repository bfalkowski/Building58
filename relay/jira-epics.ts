// The dry run of the old epics (ticket 2510, part 4 of 2505; design in docs/design/jira-project.md, section 4). It reads the project and says, for each Epic, what the room would change. It writes nothing to Jira: every request is a GET.
//   bun relay/ticket.ts jira-epics     needs RELAY_JIRA_URL, _PROJECT, _USER and _TOKEN in its environment, as jira-audit does. Exit 0 when it read Jira, 2 when it could not or was used wrong.
// One line for each epic, oldest first: KEY  kind  N children (keys)  change  title. The kind, first match wins:
//   roadmap    the label b58-roadmap (made by hand): leave it
//   jam        the label of RELAY_JIRA_JAM_TYPE, or the room's b58 property with kind jam (read, not trusted): retype to Task, and move its children if it has any
//   part epic  a title that holds "part K" (the part rule made it an epic): retype to Task, and move its children under their real epic
//   other      any other epic: leave it
// Text from Jira goes through oneLine and the key scrub; the site address, the account and the token are never printed (redactJira).
// Tests: relay/test/jira-epics.test.ts, on the fake Jira.
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';
import { readJira, redactJira } from './jira-settings.ts';
import { jamLabel } from './jira-types.ts';

const clean = (text: unknown, limit = 200) => oneLine(scrub(String(text == null ? '' : text)), limit);
type Options = { env?: Record<string, string | undefined>; doFetch?: typeof fetch };
type Issue = { key: string; fields: Record<string, any> };
export type Kind = 'roadmap' | 'jam' | 'part epic' | 'other';

export function kindOf(title: string, labels: string[], jam: string | null, propertyKind: unknown): Kind {
  if (labels.includes('b58-roadmap')) return 'roadmap';
  if ((jam && labels.includes(jam)) || propertyKind === 'jam') return 'jam';
  if (/\bpart\s+\d+/i.test(title)) return 'part epic';
  return 'other';
}

export function changeOf(kind: Kind, children: number): string {
  if (kind === 'roadmap' || kind === 'other') return 'leave';
  return 'retype to Task' + (children ? ', move ' + children + (children === 1 ? ' child' : ' children') + ' under ' + (kind === 'part epic' ? 'their real epic' : 'a real epic') : '');
}

export function lineOf(r: { key: string; title: string; kind: Kind; children: string[] }): string {
  const kids = r.children.length ? r.children.length + (r.children.length === 1 ? ' child' : ' children') + ' (' + r.children.join(', ') + ')' : '0 children';
  return [r.key, r.kind, kids, changeOf(r.kind, r.children.length), clean(r.title, 80)].join('  ');
}

const hide = (text: string, e: Record<string, string | undefined>) => redactJira([String(e.RELAY_JIRA_URL || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, ''), String(e.RELAY_JIRA_USER || '').trim()].filter(Boolean).reduce((t, v) => t.split(v).join('[removed]'), text), e);

async function epics(o: Options = {}) {
  const e = o.env || process.env, doFetch = o.doFetch || fetch;
  const read = readJira(e);
  if ('error' in read) throw new Error(clean(redactJira(read.error, e), 300));
  const s = read.settings;
  const get = async (path: string, missingOk = false) => {
    let r: Response;
    try { r = await doFetch(s.url + '/rest/api/3' + path, { method: 'GET', redirect: 'manual', headers: { authorization: 'Basic ' + Buffer.from(s.user + ':' + s.token).toString('base64'), accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); } catch (err) {
      throw new Error(redactJira('Jira at ' + s.host + ' did not answer (' + clean(err && (err as Error).message, 120) + ').', e));
    }
    if (!r.ok) { if (missingOk && r.status === 404) return null; throw new Error(redactJira('Jira at ' + s.host + ' answered ' + r.status + ' to ' + path.split('?')[0].replace(/[A-Z][A-Z0-9_]*-\d+/g, 'KEY') + '.', e)); }
    return r.json();
  };
  const issues: Issue[] = [];
  const jql = 'project = "' + s.project + '"' + ' ORDER BY created ASC';
  for (let token = '', seen = new Set<string>(); ;) {
    const page: any = await get('/search/jql?jql=' + encodeURIComponent(jql) + '&maxResults=100&fields=summary,labels,issuetype,parent' + (token ? '&nextPageToken=' + encodeURIComponent(token) : ''));
    issues.push(...((page && page.issues) || []));
    if (!page || page.isLast !== false || !page.nextPageToken) break;
    if (seen.has(page.nextPageToken)) break;
    seen.add(page.nextPageToken);
    token = page.nextPageToken;
  }
  const kids = new Map<string, string[]>();
  for (const i of issues) {
    const up = i.fields && i.fields.parent && i.fields.parent.key;
    if (up) kids.set(String(up), [...(kids.get(String(up)) || []), String(i.key)]);
  }
  const jam = jamLabel(e.RELAY_JIRA_JAM_TYPE);
  const num = (k: string) => Number(/(\d+)$/.exec(k)?.[1] || 0);
  const results = [];
  for (const i of issues) {
    const f = i.fields || {};
    if (!f.issuetype || String(f.issuetype.name).toLowerCase() !== 'epic') continue;
    const labels: string[] = Array.isArray(f.labels) ? f.labels.map(String) : [];
    const prop = labels.includes('b58-roadmap') ? null : await get('/issue/' + i.key + '/properties/b58', true);
    const children = (kids.get(String(i.key)) || []).sort((a, b) => num(a) - num(b));
    results.push({ key: String(i.key), title: String(f.summary || ''), kind: kindOf(String(f.summary || ''), labels, jam, prop && prop.value && prop.value.kind), children });
  }
  return results;
}

async function run(args: string[], o: Options = {}, out: typeof console.log = console.log): Promise<number> {
  if (args.length) { console.error('Use: ticket.ts jira-epics (it takes no argument).'); return 2; }
  let found;
  try { found = await epics(o); } catch (err) { console.error(hide('jira-epics: ' + clean((err as Error).message, 300), o.env || process.env)); return 2; }
  for (const r of found) out(hide(lineOf(r), o.env || process.env));
  out(found.length + (found.length === 1 ? ' epic' : ' epics') + '. Nothing was written to Jira.');
  return 0;
}

export { epics, run };
