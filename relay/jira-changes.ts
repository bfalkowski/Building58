// The reader of Jira changes (ticket 2197, part 1). reader({ call, project, since, now }) returns { look }, where
// look() asks Jira, with one search, for the issues of the project changed since the last look and returns them as
// { key, updated, status, assignee, history }: assignee is the account id or null, and history is the assignee changes
// the issue's changelog holds, oldest first, each { by, name, to, at } (by and to are account ids, name the display name). It reads only. What acts
// on a change lives in relay/jira-assign.ts, so a webhook can feed the same shape in place of this poll, with no
// other change. There is no inbound port.
// The cursor is the newest `updated` seen, not the clock, so a clock apart from Jira's loses nothing. The first look
// with no `since` takes the time of that look as the cursor and returns nothing. An issue whose update is at the cursor
// comes back once. The search asks for a few minutes more than the cursor, and the cursor decides what is returned.
// The search bounds the changelog it shows (about 100 entries). When an issue is assigned to room and its history holds no entry that gave it to room, the reader pages /issue/KEY/changelog for the whole history.
// fail(issue) keeps an issue the actor could not handle, so the next look returns it again.
// Tests: relay/test/jira-changes.test.ts.

const OVERLAP_MIN = 2;

function reader({ call, project, since, now, room }: { call: Function; project: string; since?: number; now?: () => number; room?: string }) {
  const clock = now || Date.now;
  let cursor = Number.isFinite(since) ? since : null;
  let atCursor = new Set<string>();
  const assignments = (histories) => {
    const history = histories.flatMap((h) => (h.items || []).filter((i) => i.field === 'assignee').map((i) => ({ by: h.author && h.author.accountId || null, name: h.author && h.author.displayName || null, to: i.to || null, at: new Date(h.created).toISOString() })));
    return history.sort((a, b) => a.at.localeCompare(b.at));
  };
  const shape = (issue) => {
    const f = issue.fields || {};
    const history = assignments((issue.changelog && issue.changelog.histories) || []);
    return { key: issue.key, updated: new Date(f.updated).toISOString(), status: f.status && f.status.name || null, assignee: f.assignee && f.assignee.accountId || null, history };
  };
  async function fullHistory(key: string) {
    const all: any[] = [];
    for (let at = 0; ;) {
      const page = await call('GET', '/issue/' + encodeURIComponent(key) + '/changelog?startAt=' + at + '&maxResults=100');
      const values = (page && page.values) || [];
      all.push(...values);
      at += values.length;
      if (!values.length || !page || page.isLast || (Number.isFinite(page.total) && at >= page.total)) break;
    }
    return assignments(all);
  }
  const failed = new Map<string, any>();
  const fail = (issue) => { failed.set(issue.key, issue); };
  async function look() {
    const again = [...failed.values()];
    failed.clear();
    const began = clock();
    if (cursor === null) { cursor = began; return again; }
    const minutes = Math.max(0, Math.ceil((began - cursor) / 60000)) + OVERLAP_MIN;
    const jql = 'project = ' + project + ' AND updated >= -' + minutes + 'm ORDER BY updated ASC';
    const got: any[] = [];
    for (let token: string | null = null; ;) {
      const page = await call('GET', '/search/jql?jql=' + encodeURIComponent(jql) + '&maxResults=100&expand=changelog&fields=status,assignee,updated' + (token ? '&nextPageToken=' + encodeURIComponent(token) : ''));
      got.push(...((page && page.issues) || []));
      if (!page || page.isLast || !page.nextPageToken) break;
      token = page.nextPageToken;
    }
    const shaped = got.map(shape);
    for (const i of shaped) if (room && i.assignee === room && !i.history.some((h) => h.to === room)) i.history = await fullHistory(i.key);
    const out = shaped.filter((i) => {
      const at = Date.parse(i.updated);
      return at > (cursor as number) || (at === cursor && !atCursor.has(i.key));
    });
    if (out.length) {
      const top = Math.max(...out.map((i) => Date.parse(i.updated)));
      atCursor = new Set(out.filter((i) => Date.parse(i.updated) === top).map((i) => i.key).concat(top === cursor ? [...atCursor] : []));
      cursor = top;
    }
    return again.filter((a) => !out.some((o) => o.key === a.key)).concat(out);
  }
  return { look, fail };
}

export { reader };
