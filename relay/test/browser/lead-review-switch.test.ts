// T-98: Let the Lead start reviews is a switch in Settings under The Lead, on the room page
// (relay/test/browser/page.ts, WebGL off). It starts off, and turning it on and off saves it in the relay.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import assert from 'node:assert';
import test from 'node:test';
const { office, pageTest } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;
const value = async () => (await o.R.call('GET', '/settings')).body.settings.find((s) => s.name === 'leadReviews').value;

pageTest('Let the Lead start reviews shows under The Lead, starts off, and turns on and off', get, async (p) => {
  await p.open();
  const page = p.page;
  await page.click('#cc-settings');
  await page.locator('#settings[open]').waitFor();
  const box = page.locator('#set-cfg-trust label', { hasText: 'Let the Lead start reviews' }).locator('input[type="checkbox"]');
  await box.waitFor();
  assert.strictEqual(await box.isChecked(), false, 'off by default');
  assert.match(await page.locator('#set-cfg-trust .set-row', { hasText: 'Let the Lead start reviews' }).innerText(), /ticket\.ts review/);
  const saved = () => page.waitForResponse((r) => r.request().method() !== 'GET' && /\/settings/.test(r.url()));
  await Promise.all([saved(), box.check()]);
  assert.strictEqual(await value(), true);
  await Promise.all([saved(), box.uncheck()]);
  assert.strictEqual(await value(), false);
});
