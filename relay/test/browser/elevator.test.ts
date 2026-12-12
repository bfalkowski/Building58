// The elevator (office/office.js) on the room page. Doors in the back wall of the loft have two floor
// buttons, and pressing one takes the view to that floor: the executive floor sits above the loft, and
// the Main floor tab under the scene brings back the first view. Nobody walks through the elevator's wall, and without
// WebGL there are no buttons. The no-WebGL test counts each person once they have been at their spot: a stay at the
// fridge lasts 4 seconds of room time, half a second at the speed 8 the test sets, so waiting for everyone at once to be at a spot could never come.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest, SOFTWARE, until, watch, frames } = require('./page.ts');

const LOFT_HEIGHT = 4.6;

test.describe('the elevator, with WebGL, in software', () => {
  let o;
  test.before(async () => { o = await office({ webgl: true }); });
  test.after(() => o && o.stop());

  const open = async (p) => {
    await p.page.goto(o.address);
    await p.page.locator('#room-exec').waitFor();
    await p.page.evaluate(() => window.run.tags(true));
    await p.page.click('.navpad button[data-dir="home"]');
  };
  const level = (p) => p.page.evaluate(() => window.run.level());
  const covered = async (p) => { await frames(p); return p.page.evaluate(() => window.run.level().buttons.map((b) => {
    const top = document.elementFromPoint(b.x, b.y);
    return { floor: b.floor, x: Math.round(b.x), y: Math.round(b.y), top: top ? top.tagName + '#' + top.id + '.' + top.className : null, canvas: !!top && top.id === 'world' };
  })); };

  pageTest('the floor tabs take the view up to the executive floor and back to the first view', () => o, async (p) => {
    await open(p);
    const exec = p.page.locator('#room-exec'), main = p.page.locator('#room-main');
    const angles = () => p.page.evaluate(() => window.NavPad.pads[0].angles());
    const home = await angles();
    assert.strictEqual(await main.getAttribute('aria-selected'), 'true');
    assert.strictEqual(await exec.getAttribute('aria-selected'), 'false');
    assert.strictEqual((await level(p)).floor, 'main');
    await exec.click();
    assert.strictEqual(await exec.getAttribute('aria-selected'), 'true');
    assert.strictEqual(await main.getAttribute('aria-selected'), 'false');
    const up = await level(p);
    assert.strictEqual(up.floor, 'exec');
    assert.ok(up.camera[1] > LOFT_HEIGHT && up.target[1] > LOFT_HEIGHT, 'the view is above the loft, never inside it: ' + JSON.stringify(up));
    assert.ok(up.camera[1] > up.target[1], 'it looks down at the floor, so it is never under it: ' + JSON.stringify(up));
    await main.click();
    assert.strictEqual(await main.getAttribute('aria-selected'), 'true');
    assert.strictEqual((await level(p)).floor, 'main');
    const back = await angles();
    for (const k of ['theta', 'phi', 'radius']) assert.ok(Math.abs(back[k] - home[k]) < 0.02, 'it goes back to the first view, ' + k + ': ' + JSON.stringify([home, back]));
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);

  pageTest('dragging on the executive floor stays on the floor and inside its walls', () => o, async (p) => {
    await open(p);
    await p.page.locator('#room-exec').click();
    const box = await p.page.locator('#world').boundingBox();
    await p.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.page.mouse.down();
    await p.page.mouse.move(box.x + box.width / 2 - 300, box.y + box.height / 2 + 200, { steps: 3 }); await p.page.mouse.up();
    await until(p, (ceil) => { const l = window.run.level(); return l.target[1] > ceil && l.camera[1] > l.target[1]; }, LOFT_HEIGHT);
    const dragged = await level(p);
    assert.ok(dragged.target[1] > LOFT_HEIGHT && dragged.camera[1] > dragged.target[1], 'dragging stays on the floor: ' + JSON.stringify(dragged));
    assert.ok(Math.abs(dragged.target[0]) <= 6.5 && dragged.target[2] >= -4.5 && dragged.target[2] <= 4.5, 'the view stays inside the walls: ' + JSON.stringify(dragged));
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);

  pageTest('on each floor the click lands on the wall button and not on a name tag over it', () => o, async (p) => {
    await open(p);
    const main = await covered(p);
    assert.ok(main.some((b) => b.floor === 'exec'), 'the main floor has a wall button for the executive floor: ' + JSON.stringify(main));
    await p.page.locator('#room-exec').click();
    await until(p, () => window.run.level().floor === 'exec');
    const exec = await covered(p);
    assert.ok(exec.some((b) => b.floor === 'main'), 'the executive floor has a wall button for the main floor: ' + JSON.stringify(exec));
    for (const b of [...main, ...exec]) assert.ok(b.canvas, 'the ' + b.floor + ' wall button at ' + b.x + ',' + b.y + ' is covered by ' + b.top);
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);

  const aimTagAtButton = (p) => p.page.evaluate(async () => {
    window.run.cast();
    window.run.do({ action: 'speed', value: 0 });
    const button = [-2.71, 1.3, -4.915], head = window.run.where('lead').at, anchor = [head[0], head[1] + 0.3, head[2]];
    const frames = () => new Promise<any>((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    const aim = async (rise) => {
      const through = [anchor[0], anchor[1] + rise, anchor[2]];
      const away = through.map((v, i) => v - button[i]), len = Math.hypot(...away);
      window.run.direct({ pos: through.map((v, i) => v + 10 * away[i] / len), target: button });
      await frames();
      return len;
    };
    const len = await aim(0.08);
    const [exec, main] = window.run.level().buttons;
    const wall = Math.hypot(exec.x - main.x, exec.y - main.y) / 0.2, onHead = wall * (10 + len) / 10;
    await aim(10 / onHead);
    return { anchor, onHead, wall };
  });
  const coveringNow = (p) => p.page.evaluate(() => {
    const b = window.run.level().buttons.find((x) => x.floor === 'exec');
    const tags = [...document.querySelectorAll('.tag')].filter((t) => !t.hidden).map((t) => t.getBoundingClientRect());
    const top = document.elementFromPoint(b.x, b.y);
    return { x: b.x, y: b.y, shown: tags.length, covering: tags.filter((r) => b.x >= r.left && b.x <= r.right && b.y >= r.top && b.y <= r.bottom).length, top: top && top.tagName + '.' + top.className, canvas: !!top && top.id === 'world' };
  });


  pageTest('a tag that would sit over a wall button moves off it, stays shown, and the click at the button rides the elevator', () => o, async (p) => {
    await open(p);
    await p.page.evaluate(() => window.run.ready());
    const aimed = await aimTagAtButton(p);
    await until(p, () => [...document.querySelectorAll('.tag')].some((t) => !t.hidden));
    const seen = await coveringNow(p);
    assert.ok(seen.shown > 0, 'the tags are still shown: ' + JSON.stringify([seen, aimed]));
    assert.strictEqual(seen.covering, 0, 'no tag covers the wall button: ' + JSON.stringify([seen, aimed]));
    assert.ok(seen.canvas, 'the click lands on the scene: ' + seen.top);
    await p.page.mouse.click(seen.x, seen.y);
    await until(p, () => window.run.level().floor === 'exec');
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);

  pageTest('a tag that grows after it was first drawn, as when its web font arrives, still keeps off a wall button', () => o, async (p) => {
    await open(p);
    await p.page.evaluate(() => window.run.ready());
    const aimed = await aimTagAtButton(p);
    await until(p, () => [...document.querySelectorAll('.tag')].some((t) => !t.hidden));
    await p.page.evaluate(() => { const css = document.createElement('style'); css.textContent = '.tag { font-size: 30px; }'; document.head.append(css); });
    const covered = await p.page.evaluate(async (a) => {
      const l = window.run.level(), button = [-2.71, 1.3, -4.915], found = []; let fewest = Infinity;
      for (let px = -180; px <= 120; px += 12) {
        const d = px / a.wall;
        window.run.direct({ pos: [l.camera[0] + d, l.camera[1], l.camera[2]], target: [button[0] + d, button[1], button[2]] });
        await new Promise<any>((r) => requestAnimationFrame(r));
        fewest = Math.min(fewest, [...document.querySelectorAll('.tag')].filter((t) => !t.hidden).length);
        const b = window.run.level().buttons.find((x) => x.floor === 'exec');
        const top = document.elementFromPoint(b.x, b.y);
        if (!top || top.id !== 'world') found.push({ px, x: Math.round(b.x), y: Math.round(b.y), top: top && top.tagName + '.' + top.className });
      }
      return { found, fewest };
    }, aimed);
    assert.ok(covered.fewest > 0, 'tags are shown at every step of the sweep: ' + JSON.stringify(covered));
    assert.deepStrictEqual(covered.found, [], 'the wall button is never under a tag: ' + JSON.stringify(aimed));
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);

  pageTest('a click on a wall button rides to its floor, on each floor', () => o, async (p) => {
    await open(p);
    const click = (floor) => p.page.evaluate((to) => {
      const b = window.run.level().buttons.find((x) => x.floor === to);
      const canvas = document.getElementById('world');
      const at = { clientX: b.x, clientY: b.y, bubbles: true };
      canvas.dispatchEvent(new PointerEvent('pointerdown', at));
      canvas.dispatchEvent(new MouseEvent('click', at));
      return window.run.level().floor;
    }, floor);
    assert.strictEqual(await click('exec'), 'exec', 'the wall button on the main floor rides up');
    assert.strictEqual(await p.page.locator('#room-exec').getAttribute('aria-selected'), 'true');
    assert.strictEqual(await click('main'), 'main', 'the wall button on the executive floor rides down');
    assert.strictEqual(await p.page.locator('#room-main').getAttribute('aria-selected'), 'true');
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);

  pageTest('the three room tabs agree on one view, one tab is picked at a time, and the arrow keys move between them', () => o, async (p) => {
    await p.page.goto(o.address);
    await p.page.locator('#room-exec').waitFor();
    const picked = () => p.page.evaluate(() => [...document.querySelectorAll('#room-tabs [role="tab"]')].filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.id));
    const floor = async () => (await p.page.evaluate(() => window.run.level())).floor;
    assert.deepStrictEqual(await picked(), ['room-main']);
    await p.page.click('#room-exec');
    await p.page.click('#room-office');
    assert.strictEqual(await floor(), 'exec', 'the office is on the executive floor');
    assert.deepStrictEqual(await picked(), ['room-office'], 'only the office tab is picked in the office');
    await p.page.click('#room-main');
    assert.strictEqual(await floor(), 'main', 'the Main floor tab comes down from the office');
    assert.deepStrictEqual(await picked(), ['room-main']);
    await p.page.click('#room-office');
    assert.strictEqual(await floor(), 'exec');
    await p.page.click('#room-exec');
    assert.deepStrictEqual(await picked(), ['room-exec'], 'the Executive floor tab leaves the office');
    assert.strictEqual(await floor(), 'exec');

    await p.page.click('#room-main');
    await p.page.focus('#room-main');
    await p.page.keyboard.press('ArrowRight');
    assert.deepStrictEqual(await picked(), ['room-exec']);
    assert.strictEqual(await floor(), 'exec', 'the arrow key rides up');
    assert.strictEqual(await p.page.evaluate(() => document.activeElement.id), 'room-exec', 'focus moves with the pick');
    await p.page.keyboard.press('ArrowRight');
    assert.deepStrictEqual(await picked(), ['room-office']);
    await p.page.keyboard.press('ArrowRight');
    assert.deepStrictEqual(await picked(), ['room-main'], 'it wraps round to the first tab');
    assert.strictEqual(await floor(), 'main');
    await p.page.keyboard.press('End');
    assert.deepStrictEqual(await picked(), ['room-office']);
    assert.deepStrictEqual(await p.page.evaluate(() => [...document.querySelectorAll('#room-tabs [role="tab"]')].map((t) => t.getAttribute('tabindex'))), ['-1', '-1', '0'], 'only the picked tab is in the tab order');
    assert.deepStrictEqual(p.errors, []);
  }, SOFTWARE);
});

test.describe('the elevator, without WebGL', () => {
  let o;
  test.before(async () => { o = await office(); });
  test.after(() => o && o.stop());

  pageTest('there are no room tabs without a scene, and nobody walks through the elevator wall', () => o, async (p) => {
    await p.open();
    assert.strictEqual(await p.page.locator('#room-exec').isHidden(), true);
    assert.strictEqual(await p.page.locator('#room-main').isHidden(), true);
    assert.strictEqual(await p.page.locator('#room-tabs').isHidden(), true);
    await p.page.evaluate(() => window.run.ready());
    await p.page.evaluate(() => { window.run.cast(); window.run.do({ action: 'speed', value: 8 }); });
    const doors = await p.page.evaluate(() => window.run.level().doors);
    assert.ok(doors && doors.x1 > doors.x0, 'the doors are in the back wall: ' + JSON.stringify(doors));
    const annex = await p.page.evaluate(() => window.run.level().annex);
    assert.deepStrictEqual(annex.rooms.map((r) => r.name), ['stair', 'shaft', 'phone', 'office', 'supply'], 'the strip behind the wall holds five rooms: ' + JSON.stringify(annex));
    assert.strictEqual(annex.rooms[0].x0, annex.x0);
    assert.strictEqual(annex.rooms[annex.rooms.length - 1].x1, annex.x1);
    annex.rooms.slice(1).forEach((r, i) => assert.strictEqual(r.x0, annex.rooms[i].x1, 'the rooms meet with no gap: ' + JSON.stringify(annex.rooms)));
    const shaft = annex.rooms.find((r) => r.name === 'shaft');
    assert.ok(shaft.x0 <= doors.x0 && shaft.x1 >= doors.x1 && Math.abs(annex.z1 - doors.wall) < 0.4, 'the doors open onto the shaft: ' + JSON.stringify([shaft, doors]));
    const ids = await p.page.evaluate(() => window.run.roster().filter((w) => w.id !== 'manager' && w.id !== 'lead').map((w) => w.id));
    const spots = { board: 'board-', chat: 'bar-', window: 'win-', coffee: 'espresso', fridge: 'fridge' };
    const sent = [], answers = [];
    for (const id of ids) {
      for (const what of Object.keys(spots)) {
        const r = await p.page.evaluate(([who, to]) => window.run.do({ action: 'idle', who, do: to }), [id, what]);
        if (r.ok) { sent.push([id, spots[what]]); break; }
        answers.push(id + ' ' + what + ': ' + JSON.stringify(r));
      }
    }
    assert.ok(sent.length > 0, 'someone walks along the back wall: ' + answers.join('; '));
    await p.page.evaluate(() => { (window as any).reached = {}; });
    const seen = await watch(p, ([who, d, a]) => {
      const bad = who.map(([id]) => window.run.debug(id)).filter((x) => x && x.pos[0] > d.x0 - 0.05 && x.pos[0] < d.x1 + 0.05 && x.pos[1] < d.wall + 0.05);
      if (bad.length) return { bad: 'someone is in the elevator wall: ' + JSON.stringify(bad.map((x) => x.pos)) };
      const lost = who.map(([id]) => window.run.debug(id)).filter((x) => x && x.floor !== 'exec' && x.pos[0] > a.x0 - 0.05 && x.pos[0] < a.x1 + 0.05 && x.pos[1] < d.wall + 0.05 && x.pos[1] > a.z0 - 0.3);
      if (lost.length) return { bad: 'someone is in the rooms behind the back wall: ' + JSON.stringify(lost.map((x) => x.pos)) };
      for (const [id, prefix] of who) { const x = window.run.debug(id); if (x && x.step && x.step.t === 'act' && x.spot && x.spot.startsWith(prefix)) (window as any).reached[id] = true; }
      return { done: who.every(([id]) => (window as any).reached[id]) };
    }, [sent, doors, annex], 90000);
    assert.ok(!seen.bad, seen.bad);
    assert.deepStrictEqual(p.errors, []);
  });
});
