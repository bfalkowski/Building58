// The on-screen pad (shared/nav.js) in each world, drawn in software: holding an arrow takes the
// camera around, a key does a step, + zooms in, and the house goes back to the first view. With
// no WebGL there is no scene to move, so there is no pad. Show the camera pad in Settings hides and shows it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest, SOFTWARE, frames } = require('./page.ts');

const WORLDS = { office: '/office/' };

test.describe('the pad, with WebGL, in software', () => {
  let o;
  test.before(async () => { o = await office({ webgl: true }); });
  test.after(() => o && o.stop());

  for (const [world, path] of Object.entries(WORLDS)) {
    pageTest('the pad moves the camera in the ' + world, () => o, async (p) => {
      await p.page.goto('http://127.0.0.1:' + o.R.port + path);
      await p.page.locator('.navpad button[data-dir="home"]').waitFor();
      const angles = () => p.page.evaluate(() => window.NavPad.pads[0].angles());
      assert.strictEqual(await p.page.locator('.navpad button[data-dir]').count(), 7, 'seven buttons move the view');
      // stop any opening glide, so only the pad moves the camera from here
      await p.page.click('.navpad button[data-dir="home"]');
      const home = await angles();

      const left = p.page.locator('.navpad button[data-dir="left"]');
      const box = await left.boundingBox();
      await p.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await p.page.mouse.down();
      await p.page.waitForFunction((theta) => window.NavPad.pads[0].angles().theta < theta - 0.1, home.theta);
      await p.page.mouse.up();
      const held = await angles();
      assert.ok(held.theta < home.theta - 0.05, 'holding the left arrow goes around to the left: ' + JSON.stringify([home, held]));
      await frames(p);
      assert.ok(Math.abs((await angles()).theta - held.theta) < 0.02, 'letting go stops it');

      await p.page.focus('.navpad button[data-dir="home"]');
      await p.page.keyboard.press('ArrowUp');
      const up = await angles();
      assert.ok(up.phi < held.phi - 0.01, 'the up key raises the camera: ' + JSON.stringify([held, up]));

      await p.page.click('.navpad button[data-dir="in"]');
      assert.ok((await angles()).radius < up.radius, 'a click on + zooms in');

      await p.page.click('.navpad button[data-dir="home"]');
      const back = await angles();
      for (const k of ['theta', 'phi', 'radius']) assert.ok(Math.abs(back[k] - home[k]) < 0.02, 'home goes back, ' + k + ': ' + JSON.stringify([home, back]));
      assert.deepStrictEqual(p.errors, []);
    }, SOFTWARE);
  }
});

test.describe('hiding the pad, with WebGL, in software', () => {
  let o;
  test.before(async () => { o = await office({ webgl: true }); });
  test.after(() => o && o.stop());

  pageTest('the pad hides whole, Settings shows it again with one choice, this browser keeps it, and the keys still work', () => o, async (p) => {
    const page = p.page;
    const toggle = page.locator('.navpad button[data-pad="toggle"]'), home = page.locator('.navpad button[data-dir="home"]'), box = page.locator('#set-navpad');
    const setting = async () => {
      await page.click('#cc-settings');
      await page.evaluate(() => window.settingsTabs.show('room'));
    };
    await p.open();
    await home.waitFor();
    assert.strictEqual(await toggle.getAttribute('aria-label'), 'Hide the pad');
    await setting();
    assert.strictEqual(await box.isChecked(), true, 'the pad is on by default');
    await page.click('#settings-close');
    await toggle.click();
    assert.strictEqual(await page.locator('.navpad').isVisible(), false, 'the whole pad goes');
    assert.strictEqual(await page.locator('#stage button:visible').filter({ hasNotText: /./ }).count(), 0, 'no small button is left over the scene');

    const theta = () => page.evaluate(() => window.NavPad.pads[0].angles().theta);
    const before = await theta();
    await page.focus('#world');
    await page.keyboard.press('ArrowLeft');
    assert.ok(await theta() < before - 0.05, 'with the pad hidden, the arrow keys still turn the scene');

    await setting();
    assert.strictEqual(await box.isChecked(), false, 'Settings and the pad share the choice');
    await page.click('#settings-close');
    await page.reload();
    await page.evaluate(() => window.run.ready());
    assert.strictEqual(await page.locator('.navpad').isVisible(), false, 'after a reload the pad is still hidden');
    await setting();
    await box.check();
    await page.click('#settings-close');
    assert.strictEqual(await home.isVisible(), true, 'the setting shows the pad at once');
    await page.reload();
    await home.waitFor();
    assert.strictEqual(await toggle.getAttribute('aria-label'), 'Hide the pad', 'and that is kept too');
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);
});

test.describe('the pad, with no WebGL', () => {
  let o;
  test.before(async () => { o = await office({ webgl: false }); });
  test.after(() => o && o.stop());

  pageTest('a world with no scene shows no pad', () => o, async (p) => {
    await p.page.goto('http://127.0.0.1:' + o.R.port + '/office/');
    await p.page.locator('#fallback').waitFor();
    assert.strictEqual(await p.page.locator('.navpad').count(), 0);
  });
});
