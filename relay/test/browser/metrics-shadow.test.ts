// The Shadow agreement card on Metrics (office/metrics.js): from made-up shadow records it shows matches, misses, wrong moves
// and cases for each rung and ticket kind, and the row all for each rung.
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { office, pageTest } from './page.ts';

const AT = '2026-12-01T00:00:00.000Z';
let o, home;
test.before(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-shadow-page-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const c = (channel, rung, move, id, kind, result) => JSON.stringify({ k: 'case', channel, rung, move, id, kind, result, at: AT });
  fs.writeFileSync(path.join(dir, 'shadow.jsonl'), [
    c('t', 3, 'start', '1', 'bug', 'match'), c('t', 3, 'start', '2', 'bug', 'match'), c('t', 3, 'start', '3', 'bug', 'miss'),
    c('t', 3, 'start', '4', 'feature', 'wrong'), c('t', 4, 'merge', 'https://github.com/o/r/pull/5', 'bug', 'match'),
    c('other', 3, 'start', '9', 'bug', 'wrong')
  ].join('\n') + '\n');
  o = await office({ scene: false, home });
});
test.after(async () => { if (o) await o.stop(); if (home) fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

pageTest('Metrics shows matches, misses, wrong moves and cases for each rung and ticket kind', () => o, async (p) => {
  await p.page.addInitScript(() => window.localStorage.setItem('office.metricsLook', 'plain'));
  await p.page.goto('http://127.0.0.1:' + o.R.port + '/office/metrics.html?channel=t&key=test-key-for-the-relay-tests');
  const rows = p.page.locator('#chart-shadow table.data tr[data-rung]');
  await rows.first().waitFor();
  const got = await rows.evaluateAll((trs) => trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td: any) => String(td.textContent)).slice(1)));
  assert.deepStrictEqual(got, [['all', '2', '1', '1', '4'], ['bug', '2', '1', '0', '3'], ['feature', '0', '0', '1', '1'], ['all', '1', '0', '0', '1'], ['bug', '1', '0', '0', '1']]);
  assert.strictEqual(await rows.count(), 5, 'the other channel and rung 5 add no row');
});
