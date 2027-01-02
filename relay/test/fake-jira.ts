// A fake Jira Cloud for relay/ticket-stores/jira.ts's tests, so none of them calls the real Jira.
// start(options) listens on a free port of this computer and returns { url, user, token, issues, calls, close, ... }.
// It answers only the calls the store makes (REST API version 3, basic auth of user and token):
//   GET /myself, GET /project/KEY (404 when options.project is set to another key), GET /project/KEY/statuses, POST /issue, GET, PUT and DELETE /issue/KEY,
//   GET and POST /issue/KEY/transitions, GET and PUT /issue/KEY/properties/NAME, GET and POST /issue/KEY/comment, GET and POST /issue/KEY/remotelink (a POST with a globalId already there updates that link; issue.links holds them),
//   POST /issueLink (inwardIssue is blocked by outwardIssue), DELETE /issueLink/ID, and GET /search/jql with a page token.
// The fake keeps its own clock, one second more for each write. A search understands project = KEY, updated >= -Nm (N minutes ago on that clock) and ORDER BY created ASC, and pages by options.pageSize.
// options.searchChangelog caps the changelog entries a search shows (100 by default, as Jira does); GET /issue/KEY/changelog pages all of them by options.changelogPage (100 by default).
// options.fields lists the project's fields for GET /field ({ id, name, custom, schema }); a PUT keeps each customfield_ value and shows it in the issue's fields (null takes it away).
// GET /issueLinkType answers options.linkTypes ({ name, inward, outward }; Blocks, Duplicate and Relates by default; a POST /issueLink of another type is a 400), GET /resolution options.resolutions (Done and Duplicate by default),
// and a transition may carry fields.resolution (a name not in the list is a 400; issue.resolution keeps it). A POST or PUT of fields.parent needs an Epic as the parent, or the issue to be of a type named Sub-task; a Sub-task made with no parent is a 400. A PUT of fields.issuetype changes the type to one of the project's (a Sub-task cannot change). A search understands parent = KEY.
// GET /priority answers 403 with options.refusePriorityList, else options.priorities (Highest, High, Medium, Low and Lowest by default), GET /project/KEY/components and /versions options.components and options.versions (none by default); a PUT keeps fields.priority, components and fixVersions (names), and answers 400 for any PUT that holds a key of options.refuseFields.
// POST /issue/KEY/attachments keeps { filename, content } in issue.attachments (a 400 when options.refuseAttachments; a call with no X-Atlassian-Token: no-check is a 400), and GET /mypermissions answers CREATE_ATTACHMENTS.
// GET /configuration answers { timeTrackingEnabled: options.timeTracking === true } (403 when options.refuseConfiguration); GET and POST /issue/KEY/worklog keep { timeSpentSeconds, started, comment } in issue.worklogs (a POST is a 400 when time tracking is off or when options.refuseWorklog).
// options.board turns on a Jira Software board of the project: { id (7 by default), backlog, sprints, activeSprint (true by default with sprints), refuseBoard }. GET /rest/agile/1.0/board?projectKeyOrId=KEY, GET /rest/agile/1.0/board/ID/features ({ features: [{ feature, state: ENABLED or DISABLED }] }), GET /rest/agile/1.0/board/ID/sprint?state=active, POST /rest/agile/1.0/sprint/ID/issue and POST /rest/agile/1.0/board/ID/issue ({ issues: [key] }; a 403 with refuseBoard) set issue.sprint and issue.onBoard. With backlog on a new issue has onBoard false, as in Jira. Without options.board the board list is empty.
// options.clock is the fake's first time in milliseconds (2026-12-28T10:00:00Z by default).
// options.issueTypes names the project's issue types (Task by default); a POST /issue of another type is a 400, and so is one of a type in options.refuseTypes. options.statuses names the project's statuses (To Do, In Progress and Done by default). A transition may go to any of them.
// Test hooks on the returned object: limit(n, seconds) answers the next n calls with 429 and Retry-After: seconds;
// refuse() answers every call with 401; age(key, minutes) says the issue last changed that long ago; edit(key, changes) changes it as a person in Jira would; assign(key, accountId, by) sets the assignee as the account by, with a changelog entry (a search with expand=changelog shows it); calls holds { method, path, query, body } of each call that reached a route.
import http from 'http';

const LINKS = [{ name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, { name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' }, { name: 'Relates', inward: 'relates to', outward: 'relates to' }];
const KEY = /^([A-Z][A-Z0-9_]*)-(\d+)$/;

function start(options?) {
  const o = options || {};
  const user = o.user || 'me@example.com', token = o.token || 'secret-token';
  const statuses = (o.statuses || ['To Do', 'In Progress', 'Done']).map((name, i) => ({ id: String(10 + i), name }));
  const types: string[] = o.issueTypes || ['Task'];
  const linkTypes: any[] = o.linkTypes || LINKS;
  const resolutions: string[] = o.resolutions || ['Done', 'Duplicate'];
  const pageSize = o.pageSize || 50;
  const searchLog = o.searchChangelog || 100;
  const logPage = o.changelogPage || 100;
  const issues = new Map<string, any>();
  const links = new Map<string, any>();
  const counts = new Map<string, number>();
  const calls: any[] = [];
  let limited = 0, retryAfter = 1, refused = false, nextLink = 1;
  let now = Number.isFinite(o.clock) ? o.clock : Date.parse('2026-12-28T10:00:00Z');
  const iso = (ms) => new Date(ms).toISOString().replace('Z', '+0000');
  const stamp = () => iso(now += 1000);
  const send = (res, status, body?, headers?) => { res.writeHead(status, Object.assign({ 'content-type': 'application/json' }, headers || {})); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const shown = (i, props?, expand?) => ({
    id: String(i.n), key: i.key, self: 'x/' + i.key,
    fields: {
      assignee: i.assignee ? { accountId: i.assignee, displayName: 'Name of ' + i.assignee } : null,
      ...i.custom, summary: i.summary, description: i.description, labels: i.labels.slice(), created: i.created, updated: i.updated,
      comment: { comments: i.comments, total: i.comments.length }, status: { name: i.status }, issuetype: { name: i.type },
      ...(i.parent ? { parent: { key: i.parent } } : {}), ...(i.priority ? { priority: { name: i.priority } } : {}), components: i.components.map((name) => ({ name })), fixVersions: i.fixVersions.map((name) => ({ name })), ...(i.resolution ? { resolution: { name: i.resolution } } : {}),
      issuelinks: [...links.values()].flatMap<any>((l) => (l.inward === i.key ? [{ id: l.id, type: l.type, inwardIssue: { key: l.outward } }] : l.outward === i.key ? [{ id: l.id, type: l.type, outwardIssue: { key: l.inward } }] : []))
    },
    properties: props ? Object.fromEntries(props.filter((p) => p in i.props).map((p) => [p, i.props[p]])) : {},
    ...(expand ? { changelog: { histories: i.histories.slice(0, searchLog) } } : {})
  });
  const badParent = (type: string, parent?: string) => {
    if (/^sub-?task$/i.test(type) && !parent) return 'A sub-task needs a parent.';
    if (!parent) return null;
    const up = issues.get(parent);
    if (!up) return 'The parent does not exist.';
    return /^sub-?task$/i.test(type) || up.type === 'Epic' ? null : 'The parent must be an Epic.';
  };
  const touch = (i) => { i.updated = stamp(); };
  const attach = (link) => { for (const k of [link.inward, link.outward]) { const i = issues.get(k); if (i) touch(i); } };

  async function route(req, res, url, body, raw?: Buffer) {
    const q = url.searchParams, p = url.pathname.replace(/^\/rest\/api\/3/, '');
    let m;
    const board = o.board || null, boardId = board ? (board.id || 7) : 0;
    if (req.method === 'GET' && p === '/rest/agile/1.0/board') return send(res, 200, { values: board ? [{ id: boardId, name: 'Board', type: 'scrum' }] : [] });
    if (req.method === 'GET' && p === '/rest/agile/1.0/board/' + boardId + '/features') return send(res, 200, { features: [{ feature: 'BACKLOG', state: board.backlog ? 'ENABLED' : 'DISABLED' }, { feature: 'SPRINTS', state: board.sprints ? 'ENABLED' : 'DISABLED' }] });
    if (req.method === 'GET' && p === '/rest/agile/1.0/board/' + boardId + '/sprint') return send(res, 200, { values: board.sprints && board.activeSprint !== false ? [{ id: 3, state: 'active' }] : [] });
    if (req.method === 'POST' && (m = /^\/rest\/agile\/1\.0\/(sprint|board)\/(\d+)\/issue$/.exec(p)) && board) {
      if (board.refuseBoard) return send(res, board.refuseBoard === true ? 403 : board.refuseBoard, { errorMessages: ['You do not have permission to move issues.'] });
      for (const k of (body && body.issues) || []) { const i = issues.get(k); if (!i) return send(res, 404, { errorMessages: ['Issue does not exist.'] }); if (m[1] === 'sprint') i.sprint = Number(m[2]); i.onBoard = true; touch(i); }
      return send(res, 204);
    }
    if (req.method === 'GET' && p === '/myself') return send(res, 200, { accountId: 'acct-me', emailAddress: user });
    if (req.method === 'GET' && (m = /^\/project\/([A-Z][A-Z0-9_]*)$/.exec(p))) return o.project && m[1] !== o.project ? send(res, 404, { errorMessages: ['No project could be found with key \'' + m[1] + '\'.'] }) : send(res, 200, { key: m[1], name: m[1] });
    if (req.method === 'GET' && (m = /^\/project\/([A-Z][A-Z0-9_]*)\/statuses$/.exec(p))) return send(res, 200, types.map((name, n) => ({ id: String(1 + n), name, statuses })));
    if (req.method === 'GET' && p === '/issueLinkType') return send(res, 200, { issueLinkTypes: linkTypes.map((t, n) => ({ id: String(n + 1), ...t })) });
    if (req.method === 'GET' && p === '/resolution') return send(res, 200, resolutions.map((name, n) => ({ id: String(n + 1), name })));
    if (req.method === 'GET' && p === '/priority' && o.refusePriorityList) return send(res, 403, { errorMessages: ['You do not have permission.'] });
    if (req.method === 'GET' && p === '/priority') return send(res, 200, (o.priorities || ['Highest', 'High', 'Medium', 'Low', 'Lowest']).map((name, n) => ({ id: String(n + 1), name })));
    if (req.method === 'GET' && (m = /^\/project\/([A-Z][A-Z0-9_]*)\/(components|versions)$/.exec(p))) return send(res, 200, ((m[2] === 'components' ? o.components : o.versions) || []).map((name, n) => ({ id: String(n + 1), name })));
    if (req.method === 'GET' && p === '/mypermissions') return send(res, 200, { permissions: { CREATE_ATTACHMENTS: { havePermission: o.refuseAttachments !== true } } });
    if (req.method === 'GET' && p === '/configuration') return o.refuseConfiguration ? send(res, 403, { errorMessages: ['You do not have permission.'] }) : send(res, 200, { timeTrackingEnabled: o.timeTracking === true });
    if (req.method === 'GET' && p === '/field') return send(res, 200, o.fields || []);
    if (req.method === 'POST' && p === '/issue') {
      const f = body.fields || {};
      if (!f.project || f.project.key !== o.project && o.project) return send(res, 400, { errors: { project: 'unknown project' } });
      const key = f.project.key;
      const type = f.issuetype && f.issuetype.name;
      if (o.refuseTypes && o.refuseTypes.includes(type)) return send(res, 400, { errors: { customfield_1: 'Epic Name is required.' } });
      if (!types.includes(type)) return send(res, 400, { errors: { issuetype: 'The issue type selected is invalid.' } });
      const wrong = badParent(type, f.parent && f.parent.key);
      if (wrong) return send(res, 400, { errors: { parent: wrong } });
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      const at = stamp();
      const issue = { n, type, key: key + '-' + n, summary: f.summary, description: f.description || null, labels: (f.labels || []).slice(), onBoard: !(o.board && o.board.backlog), sprint: null as number | null, status: statuses[0].name, created: at, updated: at, props: {}, comments: [], worklogs: [] as any[], links: [] as any[], assignee: null as string | null, parent: (f.parent && f.parent.key) as string | null, resolution: null as string | null, histories: [] as any[], custom: {} as Record<string, any>, priority: null as string | null, components: [] as string[], fixVersions: [] as string[] };
      issues.set(issue.key, issue);
      return send(res, 201, { id: String(n), key: issue.key });
    }
    if ((m = /^\/issue\/([A-Z][A-Z0-9_]*-\d+)(?:\/(transitions|comment|worklog|remotelink|attachments|properties\/([\w.-]+)))?$/.exec(p))) {
      const issue = issues.get(m[1]);
      if (!issue) return send(res, 404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
      if (!m[2]) {
        if (req.method === 'GET') return send(res, 200, shown(issue, (q.get('properties') || '').split(',').filter(Boolean)));
        if (req.method === 'DELETE') { issues.delete(issue.key); return send(res, 204); }
        if (req.method === 'PUT') {
          const f = (body && body.fields) || {};
          if ('summary' in f) issue.summary = f.summary;
          if ('description' in f) issue.description = f.description;
          if ('labels' in f) issue.labels = f.labels.slice();
          if (f.issuetype) {
            if (!types.includes(f.issuetype.name) || /^sub-?task$/i.test(issue.type)) return send(res, 400, { errors: { issuetype: 'The issue type is not valid.' } });
            issue.type = f.issuetype.name;
          }
          if (f.parent) {
            const wrong = badParent(issue.type, f.parent.key);
            if (wrong) return send(res, 400, { errors: { parent: wrong } });
            issue.parent = f.parent.key;
          }
          if (o.refuseFields && Object.keys(f).some((k) => o.refuseFields.includes(k))) return send(res, 400, { errors: { [Object.keys(f)[0]]: 'Field cannot be set. It is not on the appropriate screen.' } });
          if (f.priority) issue.priority = f.priority.name;
          if (f.components) issue.components = f.components.map((c) => c.name);
          if (f.fixVersions) issue.fixVersions = f.fixVersions.map((c) => c.name);
          for (const k of Object.keys(f)) if (k.startsWith('customfield_')) { if (f[k] === null) delete issue.custom[k]; else issue.custom[k] = f[k]; }
          touch(issue);
          return send(res, 204);
        }
      } else if (m[2] === 'transitions') {
        if (req.method === 'GET') return send(res, 200, { transitions: statuses.filter((s) => s.name !== issue.status).map((s) => ({ id: 'to-' + s.id, name: s.name, to: { id: s.id, name: s.name } })) });
        if (req.method === 'POST') {
          const to = statuses.find((s) => 'to-' + s.id === (body.transition && body.transition.id));
          if (!to) return send(res, 400, { errorMessages: ['Transition is not valid.'] });
          const resolution = body.fields && body.fields.resolution && body.fields.resolution.name;
          if (resolution && !resolutions.includes(resolution)) return send(res, 400, { errors: { resolution: 'The resolution is not valid.' } });
          if (resolution) issue.resolution = resolution;
          issue.status = to.name; touch(issue);
          return send(res, 204);
        }
      } else if (m[2] === 'attachments') {
        if (req.method === 'POST') {
          if (o.refuseAttachments) return send(res, 400, { errorMessages: ['The attachment was refused.'] });
          const found = /filename="([^"]*)"\r\n(?:[^\r\n]*\r\n)*?\r\n([\s\S]*)\r\n--[^\r\n]*--\r\n?$/.exec(raw!.toString('latin1'));
          if (!found || req.headers['x-atlassian-token'] !== 'no-check') return send(res, 400, { errorMessages: ['No file, or the X-Atlassian-Token header is missing.'] });
          const file = { id: String((issue.attachments || []).length + 1), filename: found[1], content: Buffer.from(found[2], 'latin1') };
          issue.attachments = (issue.attachments || []).concat([file]);
          touch(issue);
          return send(res, 200, [{ id: file.id, filename: file.filename, size: file.content.length }]);
        }
      } else if (m[2] === 'remotelink') {
        if (req.method === 'GET') return send(res, 200, issue.links);
        if (req.method === 'POST') {
          const at = issue.links.findIndex((l) => body.globalId && l.globalId === body.globalId);
          const link = { id: at >= 0 ? issue.links[at].id : issue.links.length + 1, ...body };
          if (at >= 0) issue.links[at] = link; else issue.links.push(link);
          touch(issue);
          return send(res, at >= 0 ? 200 : 201, { id: link.id, self: 'x' });
        }
      } else if (m[2] === 'worklog') {
        if (req.method === 'GET') return send(res, 200, { worklogs: issue.worklogs, total: issue.worklogs.length });
        if (req.method === 'POST') {
          if (o.timeTracking !== true || o.refuseWorklog) return send(res, 400, { errorMessages: ['Time tracking is not enabled.'] });
          issue.worklogs.push({ id: String(issue.worklogs.length + 1), timeSpentSeconds: body.timeSpentSeconds, started: body.started, comment: body.comment });
          touch(issue);
          return send(res, 201, { id: String(issue.worklogs.length) });
        }
      } else if (m[2] === 'comment') {
        if (req.method === 'GET') return send(res, 200, { comments: issue.comments, total: issue.comments.length });
        if (req.method === 'POST') {
          const c = { id: String(issue.comments.length + 1), author: { accountId: o.commenter || 'acct-me' }, body: body.body, created: stamp(), updated: stamp() };
          issue.comments.push(c); touch(issue);
          return send(res, 201, c);
        }
      } else if (req.method === 'GET') {
        return m[3] in issue.props ? send(res, 200, { key: m[3], value: issue.props[m[3]] }) : send(res, 404, { errorMessages: ['Issue property does not exist.'] });
      } else if (req.method === 'PUT') {
        issue.props[m[3]] = body; touch(issue);
        return send(res, 200);
      }
    }
    if (req.method === 'POST' && p === '/issueLink') {
      const inward = body.inwardIssue && body.inwardIssue.key, outward = body.outwardIssue && body.outwardIssue.key;
      if (!issues.has(inward) || !issues.has(outward)) return send(res, 404, { errorMessages: ['Issue does not exist.'] });
      const type = linkTypes.find((t) => body.type && t.name === body.type.name);
      if (!type) return send(res, 400, { errorMessages: ['No issue link type with name \'' + (body.type && body.type.name) + '\' found.'] });
      const link = { id: String(nextLink++), inward, outward, type };
      links.set(link.id, link); attach(link);
      return send(res, 201);
    }
    if (req.method === 'DELETE' && (m = /^\/issueLink\/(\d+)$/.exec(p))) {
      const link = links.get(m[1]);
      if (!link) return send(res, 404, { errorMessages: ['No link.'] });
      links.delete(m[1]); attach(link);
      return send(res, 204);
    }
    if (req.method === 'GET' && (m = /^\/issue\/([A-Z][A-Z0-9_]*-\d+)\/changelog$/.exec(p))) {
      const issue = issues.get(m[1]);
      if (!issue) return send(res, 404, { errorMessages: ['Issue does not exist.'] });
      const at = Number(q.get('startAt')) || 0, size = Math.min(Number(q.get('maxResults')) || logPage, logPage);
      return send(res, 200, { startAt: at, maxResults: size, total: issue.histories.length, isLast: at + size >= issue.histories.length, values: issue.histories.slice(at, at + size) });
    }
    if (req.method === 'GET' && p === '/search/jql') {
      const jql = q.get('jql') || '';
      const project = /project\s*=\s*"?([A-Z][A-Z0-9_]*)"?/.exec(jql);
      const under = /parent\s*=\s*"?([A-Z][A-Z0-9_]*-\d+)"?/.exec(jql);
      const since = /updated\s*>=\s*-(\d+)m/.exec(jql);
      let list = [...issues.values()].filter((i) => (!project || KEY.exec(i.key)![1] === project[1]) && (!under || i.parent === under[1]) && (!since || Date.parse(i.updated) >= now - Number(since[1]) * 60000));
      list = list.sort((a, b) => a.n - b.n || a.key.localeCompare(b.key));
      const start = q.get('nextPageToken') ? Number(q.get('nextPageToken')) : 0;
      const size = Math.min(Number(q.get('maxResults')) || pageSize, pageSize);
      const page = list.slice(start, start + size);
      const props = (q.get('properties') || '').split(',').filter(Boolean);
      const more = start + size < list.length;
      return send(res, 200, Object.assign({ issues: page.map((i) => shown(i, props, (q.get('expand') || '').includes('changelog'))), isLast: !more }, more ? { nextPageToken: String(start + size) } : {}));
    }
    return send(res, 404, { errorMessages: ['Not found: ' + req.method + ' ' + p] });
  }

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://localhost');
      const raw = Buffer.concat(chunks), text = raw.toString('utf8');
      const multipart = /^multipart\/form-data/.test(String(req.headers['content-type'] || ''));
      const body = text && !multipart ? JSON.parse(text) : null;
      calls.push({ method: req.method, path: url.pathname.replace(/^\/rest\/api\/3/, ''), query: Object.fromEntries(url.searchParams), body });
      if (refused || req.headers.authorization !== 'Basic ' + Buffer.from(user + ':' + token).toString('base64')) return send(res, 401, { message: 'Client must be authenticated to access this resource.' });
      if (limited > 0) { limited--; return send(res, 429, { message: 'Rate limit exceeded' }, { 'retry-after': String(retryAfter) }); }
      route(req, res, url, body, raw).catch((e) => send(res, 500, { errorMessages: [e.message] }));
    });
  });
  return new Promise<any>((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = (server.address() as any).port;
    resolve({
      url: 'http://127.0.0.1:' + port, user, token, issues, links, calls, statuses: statuses.map((s) => s.name),
      limit(n, seconds) { limited = n; retryAfter = seconds; },
      refuse() { refused = true; },
      assign(key, accountId, by) { const i = issues.get(key); i.histories.push({ id: String(i.histories.length + 1), author: { accountId: by, displayName: 'Name of ' + by }, created: stamp(), items: [{ field: 'assignee', to: accountId }] }); i.assignee = accountId; touch(i); },
      age(key, minutes) { issues.get(key).updated = iso(now - minutes * 60000); },
      edit(key, changes) { const i = issues.get(key); Object.assign(i, changes); touch(i); },
      close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); })
    });
  }));
}
export { start };
