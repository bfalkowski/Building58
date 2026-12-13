// The officers' offices (office/office.js) on the executive floor. Only the manager has one: the COO's and
// the security officer's glass offices were taken out on 2026-12-06 at the person's request. The manager's
// office is lit while the manager's session runs. The page learns who runs from the sessions the Floor poll
// sends in the office:floor event, so this test sends that event itself.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import assert from 'node:assert';
import test from 'node:test';
const { office, pageTest } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;
const POD_X0 = 4.7, POD_Z0 = -0.2;
const offices = (p) => p.page.evaluate(() => window.run.offices());
const floorSays = (p, roles) => p.page.evaluate((r) => window.dispatchEvent(new CustomEvent('office:floor', { detail: { sessions: r.map((role) => ({ role })) } })), roles);

pageTest('only the manager has an office on the executive floor, inside its walls', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const list = await offices(p);
  assert.deepStrictEqual(list.map((x) => x.key), ['manager']);
  const m = list[0];
  assert.strictEqual(m.floor, 'exec');
  assert.ok(m.rect.x0 >= -7 && (m.rect.x1 <= POD_X0 || m.rect.z1 <= POD_Z0) && m.rect.z0 >= -5 && m.rect.z1 <= 5, 'the manager office stays inside the floor and clear of the pods: ' + JSON.stringify(m.rect));
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the manager office is lit while the manager session runs, and dark when it ends', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => { window.run.ready(); window.run.time('evening'); });
  assert.ok((await offices(p)).every((x) => !x.lit && x.light === 0), 'with nobody running, the office is dark');
  await floorSays(p, ['COO', 'Security', 'Dev']);
  assert.ok((await offices(p)).every((x) => !x.lit && x.light === 0), 'the COO and security sessions light no office');
  await floorSays(p, ['Manager']);
  const [m] = await offices(p);
  assert.ok(m.lit && m.light > 0, 'the manager session lights the manager office: ' + JSON.stringify(m));
  await p.page.evaluate(() => window.run.time('night'));
  assert.ok((await offices(p))[0].light > 0, 'it stays lit when the time of day changes');
  await floorSays(p, []);
  assert.ok((await offices(p)).every((x) => !x.lit && x.light === 0), 'it goes dark when the manager session ends');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the light follows the roles the relay\'s Floor poll sends, with no event of the test', get, async (p) => {
  await p.page.route(/\/floor$/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, sessions: [{ role: 'Manager', terminal: 't1' }] }) }));
  await p.open();
  await p.page.waitForFunction(() => window.run.offices().some((x) => x.lit));
  assert.ok((await offices(p))[0].lit, 'the manager office is lit from the poll');
  assert.deepStrictEqual(p.errors, []);
});
