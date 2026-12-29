// The price of a model's tokens, in dollars for a million, kept in the repo and used by the relay (1354).
// The relay never writes a dollar amount into a record. A spend row (relay/metrics-plan.ts) holds the tokens of each
// model by kind, and a figure is priced from this table whenever it is read, so a change here changes every figure
// on the next read and rewrites no row. VERSION goes up with each change to a rate, and CHECKED is the day the rates
// were last compared with Anthropic's price list. The games price their seats from the same table (relay/seat-steps.ts).
// A kind of token has its own rate: input, output, cacheRead, cacheWrite5m and cacheWrite1h. A model with a long-context
// tier has an over block, with the rates of a request whose prompt (input, cache writes and cache reads) is over
// LONG_FROM tokens. A row keeps those requests apart (kinds.long), so the tier's rates can change but its limit cannot.
// A model id matches a row by its name, with a date or a [1m] tail (claude-sonnet-5-5-20260101). A tail that is a minor version (claude-fable-5-2 against claude-fable-5) is a new model, so it is not exact.
// A model not in the table is priced at the dearest model of its family (guessOf) and the figure says it is a guess.
// A model with no family in the table, and a row with no model, is unpriced: it adds no dollars and is never $0.
// It is a plain script, like the other files in shared/: it sets globalThis.Prices, and the relay reads it from there.
(function () {
const VERSION = 1;
const CHECKED = '2026-12-15';
const LONG_FROM = 100000;
const KINDS = ['input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output'];

const PRICES = [
  { model: 'claude-fable-5-1', family: 'fable', input: 10, output: 50, cacheRead: 0.25, cacheWrite5m: 12.5, cacheWrite1h: 20 },
  { model: 'claude-mythos-5-1', family: 'mythos', input: 10, output: 50, cacheRead: 0.25, cacheWrite5m: 12.5, cacheWrite1h: 20 },
  { model: 'claude-fable-5', family: 'fable', input: 10, output: 50, cacheRead: 1, cacheWrite5m: 12.5, cacheWrite1h: 20 },
  { model: 'claude-mythos-5', family: 'mythos', input: 10, output: 50, cacheRead: 1, cacheWrite5m: 12.5, cacheWrite1h: 20 },
  { model: 'claude-opus-5-5', family: 'opus', input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 },
  { model: 'claude-opus-5', family: 'opus', input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
  { model: 'claude-sonnet-5-5', family: 'sonnet', input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 4 },
  { model: 'claude-haiku-5-5', family: 'haiku', input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.2, over: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite5m: 0.625, cacheWrite1h: 1 } }
];
const TABLE = { version: VERSION, checked: CHECKED, long: LONG_FROM, prices: PRICES };

function matches(id, model) {
  if (id === model || id.startsWith(model + '[')) return true;
  if (!id.startsWith(model + '-')) return false;
  return !/^\d{1,2}(-|\[|$)/.test(id.slice(model.length + 1));
}

function priceOf(model, table = TABLE) {
  const id = String(model || '').toLowerCase();
  let best = null;
  for (const p of table.prices) if (matches(id, p.model) && (!best || p.model.length > best.model.length)) best = p;
  return best;
}

function guessOf(model, table = TABLE) {
  const id = String(model || '').toLowerCase();
  let best = null;
  for (const p of table.prices) if (id.includes(p.family) && (!best || p.input > best.input || (p.input === best.input && p.output > best.output))) best = p;
  return best;
}

function kindsOf(u) {
  const n = (v) => Number(v) || 0;
  const split = u.cache_creation;
  return {
    input: n(u.input_tokens),
    cacheWrite5m: split ? n(split.ephemeral_5m_input_tokens) : n(u.cache_creation_input_tokens),
    cacheWrite1h: split ? n(split.ephemeral_1h_input_tokens) : 0,
    cacheRead: n(u.cache_read_input_tokens),
    output: n(u.output_tokens)
  };
}

const blank = () => ({ input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 });

function addUsage(byModel, model, u, table = TABLE) {
  const k = kindsOf(u);
  const long = k.input + k.cacheWrite5m + k.cacheWrite1h + k.cacheRead > table.long;
  const row = byModel[model] || (byModel[model] = { std: blank(), long: blank() });
  const to = long ? row.long : row.std;
  for (const name of KINDS) to[name] += k[name];
  return byModel;
}

function dollars(rates, k) {
  let sum = 0;
  for (const name of KINDS) sum += (Number(k && k[name]) || 0) * rates[name];
  return sum / 1e6;
}

function priceModels(models, table = TABLE) {
  const out = { usd: 0, guess: false, unpriced: false };
  const list = models && typeof models === 'object' ? Object.entries(models) : [];
  if (!list.length) out.unpriced = true;
  for (const [model, row] of list) {
    const exact = priceOf(model, table), p = exact || guessOf(model, table);
    if (!p) { out.unpriced = true; continue; }
    if (!exact) out.guess = true;
    out.usd += dollars(p, row.std) + dollars(p.over || p, row.long);
  }
  return out;
}

function costOf(model, u, table = TABLE) {
  const p = priceOf(model, table) || guessOf(model, table);
  if (!p) return null;
  const row = addUsage({}, model, u, table)[model];
  return dollars(p, row.std) + dollars(p.over || p, row.long);
}

globalThis.Prices = { VERSION, CHECKED, LONG_FROM, KINDS, PRICES, TABLE, priceOf, guessOf, kindsOf, addUsage, priceModels, costOf };
})();
