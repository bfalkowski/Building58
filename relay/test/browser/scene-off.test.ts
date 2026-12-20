// The page flag ?scene=off (office/view3d.js) starts the room page with no 3D scene, for a test of a panel, a
// button or a list that does not look at the world. The room is the frozen room: people, sessions, tasks and
// the Board work, no scene is built and no frame is drawn. The browser keeps nothing of it, so the same
// browser opens the full page next time. A world test (camera, look, elevator, floor layout) stays on the
// full page: on this one each call that needs the scene throws "needs the 3D scene", so a world test that
// moves here by mistake fails with that message and not with a wrong number. office({ scene: false }) in
// relay/test/browser/page.ts opens the page with the flag.
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest } from './page.ts';

let flat, full;
test.before(async () => { flat = await office({ scene: false }); full = await office(); });
test.after(async () => { if (flat) await flat.stop(); if (full) await full.stop(); });

const NEEDS = /needs the 3D scene.*\?scene=off/;

pageTest('the flag page builds no scene, keeps no choice, and the panels and the people still work', () => flat, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  assert.strictEqual(await p.page.evaluate(() => window.officeView3d.mode()), 'frozen');
  assert.strictEqual(await p.page.evaluate(() => window.officeView3d.info().meshes), 0);
  assert.strictEqual(await p.page.evaluate(() => localStorage.getItem('office.view3d')), null);
  assert.strictEqual(await p.page.locator('#world-frozen').isVisible(), false);
  assert.ok((await p.page.evaluate(() => window.run.roster())).length > 0);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('on the flag page each call that needs the scene throws a message that names the flag', () => flat, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  for (const call of ['view', 'level', 'offices', 'where', 'debug']) {
    const said = await p.page.evaluate((name) => { try { window.run[name]('x'); return null; } catch (e) { return e.message; } }, call);
    assert.match(said || 'it did not throw', NEEDS, call);
  }
  const live = await p.page.evaluate(() => { try { window.officeView3d.set('live'); return null; } catch (e) { return e.message; } });
  assert.match(live || 'it did not throw', NEEDS);
  assert.strictEqual(await p.page.evaluate(() => window.officeView3d.mode()), 'frozen');
});

pageTest('the full page is unchanged: the same calls answer, and the scene is built', () => full, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  assert.ok(await p.page.evaluate(() => typeof window.run.level === 'function'));
  assert.deepStrictEqual(await p.page.evaluate(() => { try { window.run.where('x'); return 'ok'; } catch (e) { return e.message; } }), 'ok');
  assert.strictEqual(await p.page.evaluate(() => window.officeView3d.mode()), 'live');
});

pageTest('the flag is not kept: the same browser opens the full page without it', () => flat, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  await p.page.goto(p.page.url().replace('&scene=off', ''));
  await p.page.evaluate(() => window.run.ready());
  assert.strictEqual(await p.page.evaluate(() => window.officeView3d.mode()), 'live');
});
