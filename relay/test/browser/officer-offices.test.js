// The officers' glass offices (office/office.js) on the executive floor: one for the manager, the COO and
// the security officer, each lit while that officer's session runs. The page learns who runs from the
// sessions the Floor poll sends in the office:floor event, so this test sends that event itself. The
// offices stay inside the floor's walls and apart from each other, the manager's office and the pods.
'use strict';
const assert = require('node:assert');
const test = require('node:test');
const { office, pageTest } = require('./page.js');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;
const POD_X0 = 4.7, POD_Z0 = -0.2;
const offices = (p) => p.page.evaluate(() => window.run.offices());
const floorSays = (p, roles) => p.page.evaluate((r) => window.dispatchEvent(new CustomEvent('office:floor', { detail: { sessions: r.map((role) => ({ role })) } })), roles);
const byKey = (list) => Object.fromEntries(list.map((x) => [x.key, x]));

pageTest('each officer has an office on the executive floor, inside its walls and apart from the others', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const list = await offices(p);
  assert.deepStrictEqual(list.map((x) => x.key), ['manager', 'coo', 'security']);
  for (const x of list) {
    assert.strictEqual(x.floor, 'exec');
    assert.ok(x.rect.x0 >= -7 && (x.rect.x1 <= POD_X0 || x.rect.z1 <= POD_Z0) && x.rect.z0 >= -5 && x.rect.z1 <= 5, x.key + ' stays inside the floor and clear of the pods: ' + JSON.stringify(x.rect));
  }
  for (const a of list) for (const b of list) if (a.key < b.key) assert.ok(a.rect.x1 <= b.rect.x0 || b.rect.x1 <= a.rect.x0 || a.rect.z1 <= b.rect.z0 || b.rect.z1 <= a.rect.z0, a.key + ' and ' + b.key + ' do not overlap');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('an office is lit while its officer\'s session runs, and dark when it ends', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => { window.run.ready(); window.run.time('evening'); });
  assert.ok((await offices(p)).every((x) => !x.lit && x.light === 0), 'with nobody running, every office is dark');
  await floorSays(p, ['COO', 'Dev']);
  let now = byKey(await offices(p));
  assert.ok(now.coo.lit && now.coo.light > 0, 'the COO report in progress lights the COO office: ' + JSON.stringify(now.coo));
  assert.ok(!now.security.lit && now.security.light === 0 && !now.manager.lit && now.manager.light === 0, 'the others stay dark');
  await floorSays(p, ['Manager', 'Security']);
  now = byKey(await offices(p));
  assert.ok(now.manager.lit && now.manager.light > 0 && now.security.lit && now.security.light > 0, 'the manager and security offices light up');
  assert.ok(!now.coo.lit && now.coo.light === 0, 'the COO office goes dark when the report ends');
  await p.page.evaluate(() => window.run.time('night'));
  assert.ok(byKey(await offices(p)).security.light > 0, 'it stays lit when the time of day changes');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the lights follow the roles the relay\'s Floor poll sends, with no event of the test', get, async (p) => {
  await p.page.route(/\/floor$/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, sessions: [{ role: 'Security', terminal: 't1' }] }) }));
  await p.open();
  await p.page.waitForFunction(() => window.run.offices().some((x) => x.lit));
  const now = byKey(await offices(p));
  assert.ok(now.security.lit && !now.coo.lit && !now.manager.lit, 'only the office of the role the poll named is lit: ' + JSON.stringify(now));
  assert.deepStrictEqual(p.errors, []);
});
