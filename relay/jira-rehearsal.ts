// The rehearsal of a room on a real Jira project (ticket 2124). It follows docs/jira.md, step for step, on a test room that has
// RELAY_TICKET_MIRROR=jira, and checks the Jira issue's status, labels and comments after each step. It runs no model: Autopilot
// in the test room does the building. GitHub stays the store the room works from; Jira is the mirror.
//
//   bun relay/jira-rehearsal.ts [--relay <url>] [--state <folder>] [--channel office] [--repo <folder>] [--wait <minutes>]
//
// The relay (--relay, or RELAY_URL, with RELAY_KEY) is the test room's. RELAY_JIRA_URL, _PROJECT, _USER and _TOKEN name the Jira
// test project. --state is the test room's state folder, where the mirror's map says which issue each ticket became.
// --wait is how many minutes each wait may last, such as for Autopilot to build and merge (default 60). Each wait ends when the thing it waits for
// happens, or at its limit, and a step that hits its limit fails. Exit 0 when every step passed, 1 when one failed, 2 on bad use.
// rehearse(o) is the work: o.room { file, approve, get }, o.jira (reader()): get(key) answers { key, title, status, labels, comments: [{ first }] } read from Jira itself, and tag, found and done are the only writes, o.mirrorId(id), o.wait(fn, label) and o.say.
// Steps, each named as in docs/jira.md:
//   1 file      file a ticket; its issue appears in Jira in To Do with the label b58-triage and the ticket's title
//   2 approve   approve it; the issue has the label b58-ready and is still in To Do
//   3 build     Autopilot starts it; the issue is In Progress with the label b58-started
//   4 merge     its PR merges and the ticket is done; the issue is Done with the label b58-done
//   5 notes     the issue's comments hold at least the room's notes (each starts "office-note by"), and no other comment
// The room's own Jira project is used, so the rehearsal marks and limits what it touches (the person's rule of 2026-12-28):
//   every ticket it files has the title prefix [B58-TEST], and once its issue has its b58- labels the rehearsal adds the label b58-test
//   (the mirror keeps labels it does not own). It writes to an issue only through the reader: tag() refuses an issue whose title lacks
//   the prefix, and done() refuses an issue that lacks the label, so it never touches another ticket.
//   at its end, also after a failed step, it searches the project for the label, and moves each issue not Done to Done (RELAY_JIRA_STATUS_MAP's
//   done, or Done). It deletes nothing, so the person can look. A failed move fails the run.
// Tests: relay/test/jira-rehearsal.test.ts, on the fake Jira.
import path from 'path';
import os from 'os';
import fs from 'fs';
import * as state from './state.ts';
import { readJira, redactJira } from './jira-settings.ts';
import * as jiraModule from './ticket-stores/jira.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PREFIX = '[B58-TEST]';
const TAG = 'b58-test';

async function rehearse(o): Promise<any> {
  const say = o.say || (() => {});
  let r: any = { ok: false, results: [] };
  try { r = await steps(o); } finally {
    let moved = 0, failed = 0;
    try {
      for (const i of await o.jira.found()) {
        try { await o.jira.done(i.key); moved++; say('Moved ' + i.key + ' to Done.'); } catch (e) { failed++; say('FAIL cleanup ' + i.key + ': ' + String((e && e.message) || e)); }
      }
    } catch (e) { failed++; say('FAIL cleanup: ' + String((e && e.message) || e)); }
    r.cleaned = moved;
    r.ok = r.ok && !failed;
  }
  return r;
}

async function steps(o): Promise<any> {
  const say = o.say || (() => {});
  const results: any[] = [];
  const step = async (name, run) => {
    let r;
    try { r = await run(); } catch (e) { r = { ok: false, why: String((e && e.message) || e) }; }
    results.push({ name, ok: !!r.ok, why: r.why || '' });
    say((r.ok ? 'PASS ' : 'FAIL ') + name + (r.why ? ': ' + r.why : ''));
    return r.ok;
  };
  const issue = async (id) => {
    const key = o.mirrorId(id);
    return key ? o.jira.get(key) : null;
  };
  const expect = (i, status, label, title?) => {
    if (!i) return { ok: false, why: 'no issue in Jira for the ticket' };
    const seen = 'status ' + i.status + ', labels ' + (i.labels || []).join(',');
    if (i.status !== status || !(i.labels || []).includes(label) || (tagged && !(i.labels || []).includes(TAG)) || (title && i.title !== title)) return { ok: false, why: 'wanted ' + status + ' with ' + label + ', saw ' + seen };
    return { ok: true, why: i.key + ' is ' + status + ' with ' + label };
  };
  const title = PREFIX + ' Jira rehearsal ' + new Date().toISOString().slice(0, 16);
  let ticket: any = null, tagged = false;
  const gets = async (want, label) => {
    let last = null;
    const hit = await o.wait(async () => { last = await issue(ticket.id); return want(last); }, label);
    return { hit, last };
  };

  if (!(await step('1 file', async () => {
    ticket = await o.room.file(title, 'Rehearsal of docs/jira.md. Add a line to docs/jira-rehearsal.txt that says the date, and nothing else.');
    const { hit } = await gets((i) => i && i.status === 'To Do', 'the issue to appear');
    if (!hit) return { ok: false, why: 'no issue in Jira in time for ' + ticket.id };
    const ready = await gets((i) => i && (i.labels || []).includes('b58-triage'), 'the mirror to label the issue');
    if (!ready.hit) return { ok: false, why: 'the issue got no b58-triage label in time' };
    await o.jira.tag(ready.last.key);
    tagged = true;
    return expect(await issue(ticket.id), 'To Do', 'b58-triage', title);
  }))) return { ok: false, results };
  if (!(await step('2 approve', async () => {
    await o.room.approve(ticket.id);
    const { hit, last } = await gets((i) => i && (i.labels || []).includes('b58-ready'), 'the ready label');
    return hit ? expect(last, 'To Do', 'b58-ready') : { ok: false, why: 'label b58-ready did not appear' };
  }))) return { ok: false, results };
  if (!(await step('3 build', async () => {
    const { hit, last } = await gets((i) => i && i.status === 'In Progress', 'Autopilot to start the ticket');
    return hit ? expect(last, 'In Progress', 'b58-started') : { ok: false, why: 'Autopilot did not start it in time' };
  }))) return { ok: false, results };
  if (!(await step('4 merge', async () => {
    const done = await o.wait(async () => (await o.room.get(ticket.id)).status === 'done', 'the ticket to be done');
    if (!done) return { ok: false, why: 'the ticket was not done in time' };
    const { hit, last } = await gets((i) => i && i.status === 'Done', 'the issue to be Done');
    return hit ? expect(last, 'Done', 'b58-done') : { ok: false, why: 'the issue did not reach Done' };
  }))) return { ok: false, results };
  await step('5 notes', async () => {
    const i = await issue(ticket.id);
    const mine = (await o.room.get(ticket.id)).notes || [];
    const there = ((i && i.comments) || []).filter((c) => /^office-note by /.test(c.first));
    const others = ((i && i.comments) || []).filter((c) => !/^office-note by /.test(c.first));
    if (others.length) return { ok: false, why: others.length + ' comments in Jira are not room notes, so a person or another tool wrote them' };
    if (there.length < mine.length) return { ok: false, why: 'the room has ' + mine.length + ' notes, Jira shows ' + there.length };
    return { ok: true, why: there.length + ' notes in Jira for ' + o.mirrorId(ticket.id) };
  });
  return { ok: results.every((r) => r.ok), results };
}

function reader(settings, doneStatus = 'Done') {
  const auth = 'Basic ' + Buffer.from(settings.user + ':' + settings.token).toString('base64');
  const call = async (method, tail, body?) => {
    const r = await fetch(settings.url + '/rest/api/3' + tail, { method, headers: { Authorization: auth, Accept: 'application/json', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Jira answered ' + r.status + ' for ' + method + ' ' + tail.split('?')[0]);
    return r.status === 204 ? {} : r.json();
  };
  const first = (c) => String(jiraModule.fromAdf(c.body) || '').split('\n')[0];
  const get = async (key) => {
    const j: any = await call('GET', '/issue/' + encodeURIComponent(key) + '?fields=summary,status,labels,comment');
    if (!j) return null;
    return { key, title: j.fields.summary, status: j.fields.status.name, labels: j.fields.labels || [], comments: ((j.fields.comment || {}).comments || []).map((c) => ({ first: first(c) })) };
  };
  return {
    get,
    tag: async (key) => {
      const i = await get(key);
      if (!i) throw new Error(key + ' is not in Jira.');
      if (!i.title.startsWith(PREFIX)) throw new Error('Refused: ' + key + ' has no ' + PREFIX + ' title, so the rehearsal does not tag it.');
      if (!i.labels.includes(TAG)) await call('PUT', '/issue/' + encodeURIComponent(key), { fields: { labels: i.labels.concat(TAG) } });
    },
    found: async () => {
      const j: any = await call('GET', '/search/jql?jql=' + encodeURIComponent('project = "' + settings.project + '" AND labels = "' + TAG + '" ORDER BY created ASC') + '&maxResults=100&fields=summary,status,labels');
      return ((j && j.issues) || []).filter((i) => (i.fields.labels || []).includes(TAG) && i.fields.status.name !== doneStatus).map((i) => ({ key: i.key }));
    },
    done: async (key) => {
      const i = await get(key);
      if (!i || !i.labels.includes(TAG)) throw new Error('Refused: ' + key + ' has no label ' + TAG + ', so the rehearsal does not write to it.');
      const t: any = await call('GET', '/issue/' + encodeURIComponent(key) + '/transitions');
      const hit = ((t && t.transitions) || []).find((x) => x.to && String(x.to.name).toLowerCase() === doneStatus.toLowerCase());
      if (!hit) throw new Error(key + ' has no way to ' + doneStatus + ' from ' + i.status + '.');
      await call('POST', '/issue/' + encodeURIComponent(key) + '/transitions', { transition: { id: hit.id } });
    }
  };
}

async function main(argv, env) {
  const opt = (name, fallback?) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
  const read = readJira(env);
  process.env.RELAY_STATE_DIR = path.resolve(opt('--state', path.join(os.homedir(), '.office-world')));
  if (!read.settings) { console.error(read.error); return 2; }
  const channel = opt('--channel', 'office');
  const relay = String(opt('--relay', env.RELAY_URL || 'http://localhost:8787')).replace(/\/+$/, '');
  const limitMs = Number(opt('--wait', 60)) * 60000;
  const headers = { 'content-type': 'application/json', Authorization: 'Bearer ' + (env.RELAY_KEY || '') };
  const api = async (method, tail, body?) => {
    const r = await fetch(relay + '/channels/' + encodeURIComponent(channel) + '/tickets' + tail, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(method + ' ' + tail + ' answered ' + r.status + ' ' + (j.error || j.message || ''));
    return j;
  };
  let doneStatus = 'Done';
  try { doneStatus = JSON.parse(env.RELAY_JIRA_STATUS_MAP || '{}').done || 'Done'; } catch { doneStatus = 'Done'; }
  const jira = reader(read.settings, doneStatus);
  const mirrorId = (id) => {
    const file = state.file('ticket-mirror.json', 'RELAY_TICKET_MIRROR_FILE');
    if (!fs.existsSync(file)) return null;
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return ((saved.map || {})[channel] || {})[id] || null;
  };
  const wait = async (test) => {
    const started = Date.now();
    for (let n = 0; Date.now() - started < limitMs && n < 100000; n++) {
      if (await test()) return true;
      await sleep(Math.min(2000 + n * 500, 15000));
    }
    return false;
  };
  const room = {
    file: async (t, body) => { const j = await api('POST', '', { title: t, body, priority: 'normal', kind: 'docs', repo: opt('--repo', undefined) }); return j.ticket || j; },
    approve: (id) => api('POST', '/' + encodeURIComponent(id) + '/move', { to: 'ready' }),
    get: async (id) => { const j = await api('GET', '/' + encodeURIComponent(id)); return j.ticket || j; }
  };
  try {
    const r = await rehearse({ room, jira, channel, mirrorId, wait, say: (l) => console.log(redactJira(l, env)) });
    return r.ok ? 0 : 1;
  } catch (e) { console.error(redactJira(String(e.message || e), env)); return 1; }
}

if (import.meta.main) main(process.argv.slice(2), process.env).then((c) => process.exit(c));
export { rehearse, reader };
