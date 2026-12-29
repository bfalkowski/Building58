// The Jam kinds list in Settings (office/jam-kinds.js) and the Jams that came back card on Metrics
// (office/metrics.js), in a real browser: a status saved in Settings is still there after a reload, a jam
// of a kind marked fixed shows on Metrics, a jam of an open kind does not, and a refused save shows its message.
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { office, pageTest } from './page.ts';

const NOW = Math.round(performance.timeOrigin + performance.now());
const iso = (at) => new Date(at).toISOString();
let o, home;
test.before(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-jam-kinds-page-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const jam = (kind, hours, extra?) => Object.assign({ at: iso(NOW - hours * 3600000), kind, ticket: null, pr: null, since: null, fix: 'Fixed by hand.', by: 'you' }, extra);
  fs.writeFileSync(path.join(dir, 'jams.json'), JSON.stringify({ t: [jam('no-first-review', 2, { cameBack: true, ticket: '1500' }), jam('desks-full', 3)] }));
  o = await office({ scene: false, home });
});
test.after(async () => { if (o) await o.stop(); if (home) fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const get = () => o;

pageTest('a status saved in Settings is the same after a reload, and a refused save says why', get, async (p) => {
  await p.open();
  await p.page.click('#cc-settings');
  await p.page.locator('#settings[open]').waitFor();
  await p.page.click('#set-tab-advanced');
  const row = p.page.locator('#jamkinds-list .set-row[data-kind="no-first-review"]');
  await row.waitFor();
  assert.strictEqual(await row.locator('select').inputValue(), 'open');
  await row.locator('select').selectOption('fixed');
  await row.locator('[data-field="ticket"]').fill('1500');
  await row.locator('button').click();
  await p.page.locator('#jamkinds-said', { hasText: 'Saved' }).waitFor();
  await row.locator('select').selectOption('fixed-not-live');
  await row.locator('button').click();
  await p.page.locator('#jamkinds-said', { hasText: 'needs the commit' }).waitFor();
  await p.page.reload();
  await p.page.click('#cc-settings');
  await p.page.click('#set-tab-advanced');
  const again = p.page.locator('#jamkinds-list .set-row[data-kind="no-first-review"]');
  await again.waitFor();
  assert.strictEqual(await again.locator('select').inputValue(), 'fixed');
  assert.strictEqual(await again.locator('[data-field="ticket"]').inputValue(), '1500');
});

pageTest('Metrics lists the jam flagged came back and not the jam of an open kind', get, async (p) => {
  await p.page.addInitScript(() => window.localStorage.setItem('office.metricsLook', 'plain'));
  await p.page.goto('http://127.0.0.1:' + o.R.port + '/office/metrics.html?channel=t&key=test-key-for-the-relay-tests');
  const card = p.page.locator('#chart-came-back');
  await card.locator('li').first().waitFor();
  const text = await card.innerText();
  assert.match(text, /1500/);
  assert.strictEqual(await card.locator('li').count(), 1);
});
