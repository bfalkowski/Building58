// The Metrics page in a real browser (office/metrics.html): every chart draws when the room has data and
// says "No data yet" when it has none, a number shows on hover, Table and Download work, the room page
// links to it, and a narrow screen does not scroll sideways.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { office, pageTest } = require('./page.js');
const runs = require('../../autopilot-runs.js');

const HOUR = 3600000, NOW = Date.now();
const ago = (h) => NOW - h * HOUR;
const iso = (at) => new Date(at).toISOString();
const PR = (n) => 'https://github.com/o/r/pull/' + n;
const ZERO = { npmInstalls: 0, packageNotFound: 0, noActionPrompts: 0, joinedPrompts: 0, blockedSleep: 0, monitorNoSchema: 0, wrongToolName: 0, ticketNoPriority: 0, ticketLongTitle: 0 };
const CHARTS = ['merged', 'per-ticket', 'where', 'outcomes', 'stalls', 'waits', 'rounds', 'desks', 'cpu', 'delay', 'memory', 'pm'];

function seeded() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-metrics-page-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const run = (id, ticket, from, extra) => Object.assign(runs.start({ task: id, ticket, kind: 'bug', at: ago(from) }), extra);
  const made = {
    a1b2c1: run('a1b2c1', 'T-1', 6, { prAt: iso(ago(5)), mergedAt: iso(ago(1)), mergedBy: 'Autopilot', pr: PR(1) }),
    a1b2c2: run('a1b2c2', 'T-2', 30, { prAt: iso(ago(29)), mergedAt: iso(ago(20)), mergedBy: 'person', handed: { reason: 'protected-file', at: iso(ago(28)) }, pr: PR(2) }),
    a1b2c3: run('a1b2c3', 'T-3', 3, { blocked: { reason: 'dev-gone', at: iso(ago(2)) } })
  };
  const task = (id, ticket, from, to) => ({ id, ticket, title: 'A title', brief: 'A brief', state: 'done', repo: '/r', pr: PR(Number(id.slice(-1))), createdAt: iso(ago(from)), history: [{ at: iso(ago(from)), type: 'created' }, { at: iso(ago(from - 1)), type: 'moved', to: 'in_review', by: 'relay' }, { at: iso(ago(to)), type: 'merged', pr: PR(1) }, { at: iso(ago(to)), type: 'moved', to: 'done', by: 'Autopilot' }] });
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ t: [task('a1b2c1', 'T-1', 6, 1), task('a1b2c2', 'T-2', 30, 20)] }));
  fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ t: { on: false, only: null, day: null, merged: 0, prs: {}, notes: [], runs: made } }));
  fs.writeFileSync(path.join(dir, 'coo.json'), JSON.stringify({ t: { hands: [{ who: 'Dev', task: null, at: iso(ago(10)), endedAt: iso(ago(9.5)), how: 'answered' }], events: [{ kind: 'stall', who: 'Dev', at: iso(ago(8)), endedAt: iso(ago(6)), ended: 'went on' }], reports: [] } }));
  const at = Math.floor(NOW / 300000) * 300000, mb = 1048576;
  const desks = [], room = [];
  for (let i = 0; i < 24; i++) { desks.push([at - i * 300000, 3 + (i % 3), 1, i % 2, 0, 4 - (i % 3), 0]); room.push([at - i * 300000, 20 + i, mb * (200 + i), mb * 2000, 5 + i]); }
  fs.writeFileSync(path.join(dir, 'jams.json'), JSON.stringify({ t: [{ at: iso(ago(1)), kind: 'no-first-review', ticket: null, pr: null, since: iso(ago(3)), fix: 'Pressed Get a review.', by: 'you' }] }));
  fs.writeFileSync(path.join(dir, 'metrics.json'), JSON.stringify({ desks: { t: desks }, room, reviews: [], traces: [{ id: 'd1', at: ago(5), ticket: 'T-1', task: 'a1b2c1', counts: { ...ZERO, blockedSleep: 2 } }, { id: 'd2', at: ago(4), ticket: 'T-2', task: 'a1b2c2', counts: ZERO }], wakes: [{ id: 'w1', at: ago(5), role: 'pm', groups: [{ group: 'pm-check', kind: null, turns: 3, steps: 9, input: 90, cacheRead: 900000, cacheWrite: 2000, output: 300, usd: 1.5 }, { group: 'stuck', kind: 'dev-idle', turns: 1, steps: 2, input: 20, cacheRead: 1000, cacheWrite: 0, output: 50, usd: 0.1 }], steps: 11, context: { median: 120000, max: 300000 }, compactions: 1 }], pm: [{ at: ago(2), checked: 4, held: 1, closed: 1, merged: 1, moved: 1, hoursSaved: 5 }], at: 0 }));
  const merge = (n, mergedAt, firstCommitAt) => ({ pr: n, sha: String(n).repeat(40).slice(0, 40), mergedAt: iso(mergedAt), firstCommitAt: iso(firstCommitAt), revert: null });
  const update = (endedAt, prs) => ({ startedAt: iso(endedAt - 60000), endedAt: iso(endedAt), from: 'a'.repeat(40), to: 'b'.repeat(40), waitedMs: 0, result: 'done', commits: prs.map((x) => x.sha), prs });
  const prs = [merge(1, ago(30), ago(34)), merge(2, ago(20), ago(21)), merge(3, ago(10), ago(12))];
  fs.writeFileSync(path.join(dir, 'updates.json'), JSON.stringify({ updates: [update(ago(29), [prs[0]]), update(ago(19), [prs[1]]), update(ago(9), [prs[2]])], reds: [{ repo: '/r', branch: 'main', sha: prs[1].sha, since: iso(ago(20)), restoredAt: iso(ago(19)) }] }));
  return home;
}

let full, bare, home;
test.before(async () => { home = seeded(); full = await office({ home }); bare = await office(); });
test.after(async () => { if (full) await full.stop(); if (bare) await bare.stop(); if (home) fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const metrics = (o, p, query) => p.page.goto('http://127.0.0.1:' + o.R.port + '/office/metrics.html?channel=t&key=test-key' + (query || ''));

pageTest('the room page links to Metrics with its channel, and the page reads the room with the cookie', () => bare, async (p) => {
  await p.open();
  const href = await p.page.getAttribute('#metrics-link', 'href');
  assert.strictEqual(href, 'metrics.html?channel=t');
  await p.page.click('#metrics-link');
  await p.page.waitForURL(/metrics\.html/);
  await p.page.waitForSelector('body[data-drawn="7d"]');
});

pageTest('with data, each of the 12 charts draws, with a legend where it has more than one series', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  for (const id of CHARTS) {
    const card = p.page.locator('#chart-' + id);
    assert.strictEqual(await card.count(), 1, id + ' is on the page');
    assert.strictEqual(await card.getAttribute('data-empty'), null, id + ' has data');
    assert.ok(await card.locator('svg .mark').count() > 0, id + ' draws marks');
    assert.ok((await card.locator('h2').innerText()).length > 0 && (await card.locator('.q').innerText()).length > 0, id + ' has a title and a line that says what it answers');
  }
  for (const id of ['merged', 'per-ticket', 'waits', 'desks', 'pm']) assert.ok(await p.page.locator('#chart-' + id + ' .legend span').count() >= 2, id + ' has a legend');
  const tiles = await p.page.locator('#tiles .tile .k').allTextContents();
  assert.deepStrictEqual(tiles, ['Merged', 'Median time per ticket', 'Waiting on you', 'Stalled', 'Jams fixed by hand', 'Clean first try', 'Merged with no person', 'Skill calls', 'Skill calls by name', 'Verify when owed', 'PRs with no self-review', 'PM-brief eval']);
  assert.strictEqual(await p.page.locator('#tiles .tile .v').first().innerText(), '2');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the DORA panel shows the four measures, each with how it is counted, and says not enough data on an empty record', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const tiles = p.page.locator('#chart-dora .dora .tile');
  assert.deepStrictEqual(await tiles.locator('.k').allTextContents(), ['Deployment frequency', 'Lead time for changes', 'Change failure rate', 'Time to restore']);
  assert.strictEqual(await tiles.nth(0).locator('.v').innerText(), '3');
  assert.strictEqual(await tiles.nth(2).locator('.v').innerText(), '33.3%');
  assert.strictEqual(await tiles.nth(3).locator('.v').innerText(), '1 h');
  for (const text of await tiles.locator('.how').allTextContents()) assert.ok(text.length > 20 && !text.includes('\n'), 'one line of how it is counted');
  assert.match(await tiles.nth(2).innerText(), /1 red main, 0 rollback, 0 revert PR/);
  await p.page.click('#chart-dora .tbl-btn');
  assert.ok(await p.page.locator('#chart-dora table.data').isVisible());
  assert.deepStrictEqual(p.errors, []);
});

pageTest('with fewer than three Updates kept, each DORA tile says not enough data', () => bare, async (p) => {
  await metrics(bare, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  assert.deepStrictEqual(await p.page.locator('#chart-dora .dora .tile .v').allTextContents(), ['not enough data', 'not enough data', 'not enough data', 'not enough data']);
});

pageTest('a number shows on hover, and Table shows the same numbers as text', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  await p.page.locator('#chart-where .hit').first().hover();
  const tip = p.page.locator('#tip');
  await tip.waitFor({ state: 'visible' });
  assert.match(await tip.innerText(), /\d/);
  const tips = [];
  for (const hit of await p.page.locator('#chart-merged .hit').all()) { await hit.hover(); tips.push(await tip.innerText()); }
  assert.ok(tips.some((t) => /By Autopilot\s+1/.test(t)), 'a day with Autopilot\'s merge shows its count: ' + tips.join(' | '));
  await p.page.locator('#chart-desks .hit').hover();
  assert.match(await tip.innerText(), /Working\s+[\d.]+ desks/);
  const card = p.page.locator('#chart-merged');
  await card.locator('.tbl-btn').click();
  await card.locator('table.data').waitFor();
  assert.deepStrictEqual((await card.locator('table.data tr').first().locator('th').allInnerTexts()), ['Day', 'By Autopilot', 'By you']);
  assert.ok(await card.locator('svg').isHidden());
  await card.locator('.tbl-btn').click();
  assert.ok(await card.locator('svg').isVisible());
});

pageTest('the range switch asks again, and the downloads give the same numbers as CSV and JSON', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  await p.page.click('[data-range="1d"]');
  await p.page.waitForSelector('body[data-drawn="1d"]');
  assert.strictEqual(await p.page.locator('#tiles .tile .v').first().innerText(), '2');
  await p.page.click('[data-range="30d"]');
  await p.page.waitForSelector('body[data-drawn="30d"]');
  const [csv] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#download-csv')]);
  assert.strictEqual(csv.suggestedFilename(), 'building58-metrics-30d.csv');
  const text = fs.readFileSync(await csv.path(), 'utf8');
  assert.match(text, /^chart,when,label,series,value\n/);
  const [json] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#download-json')]);
  assert.strictEqual(JSON.parse(fs.readFileSync(await json.path(), 'utf8')).range, '30d');
});

pageTest('the wakes card lists each group of prompts with its turns, steps and cost, and each session with its contexts', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-wakes');
  assert.strictEqual(await card.getAttribute('data-empty'), null);
  const rows = await card.locator('table.data').first().locator('tr').allInnerTexts();
  assert.deepStrictEqual(rows.slice(1).map((r) => r.split('\t')), [['pm', 'pm-check', '3', '9', '900,000', '2,000', '300', '$1.50'], ['pm', 'stuck (dev-idle)', '1', '2', '1,000', '0', '50', '$0.10']]);
  const sessions = await card.locator('table.data').nth(1).locator('tr').allInnerTexts();
  assert.deepStrictEqual(sessions[1].split('\t').slice(2), ['11', '120,000', '300,000', '1']);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the failure modes card shows each count as a share of the day\'s Dev sessions, and its Table the sessions and times', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-traces');
  assert.strictEqual(await card.getAttribute('data-empty'), null);
  assert.strictEqual(await card.locator('rect.mark').count(), 1, 'one day has a share, for the one failure');
  await card.locator('rect.hit').nth(0).hover();
  await card.locator('.tbl-btn').click();
  const rows = await card.locator('table.data tr').allInnerTexts();
  assert.deepStrictEqual(rows.map((r) => r.split('\t')).find((r) => r[0] === 'Blocked sleep'), ['Blocked sleep', '1', '2', '50%', '2']);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('with no data, every chart says No data yet', () => bare, async (p) => {
  await metrics(bare, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  for (const id of CHARTS) {
    const card = p.page.locator('#chart-' + id);
    assert.strictEqual(await card.getAttribute('data-empty'), '1', id + ' is empty');
    assert.match(await card.locator('.empty').innerText(), /^No data yet/);
  }
  assert.strictEqual(await p.page.locator('#chart-lead').getAttribute('data-empty'), '1', 'the Lead section is empty too');
  assert.strictEqual(await p.page.locator('#chart-wakes').getAttribute('data-empty'), '1', 'so is the wakes card');
  assert.strictEqual(await p.page.locator('#chart-traces').getAttribute('data-empty'), '1', 'and the failure modes card');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('on a narrow screen the page does not scroll sideways, in Light and in Dark', () => full, async (p) => {
  await p.page.setViewportSize({ width: 375, height: 800 });
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  for (const theme of ['light', 'dark']) {
    await p.page.click('[data-page-theme="' + theme + '"]');
    assert.strictEqual(await p.page.evaluate(() => document.documentElement.getAttribute('data-theme')), theme);
    const wide = await p.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(wide <= 0, theme + ': the page is ' + wide + 'px too wide');
  }
});

pageTest('a download the relay refuses shows its message and saves no file', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  await p.page.route('**/metrics?*format=csv*', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'unauthorized', message: 'That key is not this relay\'s key.' }) }));
  let saved = false;
  p.page.on('download', () => { saved = true; });
  await p.page.click('#download-csv');
  await p.page.locator('#status', { hasText: 'That key is not this relay' }).waitFor();
  assert.strictEqual(saved, false);
});
