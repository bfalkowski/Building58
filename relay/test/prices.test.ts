// shared/prices.js: one table, priced at read time (1354).
import test from 'node:test';
import assert from 'node:assert';
import * as prices from '../prices.ts';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' is not ' + b);
const one = (model, k) => ({ [model]: { std: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, ...k }, long: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 } } });

test('the table has a version, the day it was checked and a rate for each kind of token', () => {
  assert.ok(prices.VERSION >= 1);
  assert.match(prices.CHECKED, /^\d{4}-\d{2}-\d{2}$/);
  for (const p of prices.PRICES) {
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h']) assert.ok(p[k] > 0, p.model + ' ' + k);
    if (p.over) for (const k of ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h']) assert.ok(p.over[k] > p[k], p.model + ' long ' + k);
  }
});

test('a row is priced from the table by its model and kind of token', () => {
  const m = one('claude-sonnet-5-5', { input: 1000, cacheWrite5m: 100, cacheWrite1h: 200, cacheRead: 10000, output: 300 });
  const p = prices.priceModels(m);
  near(p.usd, (1000 * 2 + 100 * 2.5 + 200 * 4 + 10000 * 0.2 + 300 * 10) / 1e6);
  assert.deepStrictEqual([p.guess, p.unpriced], [false, false]);
  const two = { ...m, ...one('claude-haiku-5-5', { input: 1e6 }) };
  near(prices.priceModels(two).usd, p.usd + 0.1);
});

test('a request over the long-context limit is priced at the long rates', () => {
  const byModel = prices.addUsage({}, 'claude-haiku-5-5', { input_tokens: 1000, cache_read_input_tokens: 100000, output_tokens: 1000 });
  assert.strictEqual(byModel['claude-haiku-5-5'].long.cacheRead, 100000);
  near(prices.priceModels(byModel).usd, (1000 * 0.5 + 100000 * 0.05 + 1000 * 2.5) / 1e6);
  near(prices.costOf('claude-haiku-5-5', { input_tokens: 1000, output_tokens: 1000 }), (1000 * 0.1 + 1000 * 0.5) / 1e6);
});

test('an unknown model is priced at the dearest model of its family and marked as a guess', () => {
  const p = prices.priceModels(one('claude-opus-9-9', { input: 1e6, output: 1e6 }));
  near(p.usd, 5 + 25);
  assert.deepStrictEqual([p.guess, p.unpriced], [true, false]);
  assert.strictEqual(prices.guessOf('claude-sonnet-9').model, 'claude-sonnet-5-5');
  assert.strictEqual(prices.guessOf('claude-fable-9').model, 'claude-fable-5-1');
});

test('a row with no model, or a model with no family, is unpriced and adds no dollars', () => {
  assert.deepStrictEqual(prices.priceModels(undefined), { usd: 0, guess: false, unpriced: true });
  assert.deepStrictEqual(prices.priceModels({}), { usd: 0, guess: false, unpriced: true });
  assert.deepStrictEqual(prices.priceModels(one('gpt-9', { input: 5 })), { usd: 0, guess: false, unpriced: true });
});

test('a change to the table changes the price and leaves the row as it was', () => {
  const row = one('claude-sonnet-5-5', { input: 1e6 });
  const copy = JSON.stringify(row);
  const dearer = { ...prices.TABLE, prices: prices.PRICES.map((p) => (p.model === 'claude-sonnet-5-5' ? { ...p, input: 3 } : p)) };
  near(prices.priceModels(row).usd, 2);
  near(prices.priceModels(row, dearer).usd, 3);
  assert.strictEqual(JSON.stringify(row), copy);
});

test('a new minor version is not priced as the model it starts with, a date or a [1m] tail is', () => {
  assert.strictEqual(prices.priceOf('claude-fable-5-1').model, 'claude-fable-5-1');
  assert.strictEqual(prices.priceOf('claude-sonnet-5-5-20260101').model, 'claude-sonnet-5-5');
  assert.strictEqual(prices.priceOf('claude-opus-5[1m]').model, 'claude-opus-5');
  assert.strictEqual(prices.priceOf('claude-fable-5-2'), null);
  assert.strictEqual(prices.priceOf('claude-opus-5-6'), null);
  const p = prices.priceModels(one('claude-fable-5-2', { input: 1e6 }));
  assert.deepStrictEqual([p.guess, p.unpriced], [true, false]);
});

test('a minor version is priced by costOf at the family guess, and a model with no family still is not', () => {
  near(prices.costOf('claude-fable-5-2', { input_tokens: 1e6 }), 10);
  assert.strictEqual(prices.costOf('gpt-9', { input_tokens: 1e6 }), null);
});
