// The Metrics page in a real browser (office/metrics.html): every chart draws when the room has data and
// says "No data yet" when it has none, a number shows on hover, Table and Download work, the room page
// links to it, and a narrow screen does not scroll sideways. Most tests open the Plain look, the page as it
// was. The Lobby look (the start) has its own tests at the end: the switch and its Settings twin, the dials
// and floors, every card of Plain in the Lobby, and no console error in either look.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { office, pageTest } from './page.ts';
import * as runs from '../../autopilot-runs.ts';

const HOUR = 3600000, NOW = Date.now();
const ago = (h) => NOW - h * HOUR;
const iso = (at) => new Date(at).toISOString();
const MERGED_AGO = [20, 1];
const MERGED_TODAY = MERGED_AGO.slice(1).filter((h) => iso(ago(h)).slice(0, 10) === iso(NOW).slice(0, 10)).length;
const PR = (n) => 'https://github.com/o/r/pull/' + n;
const ZERO = { npmInstalls: 0, packageNotFound: 0, noActionPrompts: 0, joinedPrompts: 0, blockedSleep: 0, monitorNoSchema: 0, wrongToolName: 0, ticketNoPriority: 0, ticketLongTitle: 0, spinning: 0 };
const CHARTS = ['merged', 'per-ticket', 'where', 'outcomes', 'stalls', 'waits', 'rounds', 'desks', 'cpu', 'delay', 'memory', 'pm'];

function seeded() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-metrics-page-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const run = (id, ticket, from, extra) => Object.assign(runs.start({ task: id, ticket, kind: 'bug', at: ago(from) }), extra);
  const made = {
    a1b2c1: run('a1b2c1', 'T-1', 6, { prAt: iso(ago(5)), mergedAt: iso(ago(MERGED_AGO[1])), mergedBy: 'Autopilot', pr: PR(1) }),
    a1b2c2: run('a1b2c2', 'T-2', 30, { prAt: iso(ago(29)), mergedAt: iso(ago(MERGED_AGO[0])), mergedBy: 'person', handed: { reason: 'protected-file', at: iso(ago(28)) }, pr: PR(2) }),
    a1b2c3: run('a1b2c3', 'T-3', 3, { blocked: { reason: 'dev-gone', at: iso(ago(2)) } })
  };
  const task = (id, ticket, from, to) => ({ id, ticket, title: 'A title', brief: 'A brief', state: 'done', repo: '/r', pr: PR(Number(id.slice(-1))), createdAt: iso(ago(from)), history: [{ at: iso(ago(from)), type: 'created' }, { at: iso(ago(from - 1)), type: 'moved', to: 'in_review', by: 'relay' }, { at: iso(ago(to)), type: 'merged', pr: PR(1) }, { at: iso(ago(to)), type: 'moved', to: 'done', by: 'Autopilot' }] });
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ t: [task('a1b2c1', 'T-1', 6, 1), task('a1b2c2', 'T-2', 30, 20)] }));
  fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ t: { on: false, only: null, day: null, merged: 0, prs: {}, notes: [], runs: made } }));
  fs.writeFileSync(path.join(dir, 'coo.json'), JSON.stringify({ t: { hands: [{ who: 'Dev', task: null, at: iso(ago(10)), endedAt: iso(ago(9.5)), how: 'answered' }], events: [{ kind: 'stall', who: 'Dev', at: iso(ago(8)), endedAt: iso(ago(6)), ended: 'went on' }], reports: [] } }));
  const at = Math.floor(NOW / 300000) * 300000, mb = 1048576;
  const desks = [], room = [];
  for (let i = 0; i < 24; i++) { desks.push([at - i * 300000, 3 + (i % 3), 1, i % 2, 0, 4 - (i % 3), 0]); room.push([at - i * 300000, 20 + i, mb * (200 + i), mb * 2000, 5 + i]); }
  const row = (merged) => ({ merged, minutes: Array(merged).fill(60), prs: merged, rounds: merged, firstTry: merged, fixNow: 0, jams: 0, reds: 0, labels: {}, build: Array(merged).fill(30), review: Array(merged).fill(30), selfPrs: 0, selfMissed: 0 });
  fs.writeFileSync(path.join(dir, 'improving.json'), JSON.stringify({ days: { t: { [iso(NOW - 2 * 24 * HOUR).slice(0, 10)]: row(1) } } }));
  fs.writeFileSync(path.join(dir, 'jams.json'), JSON.stringify({ t: [{ at: iso(ago(1)), kind: 'no-first-review', ticket: null, pr: null, since: iso(ago(3)), fix: 'Pressed Get a review.', by: 'you' }, { at: iso(ago(2)), kind: 'merged-not-done', ticket: null, pr: null, since: null, fix: 'The relay did it.', by: 'the relay', worker: 'mechanic' }] }));
  fs.writeFileSync(path.join(dir, 'metrics.json'), JSON.stringify({ desks: { t: desks }, room, reviews: [], proposals: [{ at: ago(2), outcome: 'filed-ready', source: 'dev' }, { at: ago(3), outcome: 'filed-triage', source: 'reviewer' }, { at: ago(4), outcome: 'noted', source: 'dev' }, { at: ago(5), outcome: 'dropped', source: 'lead' }, { at: ago(6), outcome: 'dropped', source: 'dev' }], ready: [{ at: ago(24 * 3), channel: 't', count: 3 }, { at: ago(24 * 2), channel: 't', count: 6 }, { at: ago(24), channel: 't', count: 5 }], filed: [{ at: ago(2), role: 'dev' }, { at: ago(3), role: 'pm' }, { at: ago(5), role: 'dev' }], traces: [{ id: 'd1', at: ago(5), ticket: 'T-1', task: 'a1b2c1', counts: { ...ZERO, blockedSleep: 2 } }, { id: 'd2', at: ago(4), ticket: 'T-2', task: 'a1b2c2', counts: ZERO }], spend: [
    { id: 's1', at: ago(5), role: 'dev', ticket: 'T-1', tokens: { input: 1000, cacheWrite: 4000, cacheRead: 95000, output: 500 }, turns: 10, models: { 'claude-sonnet-5-5': { std: { input: 1000000, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }, long: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 } } } },
    { id: 's2', at: ago(30), role: 'reviewer', ticket: 'T-1', tokens: { input: 2000, cacheWrite: 8000, cacheRead: 40000, output: 300 }, turns: 5 },
    { id: 's3', at: ago(4), role: 'pm', ticket: null, tokens: { input: 10, cacheWrite: 0, cacheRead: 0, output: 5 }, turns: 0 }
  ], wakes: [{ id: 'w1', at: ago(5), role: 'pm', groups: [{ group: 'pm-check', kind: null, turns: 3, steps: 9, input: 90, cacheRead: 900000, cacheWrite: 2000, output: 300 }, { group: 'stuck', kind: 'dev-idle', turns: 1, steps: 2, input: 20, cacheRead: 1000, cacheWrite: 0, output: 50 }], steps: 11, context: { median: 120000, max: 300000 }, compactions: 1 }], pm: [{ at: ago(2), checked: 4, held: 1, closed: 1, merged: 1, moved: 1 }], at: 0 }));
  const merge = (n, mergedAt, firstCommitAt) => ({ pr: n, sha: String(n).repeat(40).slice(0, 40), mergedAt: iso(mergedAt), firstCommitAt: iso(firstCommitAt), revert: null });
  const update = (endedAt, prs) => ({ startedAt: iso(endedAt - 60000), endedAt: iso(endedAt), from: 'a'.repeat(40), to: 'b'.repeat(40), waitedMs: 0, result: 'done', commits: prs.map((x) => x.sha), prs });
  const prs = [merge(1, ago(30), ago(34)), merge(2, ago(20), ago(21)), merge(3, ago(10), ago(12))];
  fs.writeFileSync(path.join(dir, 'updates.json'), JSON.stringify({ updates: [update(ago(29), [prs[0]]), update(ago(19), [prs[1]]), update(ago(9), [prs[2]])], reds: [{ repo: '/r', branch: 'main', sha: prs[1].sha, since: iso(ago(20)), restoredAt: iso(ago(19)) }] }));
  return home;
}

let full, bare, home;
test.before(async () => { home = seeded(); full = await office({ home }); bare = await office({ scene: false }); });
test.after(async () => { if (full) await full.stop(); if (bare) await bare.stop(); if (home) fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const address = (o, query?) => 'http://127.0.0.1:' + o.R.port + '/office/metrics.html?channel=t&key=test-key-for-the-relay-tests' + (query || '');
const metrics = async (o, p, query?) => {
  await p.page.addInitScript(() => { if (!window.localStorage.getItem('office.metricsLook')) window.localStorage.setItem('office.metricsLook', 'plain'); });
  return p.page.goto(address(o, query));
};

pageTest('the room page links to Metrics with its channel, and the page reads the room with the key the room page kept', () => bare, async (p) => {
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
  assert.deepStrictEqual(tiles, ['Merged', 'Median time per ticket', 'Waiting on you', 'Stalled', 'Quiet minutes', 'Jams fixed by hand', 'Clean first try', 'Merged with no person', 'Skills used', 'Skills typed in', 'Skills a session ran itself', 'Skills by step', 'Skills used by name', 'Verify when owed', 'PRs with no self-review', 'Dev brief size']);
  assert.strictEqual(await p.page.locator('#tiles .tile .v').first().innerText(), '2');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('New tickets per merged PR shows the tickets sessions filed against the PRs merged, and says so when none were filed (ticket 1646)', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-new-tickets');
  assert.strictEqual(await card.getAttribute('data-empty'), null);
  assert.strictEqual(await card.locator('h2').innerText(), 'New tickets per merged PR');
  assert.match(await card.locator('.q').innerText(), /3 new tickets from sessions for 2 merged PRs, 1\.5 for each PR/);
  assert.ok(await card.locator('svg .mark').count() > 0);
  await card.locator('.tbl-btn').click();
  const roles = card.locator('table.data').first().locator('tr:has(td)');
  assert.deepStrictEqual(await roles.locator('td:first-child').allInnerTexts(), ['dev', 'reviewer', 'pm', 'manager'], 'a row for each role');
  const rows = card.locator('table.data').nth(1).locator('tr:has(td)');
  const total = async (col) => { let sum = 0; for (let i = 0; i < await rows.count(); i++) sum += Number(await rows.nth(i).locator('td').nth(col).innerText()); return sum; };
  assert.strictEqual(await total(1), 3, 'new tickets in the table');
  assert.strictEqual(await total(2), 2, 'merged PRs in the table');
  assert.deepStrictEqual(p.errors, []);
  await metrics(bare, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  assert.strictEqual(await p.page.locator('#chart-new-tickets').getAttribute('data-empty'), '1');
});

pageTest('Proposals by outcome and source shows the four outcomes and the three sources, and says so when none were decided (ticket 1651)', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-proposals');
  assert.strictEqual(await card.getAttribute('data-empty'), null);
  assert.match(await card.locator('.q').innerText(), /5 proposals decided/);
  assert.deepStrictEqual(await card.locator('.legend span').allInnerTexts(), ['dev', 'reviewer', 'lead']);
  assert.ok(await card.locator('svg .mark').count() > 0);
  await card.locator('.tbl-btn').click();
  const rows = card.locator('table.data tr:has(td)');
  assert.deepStrictEqual(await rows.locator('td:first-child').allInnerTexts(), ['Filed to Ready', 'Filed to Triage', 'Noted', 'Dropped']);
  assert.deepStrictEqual(await rows.last().locator('td').allInnerTexts(), ['Dropped', '1', '0', '1', '2'], 'dev, reviewer, lead, all');
  assert.deepStrictEqual(p.errors, []);
  await metrics(bare, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  assert.strictEqual(await p.page.locator('#chart-proposals').getAttribute('data-empty'), '1');
});

pageTest('Merged per day draws the Ready line next to the merges, with a Ready column in its table (ticket 1550)', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-merged');
  assert.strictEqual(await card.getAttribute('data-empty'), null);
  assert.strictEqual(await card.locator('svg').count(), 2, 'the bars and the line');
  assert.strictEqual(await card.locator('svg polyline.mark[data-series="Ready"]').count(), 1);
  assert.ok((await card.locator('.legend').allInnerTexts()).some((t) => t.includes('Ready')));
  await card.locator('.tbl-btn').click();
  const rows = card.locator('table.data tr:has(td)');
  const ready = [];
  for (let i = 0; i < await rows.count(); i++) { const t = await rows.nth(i).locator('td').nth(3).innerText(); if (t !== '') ready.push(Number(t)); }
  assert.deepStrictEqual(ready, [3, 6, 5], 'the samples, in day order');
  assert.deepStrictEqual(p.errors, []);
  await metrics(bare, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  assert.strictEqual(await p.page.locator('#chart-merged').getAttribute('data-empty'), '1');
  assert.strictEqual(await p.page.locator('#chart-merged svg').count(), 0, 'no sample, no line');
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
  assert.deepStrictEqual((await card.locator('table.data tr').first().locator('th').allInnerTexts()), ['Day', 'By Autopilot', 'By you', 'Ready']);
  assert.ok(await card.locator('svg').first().isHidden());
  await card.locator('.tbl-btn').click();
  assert.ok(await card.locator('svg').first().isVisible());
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

pageTest('the wakes card lists each group of prompts with its turns and steps, and each session with its contexts', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-wakes');
  assert.strictEqual(await card.getAttribute('data-empty'), null);
  const rows = await card.locator('table.data').first().locator('tr').allInnerTexts();
  assert.deepStrictEqual(rows.slice(1).map((r) => r.split('\t')), [['pm', 'pm-check', '3', '9', '900,000', '2,000', '300'], ['pm', 'stuck (dev-idle)', '1', '2', '1,000', '0', '50']]);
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

const withMoves = async (p, moves) => {
  await p.page.route(/\/metrics\?(?!.*format=)/, async (route) => {
    const got = await route.fetch();
    const body = await got.json();
    body.moves = moves;
    await route.fulfill({ response: got, json: body });
  });
};

pageTest('the Improving card says only 3 days kept in the first week recorded, and prints no undefined or stray space', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const how = await p.page.locator('#chart-improving .improve .how').allTextContents();
  assert.ok(how.length > 0, 'the card has tiles');
  assert.ok(how.every((t) => !t.includes('undefined')), 'no tile prints undefined');
  const merged = how[0];
  assert.match(merged, /^First week recorded: .*\. The first week recorded has only 3 days kept\./);
  await p.page.route(/\/metrics\?(?!.*format=)/, async (route) => {
    const got = await route.fetch();
    const body = await got.json();
    for (const m of body.improving.measures) m.note = '';
    await route.fulfill({ response: got, json: body });
  });
  await p.page.reload();
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const bare = await p.page.locator('#chart-improving .improve .how').allTextContents();
  assert.ok(bare.length > 0 && bare.every((t) => /^First week recorded: .*\.$/.test(t)), 'with no note the line ends at the full stop: ' + bare[0]);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the Improvements card says the tickets could not be read when moves is null, and that none has a Moves line when it is empty', () => full, async (p) => {
  await withMoves(p, null);
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  assert.strictEqual(await p.page.locator('#chart-moves').getAttribute('data-empty'), '1');
  assert.match(await p.page.locator('#chart-moves .empty').innerText(), /could not read the tickets/);
  await p.page.unroute(/\/metrics\?(?!.*format=)/);
  await withMoves(p, []);
  await p.page.reload();
  await p.page.waitForSelector('body[data-drawn="7d"]');
  assert.strictEqual(await p.page.locator('#chart-moves').getAttribute('data-empty'), '1');
  assert.match(await p.page.locator('#chart-moves .empty').innerText(), /No ticket has a Moves line yet/);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the Improvements card draws a tile and a Table row for each ticket, with the numbers only for kept and no change, and a hint for not yet', () => full, async (p) => {
  const row = (ticket, outcome, was, now) => ({ ticket, title: 'Title ' + ticket, status: 'done', measure: 'Review rounds per PR', outcome, was, now, unit: '%', at: null });
  await withMoves(p, [row('9', 'not yet', null, null), row('7', 'kept', 3, 1), row('5', 'no change', 1, 4), row('3', 'no number', null, 2)]);
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-moves');
  assert.strictEqual(await card.getAttribute('data-empty'), null);
  assert.deepStrictEqual(await card.locator('.tile .v').allTextContents(), ['not yet', 'kept', 'no change', 'no number']);
  assert.deepStrictEqual(await card.locator('.tile .d').allTextContents(), ['Moves: Review rounds per PR. ', 'Moves: Review rounds per PR. 3% before, 1% after.', 'Moves: Review rounds per PR. 1% before, 4% after.', 'Moves: Review rounds per PR. ']);
  assert.deepStrictEqual(await card.locator('.tile.better').count(), 1);
  assert.match(await card.locator('.q').innerText(), /or more than 28 days ago, which the room does not post for/);
  await card.locator('.tbl-btn').click();
  const rows = (await card.locator('table.data tr').allInnerTexts()).map((r) => r.split('\t'));
  assert.deepStrictEqual(rows.slice(1), [['9', 'Title 9', 'Review rounds per PR', 'not yet', '', ''], ['7', 'Title 7', 'Review rounds per PR', 'kept', '3', '1'], ['5', 'Title 5', 'Review rounds per PR', 'no change', '1', '4'], ['3', 'Title 3', 'Review rounds per PR', 'no number', '', '2']]);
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
  for (const id of ['tokens-cache', 'tokens-writes', 'tokens-role-day', 'tokens-biggest', 'tokens-none']) {
    assert.strictEqual(await p.page.locator('#chart-' + id).getAttribute('data-empty'), '1', id + ' is empty with no spend');
    assert.match(await p.page.locator('#chart-' + id + ' .empty').innerText(), /^No data yet/);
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

const PLAIN_CARDS = ['zero', 'improving', 'moves', 'wakes', 'traces', 'dora', 'red-weeks', 'merged', 'new-tickets', 'proposals', 'per-ticket', 'where', 'outcomes', 'stalls', 'relay-fixed', 'came-back', 'waits', 'rounds', 'findings', 'refused', 'leftovers', 'github', 'head-to-head', 'shadow', 'desks', 'cpu', 'delay', 'memory', 'lead', 'undone', 'pm', 'health-memory', 'health-events', 'health-processes', 'health-uptime', 'health-restarts', 'health-pauses', 'health-mutation', 'usd-day', 'usd-roles', 'tokens-day', 'tokens-roles', 'tokens-cache', 'tokens-writes', 'tokens-role-day', 'tokens-biggest', 'tokens-none'];
const lobby = (o, p) => p.page.goto(address(o));
const ids = (p) => p.page.evaluate(() => [...document.querySelectorAll('section.card[data-chart]')].map((c) => c.dataset.chart));

pageTest('Jams the relay fixed shows each worker and kind with a count for each of the last 7 days', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  await p.page.click('#chart-relay-fixed .tbl-btn');
  const rows = await p.page.evaluate(() => [...document.querySelectorAll('#chart-relay-fixed table.data tr')].map((r) => [...r.children].map((c) => c.textContent)));
  assert.strictEqual(rows[0].length, 10);
  assert.deepStrictEqual([rows[1][0], rows[1][1], rows[1][9]], ['Relay mechanic', 'Merged, not done', '1']);
});

pageTest('the Lobby is the start, and Plain shows the cards as they were, with no dials and no floors', () => full, async (p) => {
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  assert.strictEqual(await p.page.getAttribute('[data-metrics-look="lobby"]', 'aria-pressed'), 'true');
  assert.strictEqual(await p.page.locator('#floor-lobby .dial').count(), 8);
  assert.ok(await p.page.locator('#tiles').isHidden() || (await p.page.locator('#tiles .tile').count()) === 0);
  await p.page.click('[data-metrics-look="plain"]');
  await p.page.waitForSelector('body[data-look="plain"][data-drawn="7d"]');
  assert.strictEqual(await p.page.locator('.dial').count(), 0);
  assert.strictEqual(await p.page.locator('.plate').count(), 0);
  assert.strictEqual(await p.page.locator('#tiles .tile').count(), 16);
  assert.strictEqual(await p.page.getAttribute('[data-metrics-look="plain"]', 'aria-pressed'), 'true');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the choice of look survives a reload, as Light and Dark do', () => full, async (p) => {
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  await p.page.click('[data-metrics-look="plain"]');
  await p.page.waitForSelector('body[data-look="plain"][data-drawn="7d"]');
  await p.page.reload();
  await p.page.waitForSelector('body[data-look="plain"][data-drawn="7d"]');
  assert.strictEqual(await p.page.evaluate(() => document.documentElement.getAttribute('data-look')), 'plain');
  await p.page.click('[data-metrics-look="lobby"]');
  await p.page.reload();
  await p.page.waitForSelector('body[data-look="lobby"][data-drawn="7d"]');
  assert.strictEqual(await p.page.locator('#floor-lobby .dial').count(), 8);
});

pageTest('Settings has the same choice, and the Metrics page follows it', () => full, async (p) => {
  await p.page.goto('http://127.0.0.1:' + full.R.port + '/office/?channel=t&key=test-key-for-the-relay-tests');
  await p.page.waitForSelector('#cc-settings');
  await p.page.click('#cc-settings');
  await p.page.click('#set-tab-room');
  assert.strictEqual(await p.page.inputValue('#set-metrics-look'), 'lobby');
  await p.page.selectOption('#set-metrics-look', 'plain');
  await p.page.goto(address(full));
  await p.page.waitForSelector('body[data-look="plain"][data-drawn="7d"]');
  assert.strictEqual(await p.page.getAttribute('[data-metrics-look="plain"]', 'aria-pressed'), 'true');
});

pageTest('the Lobby shows the station board, eight dials each with a number, a zone word and flip letters, and the Go to bar', () => full, async (p) => {
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  assert.deepStrictEqual(await p.page.locator('.board-tile .k').allTextContents(), ['Merged', 'Median time to merge', 'Quiet minutes', 'Jams fixed by hand', 'Tokens per merged ticket']);
  assert.strictEqual(await p.page.locator('.board-tile .fl-row').first().getAttribute('data-text'), '2');
  const dials = p.page.locator('#floor-lobby .dial');
  assert.deepStrictEqual(await dials.locator('h3').allTextContents(), ['Merges today', 'Deploys a day', 'Review pressure', 'Change failure', 'Desks working', 'Lead time', 'Restore', 'No help']);
  for (const d of await dials.all()) {
    assert.ok(['green', 'amber', 'red', 'none'].includes(await d.getAttribute('data-zone')));
    assert.ok((await d.locator('text.dial-num').innerHTML()).length > 0, 'a number on the face');
    assert.strictEqual(await d.locator('.fl-row').getAttribute('data-text'), await d.locator('text.dial-num').innerHTML(), 'the reading again in flip letters');
    assert.match(await d.locator('.zone').textContent(), /^(Good|Watch|Act|No data)$/);
    assert.ok(await d.locator('path.z').count() >= 2, 'the zones are drawn');
  }
  const styles = await dials.evaluateAll((list) => list.map((d) => d.dataset.style));
  assert.deepStrictEqual(styles, ['speedometer', 'speedometer', 'gauge', 'gauge', 'speedometer', 'speedometer', 'gauge', 'gauge']);
  assert.strictEqual(await p.page.locator('#dial-failure').getAttribute('data-zone'), 'red', 'one red main in three Updates is a 33.3% failure rate');
  assert.strictEqual(await p.page.locator('#dial-failure text.dial-num').innerHTML(), '33.3%');
  await p.page.locator('#dial-failure').hover();
  const tip = p.page.locator('#tip');
  await tip.waitFor({ state: 'visible' });
  assert.match(await tip.innerText(), /Reading\s+33\.3%[\s\S]*Good\s+under 15%[\s\S]*Act\s+over 22%/);
  assert.deepStrictEqual(await p.page.locator('.gobar a').allTextContents(), ['Lobby', '1 Flow', '2 Trouble', '3 People', '4 Tokens', 'H Health', 'B Plant room']);
  assert.strictEqual(await p.page.locator('#chart-rounds .lamp.lit').count(), 1, 'the elevator lights one floor');
  assert.ok(await p.page.locator('#chart-outcomes .directory li').count() >= 3);
  assert.match(await p.page.locator('#notice-stall').innerText(), /top stall[\s\S]*Dev stopped with no PR[\s\S]*2 h lost, 1 time/i);
  assert.match(await p.page.locator('#dial-guide').innerText(), /Review pressure[\s\S]*under 40%[\s\S]*over 60%/);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the Go to bar jumps to a floor, and its downloads work', () => full, async (p) => {
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  await p.page.click('.gobar a[href="#floor-b"]');
  assert.match(p.page.url(), /#floor-b$/);
  const [csv] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#bar-csv')]);
  assert.strictEqual(csv.suggestedFilename(), 'building58-metrics-7d.csv');
  const [json] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#bar-json')]);
  assert.strictEqual(json.suggestedFilename(), 'building58-metrics-7d.json');
});

pageTest('every card of the Plain page is in the Lobby, on its floor, with its question, its Table button and its hover', () => full, async (p) => {
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="plain"]');
  const plain = await ids(p);
  assert.deepStrictEqual([...plain].sort(), [...PLAIN_CARDS].sort());
  await p.page.click('[data-metrics-look="lobby"]');
  await p.page.waitForSelector('body[data-look="lobby"][data-drawn="7d"]');
  const inLobby = await ids(p);
  for (const id of PLAIN_CARDS) assert.ok(inLobby.includes(id), id + ' is in the Lobby');
  assert.deepStrictEqual(inLobby.filter((i) => !PLAIN_CARDS.includes(i)), []);
  const floors = await p.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('section.floor, #floor-lobby')].map((f) => [f.id, [...f.querySelectorAll('section.card[data-chart]')].map((c) => c.dataset.chart)])));
  assert.deepStrictEqual(floors['floor-1'], ['zero', 'improving', 'moves', 'merged', 'new-tickets', 'proposals', 'per-ticket', 'where']);
  assert.deepStrictEqual(floors['floor-2'], ['stalls', 'relay-fixed', 'came-back', 'waits', 'findings', 'traces', 'refused', 'leftovers', 'github', 'head-to-head', 'shadow']);
  assert.deepStrictEqual(floors['floor-3'], ['desks', 'lead', 'undone', 'pm']);
  assert.deepStrictEqual(floors['floor-h'], ['health-memory', 'health-events', 'health-processes', 'health-uptime', 'health-restarts', 'health-pauses', 'health-mutation']);
  assert.deepStrictEqual(floors['floor-4'], ['wakes', 'usd-day', 'usd-roles', 'tokens-day', 'tokens-roles', 'tokens-cache', 'tokens-writes', 'tokens-role-day', 'tokens-biggest', 'tokens-none']);
  assert.deepStrictEqual(floors['floor-b'], ['cpu', 'delay', 'memory', 'dora', 'red-weeks']);
  assert.deepStrictEqual(floors['floor-lobby'], ['rounds', 'outcomes']);
  for (const id of PLAIN_CARDS) {
    const card = p.page.locator('#chart-' + id);
    assert.ok((await card.locator('.q').first().innerText()).length > 0, id + ' keeps its question line');
    if (await card.getAttribute('data-empty') === null && !['improving', 'moves', 'dora', 'lead', 'wakes', 'shadow'].includes(id)) assert.ok(await card.locator('.tbl-btn').isVisible(), id + ' keeps its Table button');
  }
  await p.page.locator('#chart-rounds .lamp').first().hover();
  assert.match(await p.page.locator('#tip').innerText(), /PRs/);
  await p.page.locator('#chart-where .hit').first().hover();
  assert.match(await p.page.locator('#tip').innerText(), /\d/);
  await p.page.click('#chart-outcomes .tbl-btn');
  assert.ok(await p.page.locator('#chart-outcomes table.data').isVisible());
  assert.ok(await p.page.locator('#chart-outcomes .directory').isHidden());
});

const outsideUsd = (p: any) => p.page.evaluate(() => { const b = document.body.cloneNode(true) as HTMLElement; b.querySelectorAll('#chart-usd-day, #chart-usd-roles').forEach((e) => e.remove()); return b.textContent; });

pageTest('the Tokens floor draws the cache and session cards in both looks from made-up spend, with no dollar amount outside the dollar cards', () => full, async (p) => {
  const NEW = ['tokens-cache', 'tokens-writes', 'tokens-role-day', 'tokens-biggest', 'tokens-none'];
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  assert.strictEqual(await p.page.locator('#dial-cache-dev text.dial-num').innerHTML(), '95%', 'cache reads over input, writes and reads: 95000 of 100000');
  assert.strictEqual(await p.page.getAttribute('#dial-cache-dev', 'data-zone'), 'green');
  assert.strictEqual(await p.page.locator('#dial-cache-reviewer text.dial-num').innerHTML(), '80%');
  assert.strictEqual(await p.page.getAttribute('#dial-cache-reviewer', 'data-zone'), 'amber');
  assert.strictEqual(await p.page.locator('#dial-cache-manager text.dial-num').innerHTML(), 'no turns', 'a role with no turns has an empty dial');
  assert.strictEqual(await p.page.getAttribute('#dial-cache-manager', 'data-zone'), 'none');
  assert.strictEqual(await p.page.getAttribute('#dial-cache-manager .needle', 'data-angle'), '-135');
  assert.strictEqual(await p.page.getAttribute('#dial-cache-pm', 'data-zone'), 'none', 'a PM session with no turns is no data, not a zero');
  assert.match(await p.page.locator('#dial-guide').innerText(), /Cache hit, for each role[\s\S]*Good looks like: most of what a turn reads comes from the cache/);
  for (const look of ['lobby', 'plain']) {
    if (look === 'plain') {
      await p.page.click('[data-metrics-look="plain"]');
      await p.page.waitForSelector('body[data-look="plain"][data-drawn="7d"]');
    }
    for (const id of NEW) {
      const card = p.page.locator('#chart-' + id);
      assert.strictEqual(await card.count(), 1, id + ' in ' + look);
      assert.strictEqual(await card.getAttribute('data-empty'), null, id + ' has data in ' + look);
      assert.match(await card.locator('.good').innerText(), /^Good looks like: \S/, id + ' says what good looks like');
      assert.ok(await card.locator('.tbl-btn').isVisible(), id + ' has a Table button');
    }
    assert.match(await p.page.locator('#chart-tokens-biggest .facts').innerText(), /Dev, ticket T-1[\s\S]*10 turns/);
    await p.page.click('#chart-tokens-biggest .tbl-btn');
    assert.match(await p.page.locator('#chart-tokens-biggest table.data').innerText(), /Cache reads/);
    assert.match(await p.page.locator('#chart-tokens-none').innerText(), /Input/);
    for (const b of await p.page.locator('.tbl-btn:visible').all()) await b.click();
    assert.ok(!/\$\d/.test(await outsideUsd(p)), 'no dollar amount outside the dollar cards in ' + look);
  }
  assert.strictEqual(await p.page.locator('.dial').count(), 0, 'Plain draws the cache hit as bars');
  const bars = await p.page.locator('#chart-tokens-cache svg .lbl').allTextContents();
  assert.deepStrictEqual(bars, ['Dev', 'Reviewer'], 'a role with no turns has no bar, so no false 0%');
  assert.match(await p.page.locator('#chart-tokens-cache .tokens-note').innerText(), /^No turns, so no rate: .*PM.*Manager/);
});

pageTest('the Lobby shows a dollar amount only in the two dollar cards, in a card or a Table', () => full, async (p) => {
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  for (const b of await p.page.locator('.tbl-btn:visible').all()) await b.click();
  assert.ok(!/\$\d/.test(await outsideUsd(p)));
  await p.page.click('[data-metrics-look="plain"]');
  await p.page.waitForSelector('body[data-look="plain"][data-drawn="7d"]');
  for (const b of await p.page.locator('.tbl-btn:visible').all()) await b.click();
  assert.ok(!/\$\d/.test(await outsideUsd(p)));
  assert.match(await p.page.locator('#chart-usd-roles').innerText(), /Estimated at API prices\. A plan with a flat fee is not a bill\.[\s\S]*Dev[\s\S]*\$2\.00/);
  assert.match(await p.page.locator('#chart-usd-roles table.data').innerText(), /Reviewer[\s\S]*unpriced/);
});

pageTest('the page loads in both looks with data and with none, and prints no console error', () => bare, async (p) => {
  for (const look of ['lobby', 'plain']) {
    await p.page.addInitScript((l) => window.localStorage.setItem('office.metricsLook', l), look);
    await p.page.goto(address(bare));
    await p.page.waitForSelector('body[data-drawn="7d"][data-look="' + look + '"]');
    for (const x of PLAIN_CARDS) assert.strictEqual(await p.page.locator('#chart-' + x).count(), 1, x + ' in ' + look);
    assert.deepStrictEqual(p.errors, [], look);
  }
});

pageTest('on a narrow screen the Lobby does not scroll sideways', () => full, async (p) => {
  await p.page.setViewportSize({ width: 375, height: 800 });
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  const wide = await p.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(wide <= 0, 'the page is ' + wide + 'px too wide');
});

pageTest('the Merges today dial takes its cap from the Merges a day setting, and uses 10 when the setting cannot be read', () => full, async (p) => {
  await p.page.route('**/settings', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, settings: [{ name: 'autopilotMerges', value: 25 }] }) }));
  await lobby(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  assert.strictEqual(await p.page.locator('#dial-merges .sub').innerText(), 'of 25 a day');
  assert.match(await p.page.locator('#dial-merges svg').getAttribute('aria-label'), new RegExp('^Merges today: ' + MERGED_TODAY + ', '));
  assert.strictEqual(await p.page.locator('#dial-merges text.dial-end').last().innerHTML(), '25', 'the scale ends at the cap');
  await p.page.unroute('**/settings');
  await p.page.route('**/settings', (route) => route.abort());
  await p.page.reload();
  await p.page.waitForSelector('body[data-drawn="7d"][data-look="lobby"]');
  assert.strictEqual(await p.page.locator('#dial-merges .sub').innerText(), 'of 10 a day');
  assert.strictEqual(await p.page.locator('#dial-merges text.dial-end').last().innerHTML(), '10');
});

const withLoad = async (p, change, low?) => {
  await p.page.route(/\/metrics\?(?!.*format=)/, async (route) => {
    const got = await route.fetch();
    const body = await got.json();
    const last = body.load.points[body.load.points.length - 1];
    Object.assign(last, { programMb: 512, limitMb: 2048, memoryShare: 0.25, cpuShare: 0.5, memoryPressure: 0.012, cpuPressure: 0.034 });
    body.load.baseline = change;
    if (low) body.load.lowLoad = low(last);
    await route.fulfill({ response: got, json: body });
  });
};
const keyOf = { id: 'h|4|2048|host', host: 'h', cpus: 4, memoryMb: 2048, container: false };

pageTest('the Room memory card shows real use against the limit, the pressures and each normal range once learned', () => full, async (p) => {
  const median = { memory: 0.2, cpu: 0.4, memoryPressure: 0.005, cpuPressure: 0.02 }, top = { memory: 0.3, cpu: 0.9, memoryPressure: 0.05, cpuPressure: 0.1 };
  await withLoad(p, { current: { key: keyOf, baseline: { id: keyOf.id, state: 'ready', days: 4.2, needsDays: 3, samples: 900, median, top } }, others: [] });
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-memory .normal-range');
  assert.strictEqual(await card.getAttribute('data-state'), 'ready');
  assert.match(await card.locator('p').first().innerText(), /Real memory use: 512 MB of 2 GB \(25%\), without the file cache\./);
  const rows = (await card.locator('tr').allInnerTexts()).map((r) => r.split('\t'));
  assert.deepStrictEqual(rows.slice(1), [['Memory use', '25%', '20%', '30%'], ['CPU use', '50%', '40%', '90%'], ['Memory pressure', '1.2%', '0.5%', '5%'], ['CPU pressure', '3.4%', '2%', '10%']]);
  assert.match(await card.locator('p').last().innerText(), /900 samples over 4.2 days/);
  assert.ok(!(await card.innerText()).includes('still learning'));
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the Room memory card says still learning with the days so far under 3 days, and gives no range', () => full, async (p) => {
  await withLoad(p, { current: { key: keyOf, baseline: { id: keyOf.id, state: 'learning', days: 1.5, needsDays: 3, samples: 40, median: null, top: null } }, others: [] });
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const card = p.page.locator('#chart-memory .normal-range');
  assert.strictEqual(await card.getAttribute('data-state'), 'learning');
  const rows = (await card.locator('tr').allInnerTexts()).map((r) => r.split('\t'));
  assert.deepStrictEqual(rows.slice(1).map((r) => r.slice(1)), [['25%', 'still learning', 'still learning'], ['50%', 'still learning', 'still learning'], ['1.2%', 'still learning', 'still learning'], ['3.4%', 'still learning', 'still learning']]);
  assert.match(await card.locator('p').last().innerText(), /Still learning what is normal: 1.5 of 3 days so far/);
  await p.page.unroute(/\/metrics\?(?!.*format=)/);
  await withLoad(p, { current: null, others: [] });
  await p.page.reload();
  await p.page.waitForSelector('body[data-drawn="7d"]');
  assert.match(await p.page.locator('#chart-memory .normal-range p').last().innerText(), /0 of 3 days so far/);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the Room memory card marks when low-load mode turned on and off, and says why it is off', () => full, async (p) => {
  const learning = { current: { key: keyOf, baseline: { id: keyOf.id, state: 'learning', days: 1.5, needsDays: 3, samples: 40, median: null, top: null } }, others: [] };
  await withLoad(p, learning, (last) => ({ on: false, why: 'The baseline of this machine is still learning (1.5 of 3 days). The mode never acts on a guess.', marks: [{ at: Date.parse(last.at), on: true, why: 'x' }, { at: Date.parse(last.at) + 1000, on: false, why: 'y' }] }));
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const lines = p.page.locator('#chart-memory line.low-load-mark');
  assert.deepStrictEqual(await lines.evaluateAll((l) => l.map((x) => x.getAttribute('data-on'))), ['true', 'false']);
  const note = p.page.locator('#chart-memory .low-load-note');
  assert.strictEqual(await note.getAttribute('data-on'), 'false');
  assert.match(await note.innerText(), /Low-load mode is off\. The baseline of this machine is still learning \(1\.5 of 3 days\)/);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('an Improving tile reads its target as met, not met or no number yet, and the label table has the Missed by self-review columns', () => full, async (p) => {
  await p.page.route(/\/metrics\?(?!.*format=)/, async (route) => {
    const got = await route.fetch();
    const body = await got.json();
    const states = [true, false, null];
    body.improving.measures.forEach((m, i) => { m.target = i < 3 ? { text: 'Goal ' + i, met: states[i], moves: 'Moves: ' + m.name } : null; });
    body.improving.labels = [{ label: 'test-weak', fixNowPerPr: 0.5, lastFixNowPerPr: null, falseAlarms: 1, lastFalseAlarms: 2, unmeasured: 0, lastUnmeasured: 0, missedBySelfReview: 3, lastMissedBySelfReview: 4 }];
    await route.fulfill({ response: got, json: body });
  });
  await metrics(full, p);
  await p.page.waitForSelector('body[data-drawn="7d"]');
  const tiles = p.page.locator('#chart-improving .improve');
  const [a, b, c] = await Promise.all([0, 1, 2].map((i) => tiles.nth(i).locator('.d').last().textContent()));
  assert.deepStrictEqual([a, b, c], ['Goal 0 met. Moves: ' + (await tiles.nth(0).locator('.k').textContent()), 'Goal 1 not met. Moves: ' + (await tiles.nth(1).locator('.k').textContent()), 'Goal 2 no number yet. Moves: ' + (await tiles.nth(2).locator('.k').textContent())]);
  assert.strictEqual(await tiles.nth(3).locator('.d', { hasText: /^Goal / }).count(), 0, 'a measure with no target has no target line');
  const head = await p.page.locator('#chart-improving table.data th').allTextContents();
  assert.deepStrictEqual(head.slice(-2), ['Missed by self-review', 'Last week']);
  assert.deepStrictEqual(await p.page.locator('#chart-improving table.data tr').nth(1).locator('td').allTextContents(), ['test-weak', '0.5', '', '1', '2', '3', '4']);
  assert.deepStrictEqual(p.errors, []);
});
