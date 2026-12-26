// The Metrics page's token numbers (relay/metrics-plan.ts noteSpend and spendOf): the kinds of token per role, per day and per
// session, turns per session, and no dollar amount in the answer or the CSV.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as plan from '../metrics-plan.ts';
import * as prices from '../prices.ts';
import * as seatSteps from '../seat-steps.ts';
import * as runs from '../autopilot-runs.ts';

const NOW = Date.parse('2026-11-24T12:00:00.000Z');
const HOUR = 3600000, DAY = 24 * HOUR;
const ago = (hours) => NOW - hours * HOUR;
const iso = (at) => new Date(at).toISOString();
const kinds = (input, cacheWrite, cacheRead, output) => ({ input, cacheWrite, cacheRead, output });
const tok = (input, output) => kinds(input, 0, 0, output);
const merged = (task, ticket, hours) => runs.start({ task, ticket, kind: 'bug', at: ago(hours + 5) });
const shippedRun = (task, ticket, hoursAgo) => Object.assign(merged(task, ticket, hoursAgo), { mergedAt: iso(ago(hoursAgo)), mergedBy: 'Autopilot' });
const note = (store, id, role, ticket, hoursAgo, tokens, turns) => plan.noteSpend(store, id, role, ticket, ago(hoursAgo), tokens, turns);
const spendOf = (store, extra?) => plan.build({ now: NOW, range: '7d', ...(extra || {}), spend: store.spend }).spend;
const pick = (o, list) => Object.fromEntries(list.map((k) => [k, o[k]]));
const ALL = ['tokens', 'input', 'cacheWrite', 'cacheRead', 'output'];

test('a role adds the kinds of token of its sessions, and the sessions and turns', () => {
  const store = plan.blank();
  assert.strictEqual(note(store, 'dev-1', 'dev', 'T-1', 3, kinds(1000, 200, 5000, 300), 4), true);
  assert.strictEqual(note(store, 'dev-2', 'dev', 'T-2', 2, kinds(10, 20, 30, 40), 2), true);
  assert.strictEqual(note(store, 'rev-1', 'reviewer', 'T-1', 2, kinds(500, 0, 100, 100), 1), true);
  const s = spendOf(store);
  assert.deepStrictEqual(pick(s.roles.dev, [...ALL, 'sessions', 'turns']), { tokens: 6600, input: 1010, cacheWrite: 220, cacheRead: 5030, output: 340, sessions: 2, turns: 6 });
  assert.deepStrictEqual(pick(s.roles.reviewer, [...ALL, 'sessions', 'turns']), { tokens: 700, input: 500, cacheWrite: 0, cacheRead: 100, output: 100, sessions: 1, turns: 1 });
  assert.deepStrictEqual(pick(s.roles.lead, [...ALL, 'sessions', 'turns']), { tokens: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, sessions: 0, turns: 0 });
  assert.strictEqual(s.tokens, 7300);
  assert.strictEqual(s.estimate, true);
});

test('a day holds the kinds of its sessions, in all and for each role', () => {
  const store = plan.blank();
  note(store, 'a', 'dev', 'T-1', 3, kinds(1, 2, 3, 4), 1);
  note(store, 'b', 'reviewer', 'T-1', 2, kinds(10, 20, 30, 40), 1);
  note(store, 'c', 'dev', 'T-2', 30, kinds(100, 200, 300, 400), 1);
  const s = spendOf(store);
  const today = s.days.find((d) => d.day === '2026-11-24'), before = s.days.find((d) => d.day === '2026-11-23');
  assert.deepStrictEqual(pick(today, ALL), { tokens: 110, input: 11, cacheWrite: 22, cacheRead: 33, output: 44 });
  assert.deepStrictEqual(today.roles, { dev: { tokens: 10, input: 1, cacheWrite: 2, cacheRead: 3, output: 4 }, reviewer: { tokens: 100, input: 10, cacheWrite: 20, cacheRead: 30, output: 40 } });
  assert.deepStrictEqual(before.roles, { dev: { tokens: 1000, input: 100, cacheWrite: 200, cacheRead: 300, output: 400 } });
  assert.deepStrictEqual(s.days.find((d) => d.day === '2026-11-20').roles, {});
});

test('the biggest sessions come with role, ticket, kinds and turns, and no session id', () => {
  const store = plan.blank();
  note(store, 'secret-small', 'dev', 'T-1', 3, tok(100, 0), 1);
  note(store, 'secret-big', 'dev', 'T-2', 3, kinds(10, 20, 9000, 5), 7);
  note(store, 'secret-none', 'lead', null, 3, tok(500, 0), 3);
  for (let i = 0; i < 5; i++) note(store, 'filler-' + i, 'pm', null, 3, tok(1000 + i, 0), 1);
  const s = spendOf(store);
  assert.strictEqual(s.biggest.length, 5);
  assert.deepStrictEqual(s.biggest[0], { role: 'dev', ticket: 'T-2', turns: 7, tokens: 9035, input: 10, cacheWrite: 20, cacheRead: 9000, output: 5 });
  assert.ok(s.biggest.every((x) => x.tokens >= 1000), 'the smaller ones are cut');
  assert.ok(!JSON.stringify(s).includes('secret'));
});

test('tokens of sessions with no ticket are counted by kind, and the others are not', () => {
  const store = plan.blank();
  note(store, 'lead-1', 'lead', null, 4, kinds(1, 2, 3, 4), 1);
  note(store, 'mgr-1', 'manager', null, 4, kinds(10, 20, 30, 40), 1);
  note(store, 'dev-1', 'dev', 'T-1', 4, kinds(1000, 0, 0, 0), 1);
  assert.deepStrictEqual(spendOf(store).noTicket, { tokens: 110, input: 11, cacheWrite: 22, cacheRead: 33, output: 44 });
});

test('a later read of the same session replaces its totals and turns and does not add them twice', () => {
  const store = plan.blank();
  note(store, 'dev-1', 'dev', 'T-1', 3, tok(1000, 200), 2);
  assert.strictEqual(note(store, 'dev-1', 'dev', 'T-1', 3, tok(1000, 200), 2), false);
  assert.strictEqual(note(store, 'dev-1', 'dev', 'T-1', 3, tok(1000, 200), 3), true, 'a new turn alone is a change');
  assert.strictEqual(note(store, 'dev-1', 'dev', 'T-1', 3, tok(3000, 600), 5), true);
  assert.strictEqual(store.spend.length, 1);
  assert.deepStrictEqual(pick(spendOf(store).roles.dev, ['tokens', 'turns', 'sessions']), { tokens: 3600, turns: 5, sessions: 1 });
});

test('a role it does not know, a bad id or a bad time is not kept', () => {
  const store = plan.blank();
  assert.strictEqual(note(store, 'x', 'boss', 'T-1', 1, tok(1, 1), 1), false);
  assert.strictEqual(note(store, 'bad id', 'dev', 'T-1', 1, tok(1, 1), 1), false);
  assert.strictEqual(plan.noteSpend(store, 'x', 'dev', 'T-1', NaN, tok(1, 1), 1), false);
  assert.strictEqual(store.spend.length, 0);
});

test('a session read from a transcript gives its kinds and its turns, the replies of one message once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-'));
  const file = path.join(dir, 's.jsonl');
  const reply = (id, u) => JSON.stringify({ type: 'assistant', uuid: id, message: { id, model: 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: u } });
  const said = (text) => JSON.stringify({ type: 'user', uuid: 'u' + text, message: { role: 'user', content: text } });
  const result = JSON.stringify({ type: 'user', uuid: 'r', message: { role: 'user', content: [{ type: 'tool_result', content: 'fine' }] } });
  fs.writeFileSync(file, [
    said('brief'), reply('m1', { input_tokens: 100, cache_creation_input_tokens: 50, output_tokens: 10 }), reply('m1', { input_tokens: 100, cache_creation_input_tokens: 50, output_tokens: 10 }), result,
    said('another prompt'), reply('m2', { input_tokens: 0, cache_read_input_tokens: 900, output_tokens: 1 })
  ].join('\n') + '\n');
  const got = seatSteps.read(file, { steps: false });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepStrictEqual(got.tokens, { input: 100, cacheWrite: 50, cacheRead: 900, output: 11 });
  assert.strictEqual(got.turns, 2, 'a tool result is not a turn');
  const store = plan.blank();
  plan.noteSpend(store, 's1', 'dev', 'T-1', ago(1), got.tokens, got.turns);
  assert.deepStrictEqual(pick(spendOf(store).roles.dev, ['tokens', 'cacheRead', 'turns']), { tokens: 1061, cacheRead: 900, turns: 2 });
});

test('tokens per merged ticket, by day and in all, from the tickets that merged', () => {
  const store = plan.blank();
  note(store, 'a-dev', 'dev', 'T-1', 6, tok(1000, 0), 1);
  note(store, 'b-dev', 'dev', 'T-2', 30, tok(3000, 0), 1);
  note(store, 'b-rev', 'reviewer', 'T-2', 29, tok(1000, 0), 1);
  note(store, 'c-dev', 'dev', 'T-3', 3, tok(500, 0), 1);
  note(store, 'old', 'dev', 'T-1', 24 * 9, tok(9000, 0), 1);
  const s = spendOf(store, { runs: [shippedRun('a1', 'T-1', 1), shippedRun('b2', 'T-2', 20)], tasks: [] });
  assert.strictEqual(s.mergedTickets, 2);
  assert.strictEqual(s.tokensPerMerged, 2500);
  const day = (d) => s.days.find((x) => x.day === d);
  assert.deepStrictEqual([day('2026-11-24').tokens, day('2026-11-24').merged, day('2026-11-24').tokensPerMerged], [1500, 1, 1500]);
  assert.deepStrictEqual([day('2026-11-23').tokens, day('2026-11-23').tokensPerMerged], [4000, 4000]);
  assert.strictEqual(plan.build({ now: NOW, range: '30d', spend: store.spend }).spend.tokens, 14500);
});

test('a session older than 90 days is dropped, and an old record that holds a cost still reads', () => {
  const store = plan.blank();
  note(store, 'new', 'dev', 'T-1', 1, tok(1, 1), 1);
  store.spend.push({ id: 'ancient', at: NOW - 100 * DAY, role: 'dev', ticket: 'T-9', tokens: tok(1, 1), usd: 1 });
  assert.strictEqual(plan.prune(store, NOW), true);
  assert.deepStrictEqual(store.spend.map((x) => x.id), ['new']);
  store.spend.push({ id: 'before-turns', at: ago(2), role: 'dev', ticket: 'T-2', tokens: tok(5, 5), usd: 3 });
  const s = spendOf(store);
  assert.strictEqual(s.roles.dev.turns, 1, 'a record with no turns counts none');
  assert.strictEqual(s.roles.dev.tokens, 12);
});

const sonnet = (input, output) => ({ 'claude-sonnet-5-5': { std: { input, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output }, long: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 } } });
const noteM = (store, id, role, ticket, hoursAgo, models) => plan.noteSpend(store, id, role, ticket, ago(hoursAgo), tok(1, 1), 1, models);

test('dollars per merged PR come by role and by day, priced from the models of the rows, and say they are estimates', () => {
  const store = plan.blank();
  noteM(store, 'dev', 'dev', 'T-1', 3, sonnet(1e6, 1e5));
  noteM(store, 'rev', 'reviewer', 'T-1', 2, sonnet(5e5, 0));
  noteM(store, 'other', 'dev', 'T-2', 2, sonnet(1e6, 0));
  const s = spendOf(store, { runs: [shippedRun('t1', 'T-1', 2)] });
  assert.strictEqual(s.prices.label, 'estimated at API prices');
  assert.deepStrictEqual([s.prices.version, s.prices.checked], [prices.VERSION, prices.CHECKED]);
  assert.ok(Math.abs(s.roles.dev.cost.usd - 5) < 1e-9 && Math.abs(s.roles.reviewer.cost.usd - 1) < 1e-9);
  assert.ok(Math.abs(s.usdPerMerged - 4) < 1e-9, 'T-1 only: 2 + 1 + 1');
  assert.ok(Math.abs(s.roles.dev.usdPerMerged - 3) < 1e-9 && Math.abs(s.roles.reviewer.usdPerMerged - 1) < 1e-9);
  const day = s.days.find((d) => d.day === '2026-11-24');
  assert.ok(Math.abs(day.cost.usd - 6) < 1e-9 && Math.abs(day.usdPerMerged - 6) < 1e-9);
  assert.ok(Math.abs(day.costByRole.reviewer.usd - 1) < 1e-9);
  assert.strictEqual(s.days.find((d) => d.day === '2026-11-20').usdPerMerged, null);
});

test('a row with no model is unpriced, and a guessed model is marked', () => {
  const store = plan.blank();
  note(store, 'old', 'dev', 'T-1', 3, tok(100, 100), 1);
  noteM(store, 'guess', 'reviewer', 'T-1', 3, { 'claude-opus-9': sonnet(1e6, 0)['claude-sonnet-5-5'] });
  const s = spendOf(store);
  assert.deepStrictEqual(s.roles.dev.cost, { usd: 0, guess: false, unpriced: 1 });
  assert.deepStrictEqual(s.roles.reviewer.cost, { usd: 5, guess: true, unpriced: 0 });
  assert.deepStrictEqual(s.cost, { usd: 5, guess: true, unpriced: 1 });
});

test('a change to the price table changes the figure on the next read and leaves the rows alone', () => {
  const store = plan.blank();
  noteM(store, 'dev', 'dev', 'T-1', 3, sonnet(1e6, 0));
  const rows = JSON.stringify(store.spend);
  const dearer = { ...prices.TABLE, version: 99, prices: prices.PRICES.map((p) => (p.model === 'claude-sonnet-5-5' ? { ...p, input: 7 } : p)) };
  assert.ok(Math.abs(spendOf(store).cost.usd - 2) < 1e-9);
  const again = plan.build({ now: NOW, range: '7d', spend: store.spend, prices: dearer }).spend;
  assert.ok(Math.abs(again.cost.usd - 7) < 1e-9);
  assert.strictEqual(again.prices.version, 99);
  assert.strictEqual(JSON.stringify(store.spend), rows, 'no dollar amount is written into a row');
  assert.ok(!/usd/i.test(rows));
});

test('a session note keeps the models, and a changed model count is a change', () => {
  const store = plan.blank();
  assert.strictEqual(noteM(store, 'dev', 'dev', 'T-1', 3, sonnet(10, 5)), true);
  assert.strictEqual(noteM(store, 'dev', 'dev', 'T-1', 3, sonnet(10, 5)), false);
  assert.strictEqual(noteM(store, 'dev', 'dev', 'T-1', 3, sonnet(10, 6)), true);
  assert.strictEqual(store.spend[0].models['claude-sonnet-5-5'].std.output, 6);
  assert.deepStrictEqual(Object.keys(plan.noteSpend(store, 'x', 'dev', null, ago(1), tok(1, 1), 1, { '../bad': sonnet(1, 1)['claude-sonnet-5-5'] }) && store.spend[1].models), []);
});

test('the answer and the CSV hold dollars, labeled, and the wake rows still hold none', () => {
  const store = plan.blank();
  store.spend.push({ id: 'old', at: ago(3), role: 'dev', ticket: 'T-1', tokens: kinds(1, 2, 3, 4), usd: 9, turns: 2 });
  const data = plan.build({ now: NOW, range: '7d', spend: store.spend, wakes: [{ id: 'w', at: ago(2), role: 'pm', groups: [{ group: 'pm-check', kind: null, turns: 1, steps: 1, input: 1, cacheRead: 1, cacheWrite: 1, output: 1, usd: 5 }], steps: 1, context: { median: 1, max: 1 }, compactions: 0 }] });
  assert.strictEqual(data.spend.cost.usd, 0, 'a stored usd on a row is not read');
  assert.ok(!/usd/i.test(JSON.stringify(data.wakes)), 'no usd in wakes');
  const text = plan.csv(data);
  assert.match(text, /\nusd_by_role,,dev,unpriced_sessions,1\n/);
  assert.match(text, /\nusd_by_role,,dev,usd,0\n/);
  assert.match(text, /\ntokens_by_role,,dev,cacheRead,3\n/);
  assert.match(text, /\ntokens_by_role,,dev,turns,2\n/);
  assert.match(text, /\ntokens_by_role_and_day,2026-11-24,dev,cacheWrite,2\n/);
  assert.match(text, /\ntokens_no_ticket,,,tokens,0\n/);
  assert.match(text, /\nbiggest_sessions,,dev T-1,output,4\n/);
});

test('the spend answer fits its schema, and a wrong inner shape does not', async () => {
  const api = await import('../api-schemas.ts');
  const store = plan.blank();
  note(store, 'old', 'dev', 'T-1', 3, tok(100, 100), 1);
  noteM(store, 'guess', 'reviewer', 'T-1', 3, { 'claude-opus-9': sonnet(1e6, 0)['claude-sonnet-5-5'] });
  const s = JSON.parse(JSON.stringify(spendOf(store)));
  const schema = api.SCHEMAS.Metrics.properties.spend;
  assert.deepStrictEqual(api.check(schema, s), []);
  assert.strictEqual(s.cost.unpriced, 1, 'the unpriced count is on spend');
  const badRole = structuredClone(s); badRole.roles.dev.cost.unpriced = 'one';
  assert.ok(api.check(schema, badRole).length, 'a role cost that is not a number is refused');
  const badDay = structuredClone(s); badDay.days[0].cost = 5;
  assert.ok(api.check(schema, badDay).length, 'a day cost that is not an object is refused');
});
