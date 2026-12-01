// The Pause button in the room bar (office/pause.js, relay/pause.js): it reads Pause or Resume to match the
// room, also after a reload, and a pause shows a banner that says why. WebGL off.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { office, pageTest } = require('./page.js');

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
  const day = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const onDay = day(later) === day(new Date()) ? '' : day(later) + ' ';
  assert.match(await page.locator('#cc-paused').innerText(), new RegExp('until ' + onDay + hh + ':' + mm));
  assert.strictEqual((await o.R.call('GET', '/pause')).body.until !== null, true);
  await o.R.call('POST', '/resume');
  await page.locator('#cc-pause', { hasText: /^Pause$/ }).waitFor({ timeout: 15000 });
});
