// The one-off in relay/replaced-marks.ts: a stored ticket with the mark "replaced" is rejected as replaced
// (Triage or Ready) or loses only the mark (started, done, rejected), once, when the relay lists tickets.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { plan, sweep } from '../replaced-marks.ts';
const { relay, makeRepo } = require('./helpers.js');

const t = (id, status, extra?) => Object.assign({ id, status }, extra);

test('plan rejects an open replaced ticket as replaced and only unmarks the rest', () => {
  const all = [
    t('T-1', 'ready', { mark: 'replaced', replacedBy: 'T-9' }),
    t('T-2', 'triage', { mark: 'replaced' }),
    t('T-3', 'started', { mark: 'replaced', replacedBy: 'T-9' }),
    t('T-4', 'done', { mark: 'replaced' }),
    t('T-5', 'rejected', { mark: 'replaced', closedAs: 'closed', closedFor: [] }),
    t('T-6', 'ready', { mark: 'hold' }),
    t('T-7', 'ready')
  ];
  const clear = { mark: null, replacedBy: null };
  assert.deepStrictEqual(plan(all), [
    ['T-1', { ...clear, status: 'rejected', closedAs: 'replaced', closedFor: ['T-9'], proposal: null, approvedBy: 'none' }],
    ['T-2', { ...clear, status: 'rejected', closedAs: 'replaced', closedFor: [], proposal: null }],
    ['T-3', clear],
    ['T-4', clear],
    ['T-5', clear]
  ]);
});

test('sweep writes each change, and stops at a failed write so the next listing tries again', async () => {
  const all = [t('T-1', 'ready', { mark: 'replaced' }), t('T-2', 'ready', { mark: 'replaced' })];
  const wrote = [];
  assert.strictEqual(await sweep('c', all, async (c, id) => { wrote.push(id); }), true);
  assert.deepStrictEqual(wrote, ['T-1', 'T-2']);
  const tried = [];
  const origError = console.error;
  console.error = () => {};
  try { assert.strictEqual(await sweep('c', all, async (c, id) => { tried.push(id); throw new Error('down'); }), false); } finally { console.error = origError; }
  assert.deepStrictEqual(tried, ['T-1'], 'it stops at the first failure');
});

test('the relay clears stored replaced marks the first time it lists tickets', async (ctx) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const repo = makeRepo(home), at = new Date().toISOString();
  const old = (id, extra?) => Object.assign({ id, title: 'Old ' + id, body: '', priority: 'normal', repo, status: 'ready', approvedBy: 'you', createdBy: 'you', createdAt: at, updatedAt: at, blockedBy: [] }, extra);
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  fs.writeFileSync(path.join(home, '.office-world', 'tickets.json'), JSON.stringify({ t: { next: 4, tickets: [
    old('T-1', { mark: 'replaced', replacedBy: 'T-3' }), old('T-2', { mark: 'hold' }), old('T-3')
  ] } }));
  const R = await relay(null, home);
  ctx.after(R.stop);
  const all = (await R.call('GET', '/tickets')).body.tickets;
  const one = all.find((x) => x.id === 'T-1');
  assert.deepStrictEqual([one.status, one.closedAs, one.closedFor, one.mark || null], ['rejected', 'replaced', ['T-3'], null]);
  assert.strictEqual(all.find((x) => x.id === 'T-2').mark, 'hold', 'a hold stays');
  assert.strictEqual(all.find((x) => x.id === 'T-3').status, 'ready');
});
