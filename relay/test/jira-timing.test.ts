// The start date, and the work logged on a Jira ticket (ticket 2258, part 6), in both modes, with the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as jira from '../ticket-stores/jira.ts';
import { check } from '../jira-start.ts';
import { start } from './fake-jira.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-timing-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const fields = (over?) => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], ...over });
const DATE = [{ id: 'customfield_9', name: 'Start date', custom: true, schema: { type: 'date' } }];
const T0 = Date.parse('2026-12-29T10:00:00Z');

async function rig(mode, o?) {
  const f = await start({ project: 'B58', issueTypes: ['Task'], fields: DATE, timeTracking: true, ...o });
  fakes.push(f);
  let at = T0;
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, now: () => at });
  const move = (minutes) => { at += minutes * 60000; };
  if (mode === 'store') return { f, store: inner, settle: async () => {}, key: (id) => id, move };
  const room: any = memory.open();
  const mirror = mirrors.attach(room, inner, { file: path.join(dir, 'm-' + n++ + '.json'), clock: fakeClock(), retryMs: 5, maxRetryMs: 10 });
  return { f, store: room, settle: () => mirror.idle(), key: (id) => mirror.mirrorId('p', id), move };
}

for (const mode of ['store', 'mirror']) {
  test(mode + ': the start date is set once, and the minutes from start to merge are logged once', async () => {
    const r = await rig(mode);
    const t = await r.store.create('p', fields());
    await r.store.update('p', t.id, { status: 'started', stage: 'building' });
    await r.settle();
    const issue = r.f.issues.get(r.key(t.id));
    assert.strictEqual(issue.custom.customfield_9, '2026-12-29');
    r.move(26 * 60);
    await r.store.update('p', t.id, { stage: 'in_review' });
    await r.settle();
    assert.strictEqual(issue.custom.customfield_9, '2026-12-29', 'a later write does not move it');
    r.move(90);
    await r.store.update('p', t.id, { status: 'done' });
    await r.settle();
    assert.strictEqual(issue.worklogs.length, 1);
    assert.strictEqual(issue.worklogs[0].timeSpentSeconds, (26 * 60 + 90) * 60);
    assert.strictEqual(issue.worklogs[0].started, '2026-12-29T10:00:00.000+0000');
    await r.store.update('p', t.id, { priority: 'high' });
    await r.settle();
    assert.strictEqual(issue.worklogs.length, 1, 'never logged twice');
  });

  test(mode + ': a date already in the field stays, and a project with no time tracking, no date field or a refusal changes nothing else', async () => {
    const off = await rig(mode, { timeTracking: false });
    const a = await off.store.create('p', fields());
    await off.store.update('p', a.id, { status: 'started' });
    off.move(30);
    await off.store.update('p', a.id, { status: 'done' });
    await off.settle();
    assert.strictEqual(off.f.issues.get(off.key(a.id)).worklogs.length, 0);
    assert.strictEqual(off.f.issues.get(off.key(a.id)).status, 'Done');
    assert.ok(off.f.calls.some((c) => c.path === '/configuration'));
    assert.ok(!off.f.calls.some((c) => c.method === 'POST' && /worklog/.test(c.path)));

    const bare = await rig(mode, { fields: [] });
    const b = await bare.store.create('p', fields());
    await bare.store.update('p', b.id, { status: 'started' });
    bare.move(5);
    await bare.store.update('p', b.id, { status: 'done' });
    await bare.settle();
    assert.deepStrictEqual(bare.f.issues.get(bare.key(b.id)).custom, {});
    assert.strictEqual(bare.f.issues.get(bare.key(b.id)).worklogs.length, 1, 'time tracking is on, so the work is logged');

    const refuse = await rig(mode, { refuseWorklog: true, refuseFields: ['customfield_9'] });
    const c = await refuse.store.create('p', fields());
    await refuse.store.update('p', c.id, { status: 'started' });
    refuse.move(5);
    await refuse.store.update('p', c.id, { status: 'done' });
    await refuse.settle();
    assert.strictEqual(refuse.f.issues.get(refuse.key(c.id)).status, 'Done', 'a refused write does not stop the ticket');

    const set = await rig(mode);
    const d = await set.store.create('p', fields());
    await set.settle();
    set.f.edit(set.key(d.id), { custom: { customfield_9: '2026-01-02' } });
    await set.store.update('p', d.id, { status: 'started' });
    await set.settle();
    assert.strictEqual(set.f.issues.get(set.key(d.id)).custom.customfield_9, '2026-01-02');
  });
}

test('the start check names a missing date field and missing time tracking, and a login that cannot read the configuration counts as off', async () => {
  const both = await start({ project: 'B58', fields: DATE, timeTracking: true });
  fakes.push(both);
  const via = (f) => ((url, init) => fetch(String(url).replace('https://acme.atlassian.net', f.url), init)) as typeof fetch;
  const env = (f) => ({ RELAY_JIRA_URL: 'https://acme.atlassian.net', RELAY_JIRA_PROJECT: 'B58', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token });
  const ok: any = await check(env(both), via(both));
  assert.strictEqual(ok.ok, true);
  assert.ok(!/time tracking|Start date/.test(ok.note || ''));
  const none = await start({ project: 'B58', fields: [], timeTracking: false });
  fakes.push(none);
  const lacking: any = await check(env(none), via(none));
  assert.strictEqual(lacking.ok, true);
  assert.match(lacking.note, /date field Start date, time tracking/);
  const hidden = await start({ project: 'B58', fields: DATE, refuseConfiguration: true });
  fakes.push(hidden);
  const h: any = await check(env(hidden), via(hidden));
  assert.match(h.note, /time tracking/);
  assert.doesNotMatch(h.note, /Start date/);
});
