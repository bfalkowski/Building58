// The big red button in the manager's office (office/office.js, office/pause.js): where it stands, that its
// glow follows the room's pause, that the manager walks to it and presses it when he pauses, and that a click
// on it opens the Pause choice and never pauses by itself. WebGL off: the people and the button's state run
// without a scene. The glow and the Pause choice do not look at the world, so they run on the page with no
// scene (?scene=off); the walks and the button's place stay on the full page. The click on the drawn button is checked by hand (see the pull request).
import assert from 'node:assert';
import test from 'node:test';
import { office, pageTest, until, watch } from './page.ts';

let o, flat;
test.before(async () => { o = await office(); flat = await office({ scene: false }); });
test.after(async () => { if (o) await o.stop(); if (flat) await flat.stop(); });
const get = () => o;
const BODY = 0.24;
const meets = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2];
const grow = (r, m) => [r[0] - m, r[1] + m, r[2] - m, r[3] + m];
const paused = (detail) => (window as any).dispatchEvent(new CustomEvent('room:pause', { detail }));

pageTest('the button stands inside the office, clear of the desk, the door and the spots people use', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const b = await p.page.evaluate(() => window.run.button());
  const inOffice = b.rect[0] > b.office.x0 && b.rect[1] < b.office.x1 && b.rect[2] > b.office.z0 && b.rect[3] < b.office.z1;
  assert.ok(inOffice, 'inside the glass office: ' + JSON.stringify(b.rect));
  assert.strictEqual(b.floor, 'exec');
  assert.ok(b.at[0] > b.rect[0] && b.at[0] < b.rect[1] && b.at[1] > b.rect[2] && b.at[1] < b.rect[3]);
  assert.strictEqual(meets(b.rect, grow(b.desk, BODY)), false, 'a person can walk round the desk');
  const door = [b.door.x - b.door.width / 2 - 0.3, b.door.x + b.door.width / 2 + 0.3, b.door.z - 1.6, b.door.z + 0.1];
  assert.strictEqual(meets(grow(b.rect, BODY), door), false, 'the way through the door is open');
  assert.strictEqual(meets(grow(b.rect, BODY), [b.stand[0] - 0.01, b.stand[0] + 0.01, b.stand[1] - 0.01, b.stand[1] + 0.01]), false, 'he stands in front of it, not in it');
  assert.strictEqual(meets(b.rect, [b.stand[0], b.stand[0], b.stand[1], b.stand[1]]), false);

  await p.page.evaluate(() => { window.run.do({ action: 'speed', value: 8 }); window.run.do({ action: 'manager' }); });
  const seen = await watch(p, ([r]) => {
    const d = window.run.debug('manager');
    if (d.floor === 'exec' && d.pos[0] > r[0] && d.pos[0] < r[1] && d.pos[1] > r[2] && d.pos[1] < r[3]) return { bad: 'the manager walked through the button at ' + d.pos };
    return { done: !window.run.state().managerHere && d.seated };
  }, [b.rect], 90000);
  assert.strictEqual(seen.bad, undefined, seen.bad);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('its glow follows the room\'s pause, whoever paused it, and the hover says who and why', () => flat, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const now = () => p.page.evaluate(() => window.run.button());
  assert.strictEqual((await now()).lit, false, 'dull while the room runs');
  await p.page.click('#cc-pause');
  await until(p, () => window.run.button().lit);
  const on = await now();
  assert.strictEqual(on.why, 'person');
  assert.strictEqual(on.pressing, false, 'the person pausing sends nobody to the button');
  assert.match(on.tip, /^Paused by the person at /);
  await p.page.click('#cc-pause');
  await until(p, () => !window.run.button().lit);
  assert.strictEqual((await now()).tip, '');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('when the manager pauses, he walks to the button, presses it, and the glow starts after the cap springs back', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  await p.page.evaluate(() => window.run.do({ action: 'speed', value: 8 }));
  await p.page.evaluate(paused, { paused: true, why: 'person', text: 'Paused by the person at 9:00 am, until they resume.' });
  assert.strictEqual((await p.page.evaluate(() => window.run.button())).lit, true);
  await p.page.evaluate(paused, { paused: false });
  assert.strictEqual((await p.page.evaluate(() => window.run.button())).lit, false);

  await p.page.evaluate(paused, { paused: true, why: 'manager', text: 'Paused by the manager at 9:05 am: main is red. It stays paused until the person resumes.' });
  const start = await p.page.evaluate(() => window.run.button());
  assert.strictEqual(start.paused, true);
  assert.strictEqual(start.lit, false, 'not lit until he has pressed it');
  assert.strictEqual(start.pressing, true);
  const seen = await watch(p, () => {
    const w = window as any, s = w.__press || (w.__press = { atButton: false, maxDepth: 0, litEarly: false });
    const b = window.run.button(), d = window.run.debug('manager');
    if (d.spot === 'boss-button' && d.step && d.step.t === 'act') s.atButton = true;
    s.maxDepth = Math.max(s.maxDepth, b.depth);
    if (b.lit && (b.depth > 0 || (s.maxDepth === 0))) s.litEarly = true;
    return b.lit ? { done: true, ...s } : null;
  }, null, 90000);
  assert.strictEqual(seen.atButton, true, 'he stood at the button');
  assert.ok(seen.maxDepth > 0.5, 'the cap sank: ' + seen.maxDepth);
  assert.strictEqual(seen.litEarly, false, 'it lit only after the cap was back up');
  assert.strictEqual((await p.page.evaluate(() => window.run.button())).depth, 0);
  await until(p, () => { const d = window.run.debug('manager'); return d.seated && d.spot === 'boss-desk'; });
  await p.page.evaluate(paused, { paused: false });
  assert.strictEqual((await p.page.evaluate(() => window.run.button())).lit, false);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a click on the button opens the Pause choice and pauses nothing until the person chooses', () => flat, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  await p.page.evaluate(() => window.dispatchEvent(new CustomEvent('office:pause-choice')));
  const dialog = p.page.locator('#pause-choice');
  await dialog.waitFor();
  assert.strictEqual(await p.page.locator('#pc-pause').isVisible(), true);
  assert.strictEqual(await p.page.locator('#pc-now').isVisible(), true);
  assert.strictEqual(await p.page.locator('#pc-until').isVisible(), true);
  assert.strictEqual(await p.page.locator('#pc-resume').isVisible(), false);
  assert.strictEqual((await flat.R.call('GET', '/pause')).body.paused, false, 'opening the choice pauses nothing');
  assert.strictEqual((await p.page.evaluate(() => window.run.button())).lit, false);
  await p.page.click('#pc-pause');
  await until(p, () => window.run.button().lit);
  assert.strictEqual((await flat.R.call('GET', '/pause')).body.paused, true);
  assert.strictEqual(await dialog.isVisible(), false, 'the choice closes once the room is paused');
  await p.page.evaluate(() => window.dispatchEvent(new CustomEvent('office:pause-choice')));
  await dialog.waitFor();
  assert.strictEqual(await p.page.locator('#pc-pause').isVisible(), false, 'no Pause while paused');
  assert.strictEqual(await p.page.locator('#pc-resume').isVisible(), true);
  await p.page.click('#pc-resume');
  await until(p, () => !window.run.button().lit);
  assert.strictEqual((await flat.R.call('GET', '/pause')).body.paused, false);
  assert.deepStrictEqual(p.errors, []);
});
