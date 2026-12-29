// The Pause button in the room bar (office/pause.js, relay/pause.ts): it reads Pause or Resume to match the
// room, also after a reload, and a pause shows a banner that says why. No 3D scene.
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest, frames } from './page.ts';

let o;
test.before(async () => { o = await office({ scene: false }); });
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
  assert.match(await banner.innerText(), /^Paused by the person at \d{1,2}:\d\d [ap]m, until they resume\./);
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
  const later = new Date(Number(await page.evaluate('Date.now()')) + 3 * 3600000), hh = String(later.getHours()).padStart(2, '0'), mm = String(later.getMinutes()).padStart(2, '0');
  await page.fill('#cc-pause-until', hh + ':' + mm);
  await page.click('#cc-pause');
  await page.locator('#cc-pause', { hasText: /^Resume$/ }).waitFor();
  assert.match(await page.locator('#cc-paused').innerText(), new RegExp('until (\\w{3} )?' + later.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ').toLowerCase() + '\\.'));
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

const EST = { context: { timezoneId: 'Etc/GMT+5', locale: 'en-US' } };
const fromPage = (p) => p.page.waitForRequest((r) => r.method() === 'POST' && /\/pause$/.test(r.url()));

pageTest('in EST, 18:00 sends the next 6 pm there as an ISO time with its offset, and the banner says 6:00 pm', get, async (p) => {
  await p.open();
  const page = p.page, sent = fromPage(p);
  await page.fill('#cc-pause-until', '18:00');
  await page.click('#cc-pause');
  const until = (await sent).postDataJSON().until;
  assert.match(until, /^\d{4}-\d\d-\d\dT18:00:00-05:00$/);
  const at = Date.parse(until), now = Number(await page.evaluate('Date.now()'));
  assert.strictEqual(new Date(at).toISOString().slice(11), '23:00:00.000Z');
  assert.ok(at > now && at <= now + 24 * 3600000, 'the next 6 pm, today or tomorrow');
  await page.locator('#cc-pause', { hasText: /^Resume$/ }).waitFor();
  const text = await page.locator('#cc-paused').innerText();
  assert.match(text, /until (\w{3} )?6:00 pm\./);
  assert.match(await page.locator('#cc-pause').getAttribute('title'), /^Resume now\. Paused until (\w{3} )?6:00 pm$/);
  assert.strictEqual((await o.R.call('GET', '/pause')).body.until, new Date(at).toISOString());
  await o.R.call('POST', '/resume');
  await page.locator('#cc-pause', { hasText: /^Pause$/ }).waitFor({ timeout: 40000 });
}, EST);

pageTest('in EST, a date and a time send that moment, and the banner names the day', get, async (p) => {
  await p.open();
  const page = p.page, sent = fromPage(p);
  const day = new Date(Number(await page.evaluate('Date.now()')) + 3 * 86400000 - 5 * 3600000), ymd = day.toISOString().slice(0, 10);
  await page.fill('#cc-pause-date', ymd);
  await page.fill('#cc-pause-until', '06:30');
  await page.click('#cc-pause');
  assert.strictEqual((await sent).postDataJSON().until, ymd + 'T06:30:00-05:00');
  await page.locator('#cc-pause', { hasText: /^Resume$/ }).waitFor();
  assert.match(await page.locator('#cc-paused').innerText(), /until \w{3} 6:30 am\./);
  assert.strictEqual((await o.R.call('GET', '/pause')).body.until, new Date(ymd + 'T11:30:00.000Z').toISOString());
  await o.R.call('POST', '/resume');
  await page.locator('#cc-pause', { hasText: /^Pause$/ }).waitFor({ timeout: 40000 });
}, EST);

pageTest('a date with no time asks for the time and sends nothing', get, async (p) => {
  await p.open();
  const page = p.page;
  let posted = false;
  page.on('request', (r) => { if (r.method() === 'POST' && /\/pause$/.test(r.url())) posted = true; });
  await page.fill('#cc-pause-date', '2030-01-01');
  await page.click('#cc-pause');
  await page.locator('#cc-paused', { hasText: 'Pick a time as well as the day.' }).waitFor();
  assert.strictEqual(posted, false);
  assert.strictEqual((await o.R.call('GET', '/pause')).body.paused, false);
}, EST);

const NEW_YORK = { context: { timezoneId: 'America/New_York', locale: 'en-US' } };
const refused = (p, until) => p.page.waitForResponse((r) => r.request().method() === 'POST' && /\/pause$/.test(r.url()) && r.status() === 400 && r.request().postDataJSON().until === until);

pageTest('a past day and time is refused by the relay, and its words show in the banner', get, async (p) => {
  await p.open();
  const page = p.page, seen = refused(p, '2020-06-01T09:00:00-04:00');
  await page.fill('#cc-pause-date', '2020-06-01');
  await page.fill('#cc-pause-until', '09:00');
  await page.click('#cc-pause');
  await seen;
  await page.locator('#cc-paused', { hasText: 'until is a time that has not come yet.' }).waitFor();
  assert.strictEqual((await o.R.call('GET', '/pause')).body.paused, false);
}, NEW_YORK);

pageTest('a day more than 8 days away is refused by the relay, and its words show in the banner', get, async (p) => {
  await p.open();
  const page = p.page, seen = refused(p, '2090-06-01T09:00:00-04:00');
  await page.fill('#cc-pause-date', '2090-06-01');
  await page.fill('#cc-pause-until', '09:00');
  await page.click('#cc-pause');
  await seen;
  await page.locator('#cc-paused', { hasText: 'until is within 8 days.' }).waitFor();
  assert.strictEqual((await o.R.call('GET', '/pause')).body.paused, false);
}, NEW_YORK);

pageTest('on the day the clocks go forward, a time that does not exist is sent as the hour after it, with the offset of that hour', get, async (p) => {
  await p.open();
  const page = p.page, sent = fromPage(p);
  await page.fill('#cc-pause-date', '2090-03-12');
  await page.fill('#cc-pause-until', '02:30');
  await page.click('#cc-pause');
  assert.strictEqual((await sent).postDataJSON().until, '2090-03-12T03:30:00-04:00');
  await page.locator('#cc-paused', { hasText: 'until is within 8 days.' }).waitFor();
}, NEW_YORK);

pageTest('on the day the clocks go back, a time before the change keeps the summer offset and one after it the winter offset', get, async (p) => {
  await p.open();
  const page = p.page;
  const sendFor = async (time) => {
    const sent = fromPage(p);
    await page.fill('#cc-pause-date', '2090-11-05');
    await page.fill('#cc-pause-until', time);
    await page.click('#cc-pause');
    return (await sent).postDataJSON().until;
  };
  assert.strictEqual(await sendFor('00:30'), '2090-11-05T00:30:00-04:00');
  assert.strictEqual(await sendFor('03:30'), '2090-11-05T03:30:00-05:00');
}, NEW_YORK);
