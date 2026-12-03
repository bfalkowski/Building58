// The Metrics page's cost numbers (relay/metrics-plan.js noteSpend and spendOf), with the price table of relay/seat-steps.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const plan = require('../metrics-plan.js');
const seatSteps = require('../seat-steps.js');
const runs = require('../autopilot-runs.js');

const NOW = Date.parse('2026-11-24T12:00:00.000Z');
const HOUR = 3600000, DAY = 24 * HOUR;
const ago = (hours) => NOW - hours * HOUR;
const iso = (at) => new Date(at).toISOString();
const tok = (input, output) => ({ input, cacheWrite: 0, cacheRead: 0, output });
const merged = (task, ticket, hours) => runs.start({ task, ticket, kind: 'bug', at: ago(hours + 5) });
const shippedRun = (task, ticket, hoursAgo) => Object.assign(merged(task, ticket, hoursAgo), { mergedAt: iso(ago(hoursAgo)), mergedBy: 'Autopilot' });
const note = (store, id, role, ticket, hoursAgo, tokens, usd) => plan.noteSpend(store, id, role, ticket, ago(hoursAgo), tokens, usd);
const spendOf = (store, extra) => plan.build({ now: NOW, range: '7d', ...(extra || {}), spend: store.spend }).spend;

test('a session adds its tokens and cost to its ticket and its role', () => {
  const store = plan.blank();
  assert.strictEqual(note(store, 'dev-1', 'dev', 'T-1', 3, tok(1000, 200), 0.5), true);
  assert.strictEqual(note(store, 'rev-1', 'reviewer', 'T-1', 2, tok(500, 100), 0.25), true);
  const s = spendOf(store);
  assert.deepStrictEqual(s.mostExpensive, [{ ticket: 'T-1', tokens: 1800, usd: 0.75, roles: { dev: { tokens: 1200, usd: 0.5 }, reviewer: { tokens: 600, usd: 0.25 } } }]);
  assert.deepStrictEqual([s.roles.dev.usd, s.roles.reviewer.usd, s.roles.dev.sessions], [0.5, 0.25, 1]);
  assert.strictEqual(s.estimate, true);
});

test('a later read of the same session replaces its totals and does not add them twice', () => {
  const store = plan.blank();
  note(store, 'dev-1', 'dev', 'T-1', 3, tok(1000, 200), 0.5);
  assert.strictEqual(note(store, 'dev-1', 'dev', 'T-1', 3, tok(1000, 200), 0.5), false);
  assert.strictEqual(note(store, 'dev-1', 'dev', 'T-1', 3, tok(3000, 600), 1.5), true);
  assert.strictEqual(store.spend.length, 1);
  assert.strictEqual(spendOf(store).usd, 1.5);
});

test('a session on no ticket, the Lead and the manager, counts under its role only', () => {
  const store = plan.blank();
  note(store, 'lead-1', 'lead', null, 4, tok(2000, 400), 2);
  note(store, 'mgr-1', 'manager', null, 4, tok(100, 10), 0.1);
  const s = spendOf(store);
  assert.deepStrictEqual([s.roles.lead.usd, s.roles.manager.usd, s.noTicket, s.usd], [2, 0.1, 2.1, 2.1]);
  assert.deepStrictEqual(s.mostExpensive, []);
  assert.strictEqual(s.medianUsd, null);
});

test('a role it does not know, a bad id or a bad time is not kept', () => {
  const store = plan.blank();
  assert.strictEqual(note(store, 'x', 'boss', 'T-1', 1, tok(1, 1), 1), false);
  assert.strictEqual(note(store, 'bad id', 'dev', 'T-1', 1, tok(1, 1), 1), false);
  assert.strictEqual(plan.noteSpend(store, 'x', 'dev', 'T-1', NaN, tok(1, 1), 1), false);
  assert.strictEqual(store.spend.length, 0);
});

test('the dollar estimate comes from the price table, by the model of each reply', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-'));
  const file = path.join(dir, 's.jsonl');
  const reply = (id, model, u) => JSON.stringify({ type: 'assistant', uuid: id, message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: u } });
  fs.writeFileSync(file, [
    reply('m1', 'claude-sonnet-5-5', { input_tokens: 1000000, output_tokens: 100000 }),
    reply('m2', 'claude-sonnet-5-5', { input_tokens: 0, cache_read_input_tokens: 1000000, output_tokens: 0 }),
    reply('m3', 'claude-unknown-9', { input_tokens: 5, output_tokens: 5 })
  ].join('\n') + '\n');
  const got = seatSteps.read(file, { steps: false });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.strictEqual(Math.round(got.usd * 1e6) / 1e6, 2 + 1 + 0.2);
  assert.deepStrictEqual(got.unpriced, ['claude-unknown-9']);
  assert.deepStrictEqual(got.tokens, { input: 1000005, cacheWrite: 0, cacheRead: 1000000, output: 100005 });
  const store = plan.blank();
  plan.noteSpend(store, 's1', 'dev', 'T-1', ago(1), got.tokens, got.usd);
  assert.strictEqual(spendOf(store).usd, 3.2);
});

test('the Metrics numbers for a small set of sessions: median, most expensive, per day and per merged ticket', () => {
  const store = plan.blank();
  note(store, 'a-dev', 'dev', 'T-1', 6, tok(1000, 0), 1);
  note(store, 'b-dev', 'dev', 'T-2', 30, tok(3000, 0), 3);
  note(store, 'b-rev', 'reviewer', 'T-2', 29, tok(1000, 0), 1);
  note(store, 'c-dev', 'dev', 'T-3', 3, tok(500, 0), 0.5);
  note(store, 'old', 'dev', 'T-1', 24 * 9, tok(9000, 0), 9);
  const s = spendOf(store, { runs: [shippedRun('a1', 'T-1', 1), shippedRun('b2', 'T-2', 20)], tasks: [] });
  assert.deepStrictEqual(s.mostExpensive.map((t) => [t.ticket, t.usd]), [['T-2', 4], ['T-1', 1], ['T-3', 0.5]]);
  assert.strictEqual(s.medianUsd, 1);
  assert.strictEqual(s.usd, 5.5);
  assert.strictEqual(s.mergedTickets, 2);
  assert.strictEqual(s.tokensPerMerged, 2500);
  assert.strictEqual(s.usdPerMerged, 2.5);
  const day = (d) => s.days.find((x) => x.day === d);
  assert.deepStrictEqual([day('2026-11-24').usd, day('2026-11-24').merged, day('2026-11-24').tokensPerMerged], [1.5, 1, 1500]);
  assert.deepStrictEqual([day('2026-11-23').usd, day('2026-11-23').tokensPerMerged], [4, 4000]);
  assert.strictEqual(plan.build({ now: NOW, range: '30d', spend: store.spend }).spend.usd, 14.5);
});

test('a session older than 90 days is dropped, and the answer holds no title or session id', () => {
  const store = plan.blank();
  note(store, 'new', 'dev', 'T-1', 1, tok(1, 1), 1);
  store.spend.push({ id: 'ancient', at: NOW - 100 * DAY, role: 'dev', ticket: 'T-9', tokens: tok(1, 1), usd: 1 });
  assert.strictEqual(plan.prune(store, NOW), true);
  assert.deepStrictEqual(store.spend.map((x) => x.id), ['new']);
  assert.ok(!JSON.stringify(spendOf(store)).includes('new'));
  assert.deepStrictEqual(plan.shape({ spend: 'x' }).spend, []);
  assert.match(plan.csv(plan.build({ now: NOW, range: '7d', spend: store.spend })), /estimated_cost_usd,,dev,usd,1/);
});

test('a later read with no ticket keeps the ticket the session had, and a ticket merged twice counts once', () => {
  const store = plan.blank();
  note(store, 'dev-1', 'dev', 'T-1', 3, tok(1000, 0), 1);
  assert.strictEqual(note(store, 'dev-1', 'dev', null, 3, tok(2000, 0), 2), true);
  assert.strictEqual(store.spend[0].ticket, 'T-1');
  const twice = [shippedRun('a1', 'T-1', 2), shippedRun('a2', 'T-1', 1)];
  const s = spendOf(store, { runs: twice, tasks: [] });
  assert.deepStrictEqual([s.mergedTickets, s.tokensPerMerged, s.usdPerMerged], [1, 2000, 2]);
  assert.strictEqual(s.days.find((d) => d.day === '2026-11-24').merged, 2);
});
