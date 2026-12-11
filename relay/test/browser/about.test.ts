// About this room on the page (office/about.js): the Settings tab reads GET /about when it opens and shows
// each group, and the text it copies for a bug report holds the same lines and no key.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import assert from 'node:assert';
import test from 'node:test';
const { office, pageTest } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;

pageTest('the About this room tab shows each group, and the copied text has the same lines and no key', get, async (p) => {
  await p.open();
  await p.page.click('#cc-settings');
  await p.page.locator('#settings[open]').waitFor();
  await p.page.click('#set-tab-about');
  await p.page.locator('#set-about .about-group').first().waitFor();
  const groups = await p.page.locator('#set-about .about-group').allTextContents();
  assert.deepStrictEqual(groups, ['Build', 'Runtime', 'Where it runs', 'Identity', 'Uptime', 'Safety']);
  const body = await p.page.locator('#set-about').textContent();
  assert.match(body, /Relay code/);
  assert.match(body, /Trust level/);
  const copied = await p.page.evaluate(async () => {
    const r = await fetch(location.origin + '/channels/' + new URLSearchParams(location.search).get('channel') + '/about');
    return (window as any).OfficeAbout.text(await r.json());
  });
  for (const g of groups) assert.ok(copied.includes('\n' + g + '\n'), 'the copied text has ' + g);
  assert.ok(!copied.includes('test-key'), 'the relay key is not in the copied text');
  assert.deepStrictEqual(p.errors, []);
});
