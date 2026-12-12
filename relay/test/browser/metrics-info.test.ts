// The info icons of the Metrics page in a real browser (office/metrics-info.js, office/metrics.js). Every card,
// dial and tile on the page, in Plain and in the Lobby, carries a data-info-id. Each key either has a text and so
// an icon, or is on PENDING below, the named list of cards still to be written (part 2 of ticket 1276). A new
// card, dial or tile with no text and not on the list fails here, and a card on the list that gains a text
// fails too, so the list only gets shorter. The icon opens a panel with the four parts, and Escape, a second click
// and a click outside close it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest } = require('./page.ts');

const PENDING = [
  'card:improving', 'card:moves', 'card:wakes', 'card:traces', 'card:dora', 'card:findings', 'card:refused', 'card:leftovers',
  'card:desks', 'card:cpu', 'card:delay', 'card:memory', 'card:lead', 'card:pm',
  'card:health-memory', 'card:health-events', 'card:health-processes', 'card:health-uptime', 'card:health-restarts',
  'card:tokens-day', 'card:tokens-roles', 'card:tokens-writes', 'card:tokens-role-day', 'card:tokens-biggest', 'card:tokens-none', 'card:dial-guide', 'notice:stall', 'notice:waits'
];
const SELECTOR = '.card, .dial, .board-tile, .notice, .tile';
const HEADINGS = ['What it measures', 'How it is counted', 'A good value', 'When it is bad'];

let bare;
test.before(async () => { bare = await office(); });
test.after(async () => { if (bare) await bare.stop(); });

const open = async (p, look) => {
  await p.page.addInitScript((l) => window.localStorage.setItem('office.metricsLook', l), look);
  await p.page.goto('http://127.0.0.1:' + bare.R.port + '/office/metrics.html?channel=t&key=test-key');
  await p.page.waitForSelector('body[data-drawn="7d"]');
};
const survey = (p) => p.page.evaluate((selector) => {
  const out = { missing: [], keys: {} };
  for (const e of document.querySelectorAll(selector)) {
    if (e.classList.contains('tile') && e.closest('.card')) continue;
    const key = e.getAttribute('data-info-id');
    if (!key) { out.missing.push(e.className + ' ' + (e.id || (e.querySelector('h2, h3, .k') || {}).textContent || '')); continue; }
    const b = e.querySelector(':scope > .info-btn, :scope > header .info-btn');
    out.keys[key] = b ? b.getAttribute('aria-label') : null;
  }
  return out;
}, SELECTOR);

pageTest('every card, dial and tile has an info text or is on the pending list, in both looks', () => bare, async (p) => {
  const seen = {};
  for (const look of ['plain', 'lobby']) {
    await open(p, look);
    const got = await survey(p);
    assert.deepStrictEqual(got.missing, [], look + ': each card, dial and tile names its info id');
    assert.ok(Object.keys(got.keys).length >= 20, look + ' shows its cards');
    Object.assign(seen, got.keys);
    if (look === 'lobby') for (const k of ['merges', 'deploys', 'review', 'failure', 'desks', 'lead', 'restore', 'nohelp']) assert.ok(got.keys['dial:' + k], 'dial ' + k + ' has an icon');
  }
  const texts = await p.page.evaluate(() => Object.keys(window.MetricsInfo.INFO));
  for (const [key, label] of Object.entries(seen)) {
    if (PENDING.includes(key)) assert.strictEqual(label, null, key + ' is pending, so it has no icon yet, and no text: take it off the list');
    else assert.ok(label && texts.includes(key), key + ' has no info text: write it in office/metrics-info.js');
  }
  for (const key of PENDING) assert.ok(Object.hasOwn(seen, key), key + ' is on the pending list but not on the page');
  for (const key of texts) assert.ok(!PENDING.includes(key), key + ' has a text and is still on the pending list');
});

pageTest('the icon opens the panel with the four parts, and Escape, a second click or a click outside closes it', () => bare, async (p) => {
  await open(p, 'plain');
  const btn = p.page.locator('#tiles .tile', { hasText: 'PRs with no self-review' }).locator('.info-btn');
  assert.strictEqual(await btn.count(), 1);
  assert.match(await btn.getAttribute('aria-label'), /PRs with no self-review/);
  assert.strictEqual(await btn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(await p.page.locator('#info-panel').count(), 0, 'no panel before a click');
  await btn.focus();
  await p.page.keyboard.press('Enter');
  const panel = p.page.locator('#info-panel');
  assert.ok(await panel.isVisible(), 'Enter opens it');
  assert.strictEqual(await panel.getAttribute('role'), 'dialog');
  assert.strictEqual(await btn.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(await btn.getAttribute('aria-describedby'), 'info-panel');
  assert.deepStrictEqual(await panel.locator('h4').allTextContents(), HEADINGS);
  assert.match(await panel.innerText(), /gh pr create/);
  const box = await panel.boundingBox(), size = p.page.viewportSize();
  assert.ok(box.x >= 0 && box.x + box.width <= size.width, 'the panel is on the screen');
  await p.page.keyboard.press('Escape');
  assert.ok(await panel.isHidden(), 'Escape closes it');
  assert.strictEqual(await btn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(await btn.getAttribute('aria-describedby'), null);
  assert.ok(await btn.evaluate((e) => e === document.activeElement), 'focus goes back to the icon');
  await btn.click();
  assert.ok(await panel.isVisible(), 'a click opens it');
  await btn.click();
  assert.ok(await panel.isHidden(), 'a second click closes it');
  await btn.click();
  await p.page.locator('h1').click();
  assert.ok(await panel.isHidden(), 'a click outside closes it');
  await btn.click();
  await panel.locator('p').first().click();
  assert.ok(await panel.isVisible(), 'a click inside keeps it open');
  const other = p.page.locator('#chart-merged .info-btn');
  await other.click();
  assert.strictEqual(await btn.getAttribute('aria-expanded'), 'false', 'opening another closes the first');
  assert.match(await panel.innerText(), /Merged per day/);
  await p.page.click('[data-range="1d"]');
  await p.page.waitForSelector('body[data-drawn="1d"]');
  assert.ok(await panel.isHidden(), 'a redraw closes it');
});
