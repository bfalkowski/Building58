// The Pause button in the room bar (office/pause.js, relay/pause.ts): it reads Pause or Resume to match the
// room, also after a reload, and a pause shows a banner that says why. WebGL off.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest, frames } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;

pageTest('the button reads Pause, then Resume with a banner, and keeps that after a reload', get, async (p) => {
  await p.open();
  const page = p.page;
  const btn = page.locator('#cc-pause'), banner = page.locator('#cc-paused');
  await btn.filter({ hasText: /^Pause$/ }).waitFor();
  assert.strictEqual(await banner.isHidden(), true);
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false');

  await btn.click();
  await btn.filter({ hasText: /^Resume$/ }).waitFor();
  assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
  assert.match(await banner.innerText(), /^Paused by the person at \d\d:\d\d, until they resume\./);
  assert.strictEqual(await page.locator('#cc-pause-set').isHidden(), true, 'the time box and Pause now go while paused');
  assert.strictEqual((await o.R.call('GET', '/pause')).body.paused, true);

  await page.reload();
  await btn.filter({ hasText: /^Resume$/ }).waitFor();
  assert.strictEqual(await banner.isVisible(), true, 'a reload keeps the banner');

  await btn.click();
  await btn.filter({ hasText: /^Pause$/ }).waitFor();
  assert.strictEqual(await banner.isHidden(), true);
  assert.strictEqual((await o.R.call('GET', '/pause')).body.paused, false);
});

pageTest('a time in the box pauses until then, and the banner says so', get, async (p) => {
  await p.open();
  const page = p.page;
  const later = new Date(Date.now() + 3 * 3600000), hh = String(later.getHours()).padStart(2, '0'), mm = String(later.getMinutes()).padStart(2, '0');
  await page.fill('#cc-pause-until', hh + ':' + mm);
  await page.click('#cc-pause');
  await page.locator('#cc-pause', { hasText: /^Resume$/ }).waitFor();
  assert.match(await page.locator('#cc-paused').innerText(), new RegExp('until (\\d{4}-\\d\\d-\\d\\d )?' + hh + ':' + mm));
  assert.strictEqual((await o.R.call('GET', '/pause')).body.until !== null, true);
  await o.R.call('POST', '/resume');
  await page.locator('#cc-pause', { hasText: /^Pause$/ }).waitFor({ timeout: 40000 });
});

pageTest('a look sent before a click and answered after it does not undo the click', get, async (p) => {
  let first;
  const held = new Promise<any>((resolve) => { first = resolve; });
  let taken = false;
  await p.page.route(/\/channels\/t\/pause$/, async (route) => {
    if (route.request().method() !== 'GET' || taken) return route.continue();
    taken = true;
    first({ route, response: await route.fetch() });
  });
  await p.open();
  const btn = p.page.locator('#cc-pause');
  const look = await held;
  assert.strictEqual((await look.response.json()).paused, false, 'the held answer is from before the pause');
  await btn.click();
  await btn.filter({ hasText: /^Resume$/ }).waitFor();
  await look.route.fulfill({ response: look.response });
  await frames(p);
  assert.strictEqual(await btn.innerText(), 'Resume', 'the late answer, from before the pause, did not draw Pause again');
  assert.strictEqual(await p.page.locator('#cc-paused').isVisible(), true);
  await o.R.call('POST', '/resume');
});
