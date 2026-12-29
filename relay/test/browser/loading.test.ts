// The Board on the room page says Loading until its first data arrives, and says so in #board-status when the
// first Board cannot be built (1390). The test holds back the Board's events by wrapping window.dispatchEvent
// before the page's scripts run, and leaves the page's own GET /tickets unanswered, then lets one event go, so
// nothing waits on a guessed time.
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest } = await import('./page.ts');

let o;
test.before(async () => { o = await office({ scene: false }); });
test.after(() => o && o.stop());
const get = () => o;
const HOLD = () => {
  const held = [], real = window.dispatchEvent.bind(window);
  window.dispatchEvent = (ev) => { if (ev.type === 'office:tickets') { held.push(ev); return true; } return real(ev); };
  (window as any).__release = (detail) => { held.length = 0; real(new CustomEvent('office:tickets', { detail })); };
};
const hold = (p) => Promise.all([p.page.addInitScript(HOLD), p.page.route(/\/channels\/t\/tickets(\?.*)?$/, () => {})]);
async function unfold(p) {
  const b = p.page.locator('#board > header h2 .fold');
  if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click();
}

pageTest('the Board shows Loading, with an empty Board, until its first data arrives', get, async (p) => {
  await hold(p);
  await p.open(); await unfold(p);
  const loading = p.page.locator('#board .loading');
  await loading.waitFor();
  assert.strictEqual((await loading.innerText()).trim(), 'Loading');
  assert.strictEqual(await loading.locator('.spinner').count(), 1);
  assert.strictEqual(await p.page.locator('#board-cols > section').count(), 0, 'the Board has drawn nothing yet');
  await p.page.evaluate(() => (window as any).__release({ ok: true, tickets: [], people: [] }));
  await p.page.locator('#board .loading').waitFor({ state: 'detached' });
  await p.page.locator('#board-cols > section').first().waitFor();
});

pageTest('a first Board that failed shows the relay\'s words in the status, and the next Board clears them', get, async (p) => {
  await hold(p);
  await p.open(); await unfold(p);
  await p.page.locator('#board .loading').waitFor();
  const words = 'The relay could not read the tickets: Bad credentials. It tries again each second. If this stays, check the relay\'s log.';
  await p.page.evaluate((message) => (window as any).__release({ ok: false, error: 'snapshot_failed', message }), words);
  const status = p.page.locator('#board-status');
  await status.waitFor({ state: 'visible' });
  assert.strictEqual(await status.innerText(), words);
  assert.strictEqual(await p.page.locator('#board .loading').count(), 0, 'Loading is gone, the failure is shown');
  await p.page.evaluate(() => (window as any).__release({ ok: true, tickets: [], people: [] }));
  await status.waitFor({ state: 'hidden' });
  await p.page.locator('#board-cols > section').first().waitFor();
});
