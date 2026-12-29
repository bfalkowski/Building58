// Every panel but the Board says Loading until its first data arrives, and says in plain words, with what to do,
// when the first read fails (1497, after the Board in 1390). One test walks the list: Tasks, Chat, Needs you, the
// Workers list and Games on the room page, the Activity feed, and the Metrics page. For each, the test holds the
// panel's first GET, checks the spinner and the word, lets the answer through and checks the data replaced it,
// then makes the first answer a failure and checks the message, and that a later good answer clears it. Nothing
// waits on a guessed time: a held request is let go by the test.
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest } = await import('./page.ts');

let o, full;
test.before(async () => { o = await office({ scene: false }); full = await office(); });
test.after(async () => { if (o) await o.stop(); if (full) await full.stop(); });
const get = () => o;

type Mode = 'hold' | 'fail' | 'pass';
async function gate(p, pattern) {
  let mode: Mode = 'hold';
  const held = [];
  await p.page.route(pattern, (route) => {
    if (route.request().method() !== 'GET' || mode === 'pass') return route.continue();
    if (mode === 'fail') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'boom', message: 'The relay broke while it read.' }) });
    held.push(route);
  });
  return {
    pass() { mode = 'pass'; for (const r of held.splice(0)) r.continue().catch(() => {}); },
    fail() { mode = 'fail'; for (const r of held.splice(0)) r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'boom', message: 'The relay broke while it read.' }) }).catch(() => {}); }
  };
}

const PANELS = [
  { name: 'Tasks', section: '#tasks', url: /\/channels\/t\/tasks$/, said: 'Tasks could not be read', data: '#task-rows li' },
  { name: 'Chat', section: '#chat', url: /\/channels\/t\/chat$/, said: 'Chat could not be read', data: '#chat-posts li' },
  { name: 'Needs you', section: '#needs-you', url: /\/channels\/t\/needs-you$/, said: 'Needs you could not be read', data: '#needs-you-empty:not([hidden])' },
  { name: 'Workers', section: '#workers', url: /\/channels\/t\/floor$/, said: 'The workers could not be read', data: '#cards .desk' },
  { name: 'Games', section: '#games', url: /\/channels\/t\/games$/, said: 'Games could not be read', data: '#games:not([hidden]) #game-form' }
];

for (const panel of PANELS) {
  pageTest(panel.name + ' shows Loading until its first data arrives', get, async (p) => {
    assert.strictEqual((await o.R.call('POST', '/settings', { values: { games: true } })).status, 200);
    const g = await gate(p, panel.url);
    await p.open();
    const loading = p.page.locator(panel.section + ' .loading');
    await loading.waitFor({ state: 'attached' });
    assert.strictEqual((await loading.innerText()).trim(), 'Loading');
    assert.strictEqual(await loading.locator('.spinner').count(), 1);
    assert.strictEqual(await p.page.locator(panel.section + ' .loading-failed').count(), 0, 'no failure while it loads');
    g.pass();
    await loading.waitFor({ state: 'detached' });
    await p.page.locator(panel.data).first().waitFor({ state: 'attached' });
  });

  pageTest(panel.name + ' says so, with what to do, when its first read fails, and a good read clears it', get, async (p) => {
    assert.strictEqual((await o.R.call('POST', '/settings', { values: { games: true } })).status, 200);
    const g = await gate(p, panel.url);
    await p.open();
    await p.page.locator(panel.section + ' .loading').waitFor({ state: 'attached' });
    g.fail();
    const failed = p.page.locator(panel.section + ' .loading-failed');
    await failed.waitFor({ state: 'attached' });
    const words = await failed.innerText();
    assert.ok(words.startsWith(panel.said + ': The relay broke while it read.'), words);
    assert.ok(/Start the relay with bun run office/.test(words), 'it says what to do: ' + words);
    assert.strictEqual(await p.page.locator(panel.section + ' .loading').count(), 0, 'Loading is gone, the failure is shown');
    g.pass();
    await failed.waitFor({ state: 'detached' });
    await p.page.locator(panel.data).first().waitFor({ state: 'attached' });
  });
}

pageTest('Activity shows its first line, and not Loading, once the room is open (the full page: the first line comes from the scene)', () => full, async (p) => {
  await p.open();
  await p.page.locator('#feed li').first().waitFor({ state: 'attached' });
  assert.strictEqual(await p.page.locator('#activity .loading').count(), 0);
  assert.strictEqual(await p.page.locator('#activity .loading-failed').count(), 0);
});

pageTest('Activity says so when the room did not start', get, async (p) => {
  await p.page.route(/\/office\/office\.js$/, (route) => route.abort());
  await p.page.goto(o.address);
  const failed = p.page.locator('#activity .loading-failed');
  await failed.waitFor({ state: 'attached' });
  assert.ok(/did not start/.test(await failed.innerText()) && /Reload the page/.test(await failed.innerText()));
  assert.strictEqual(await p.page.locator('#activity .loading').count(), 0);
});

const metricsAddress = () => o.address.replace('/office/?', '/office/metrics.html?');

pageTest('Metrics shows Loading until its first data arrives', get, async (p) => {
  const g = await gate(p, /\/channels\/t\/metrics\?range=/);
  await p.page.goto(metricsAddress());
  const loading = p.page.locator('.loading');
  await loading.waitFor({ state: 'attached' });
  assert.strictEqual((await loading.innerText()).trim(), 'Loading');
  assert.strictEqual(await loading.locator('.spinner').count(), 1);
  g.pass();
  await loading.waitFor({ state: 'detached' });
  await p.page.waitForFunction(() => !!document.body.dataset.drawn);
});

pageTest('Metrics says so, with what to do, when its first read fails', get, async (p) => {
  const g = await gate(p, /\/channels\/t\/metrics\?range=/);
  await p.page.goto(metricsAddress());
  await p.page.locator('.loading').waitFor({ state: 'attached' });
  g.fail();
  const status = p.page.locator('#status');
  await status.waitFor({ state: 'visible' });
  assert.strictEqual(await status.innerText(), 'The relay broke while it read. Press a range button to try again, and if this stays, check the relay\'s log.');
  assert.strictEqual(await p.page.locator('.loading').count(), 0, 'Loading is gone, the failure is shown');
});
