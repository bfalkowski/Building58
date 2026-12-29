// The Lessons tab in Settings (office/lessons.js): the switch is on by default, open and retired lessons list,
// each button changes the stored lesson, markup in a lesson shows as text, and with the switch off the buttons
// show the 409 lessons_off answer and write nothing.
import assert from 'node:assert';
import test from 'node:test';
import { office, pageTest } from './page.ts';

let o;
test.before(async () => { o = await office({ scene: false }); });
test.after(() => o && o.stop());
const get = () => o;
const stored = async (id) => (await o.R.call('GET', '/lessons')).body.lessons.find((l) => l.id === id);

pageTest('the list shows open and retired lessons, and each button changes the stored lesson', get, async (p) => {
  const R = o.R;
  assert.strictEqual((await R.call('GET', '/lessons')).body.on, true, 'Use lessons is on by default');
  const mk = async (b) => (await R.call('POST', '/lessons', b)).body.lesson.id;
  const a = await mk({ text: 'Keep the header block current.', tier: 'finding', repo: 'acme/app', roles: ['dev'], check: '77' });
  const b = await mk({ text: 'Never <img src=x onerror=window.pwned=1> a key.', tier: 'finding' });
  const c = await mk({ text: 'Old mistake.' });
  const d = await mk({ text: 'Retire me.' });
  await R.call('PATCH', '/lessons/' + c, { retire: 'check merged in ticket 5' });
  await p.open();
  const page = p.page;
  await page.click('#cc-settings');
  await page.locator('#settings[open]').waitFor();
  await page.click('#set-tab-lessons');
  const row = (id) => page.locator('#lessons-list [data-lesson="' + id + '"]');
  await row(a).waitFor();
  assert.match(await row(a).innerText(), /finding · acme\/app · dev · seen 1 time · check: ticket 77/);
  assert.match(await row(c).innerText(), /Retired: check merged in ticket 5/);
  assert.strictEqual(await page.locator('#lessons-list [data-lesson="' + c + '"] button').count(), 0, 'a retired lesson has no buttons');
  const order = await page.locator('#lessons-list [data-lesson]').evaluateAll((e) => e.map((x) => x.dataset.lesson));
  assert.ok(order.indexOf(c) > order.indexOf(d), 'open lessons come before retired ones');
  assert.match(await row(b).innerText(), /<img src=x onerror=window.pwned=1>/);
  assert.strictEqual(await page.locator('#lessons-list img').count(), 0);
  assert.strictEqual(await page.evaluate(() => (window as any).pwned), undefined);

  await row(b).getByRole('button', { name: 'Make ' + b + ' a rule' }).click();
  await page.waitForFunction(() => /is now a rule/.test(document.getElementById('lessons-said').textContent));
  assert.strictEqual((await stored(b)).tier, 'rule');

  await row(b).getByRole('button', { name: 'Mark ' + b + ' cannot check' }).click();
  await page.locator('#lessons-list [data-lesson="' + b + '"]', { hasText: 'cannot check' }).waitFor();
  assert.strictEqual((await stored(b)).cannotCheck, true);

  await row(a).getByRole('button', { name: 'Edit ' + a }).click();
  await page.locator('input[aria-label="Text for ' + a + '"]').fill('Keep every header block current.');
  await page.locator('input[aria-label="Text for ' + a + '"]').press('Enter');
  await page.locator('#lessons-list [data-lesson="' + a + '"]', { hasText: 'every header' }).waitFor();
  assert.strictEqual((await stored(a)).text, 'Keep every header block current.');

  await row(d).getByRole('button', { name: 'Retire ' + d }).click();
  await page.locator('input[aria-label="Reason for ' + d + '"]').fill('not a mistake');
  await page.locator('input[aria-label="Reason for ' + d + '"] + button').click();
  await page.locator('#lessons-list [data-lesson="' + d + '"]', { hasText: 'Retired: not a mistake' }).waitFor();
  assert.strictEqual((await stored(d)).retired.reason, 'not a mistake');

  await page.fill('#lessons-text', 'A new person rule.');
  await page.click('#lessons-make-rule');
  await page.locator('#lessons-list', { hasText: 'A new person rule.' }).waitFor();
  const made = (await R.call('GET', '/lessons')).body.lessons.find((l) => l.text === 'A new person rule.');
  assert.deepStrictEqual([made.tier, made.source, made.repo], ['rule', 'person', 'all']);
  await page.fill('#lessons-text', 'A new finding.');
  await page.click('#lessons-make-finding');
  await page.locator('#lessons-list', { hasText: 'A new finding.' }).waitFor();
  assert.strictEqual((await R.call('GET', '/lessons')).body.lessons.find((l) => l.text === 'A new finding.').tier, 'finding');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a refused button says why, and with Use lessons off every button shows lessons_off and writes nothing', get, async (p) => {
  const R = o.R;
  const id = (await R.call('POST', '/lessons', { text: 'Stay open.', tier: 'finding' })).body.lesson.id;
  await p.open();
  const page = p.page;
  await page.click('#cc-settings');
  await page.locator('#settings[open]').waitFor();
  await page.click('#set-tab-lessons');
  const row = page.locator('#lessons-list [data-lesson="' + id + '"]');
  await row.waitFor();
  await row.getByRole('button', { name: 'Retire ' + id }).click();
  await page.locator('input[aria-label="Reason for ' + id + '"] + button').click();
  await page.locator('#lessons-said', { hasText: 'The reason is 1 to 100 characters' }).waitFor();
  assert.strictEqual((await stored(id)).retired, null, 'an empty reason retires nothing');
  assert.strictEqual((await R.call('POST', '/settings', { values: { lessons: false } })).body.ok, true);
  const before = JSON.stringify(await stored(id));
  const said = page.locator('#lessons-said');
  for (const [name, then] of [['Make ' + id + ' a rule', null], ['Mark ' + id + ' cannot check', null], ['Edit ' + id, 'text'], ['Retire ' + id, 'reason']] as const) {
    await page.evaluate(() => { document.getElementById('lessons-said').textContent = ''; });
    await row.getByRole('button', { name }).click();
    if (then === 'text') await page.locator('input[aria-label="Text for ' + id + '"]').press('Enter');
    if (then === 'reason') { await page.locator('input[aria-label="Reason for ' + id + '"]').fill('done'); await page.locator('input[aria-label="Reason for ' + id + '"] + button').click(); }
    await said.filter({ hasText: 'Use lessons is off' }).waitFor();
    assert.strictEqual(await said.getAttribute('data-state'), 'off', name);
    assert.strictEqual(JSON.stringify(await stored(id)), before, name + ' wrote nothing');
  }
  await page.fill('#lessons-text', 'Written while off.');
  await page.click('#lessons-make-finding');
  await page.locator('#lessons-said', { hasText: 'Use lessons is off' }).waitFor();
  assert.strictEqual((await R.call('GET', '/lessons')).body.lessons.some((l) => l.text === 'Written while off.'), false);
});
