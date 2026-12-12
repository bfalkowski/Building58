// The manager's office (office/office.js), on the room page with WebGL off: the people still walk
// without a scene. The manager starts at his desk in the glass office on the executive floor, a round
// takes him out through its door, down in the elevator to the main floor, and back up to his desk, the
// Lead can ride up and sit, and nobody else goes up or through a wall. A position a test checks is the one the
// page saw on the frame of the event waited for: at speed 8 he walks on while a later call crosses to the page.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import assert from 'node:assert';
import test from 'node:test';
const { office, pageTest, until, watch } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;
const BACK_WALL = -5;  // the main floor's back wall: nobody on that floor goes past it
const OFFICE = { x0: -1, x1: 5, z0: -5, z1: -0.4 };  // the glass office, on the executive floor
const inside = (d) => d.floor === 'exec' && d.pos[0] > OFFICE.x0 && d.pos[0] < OFFICE.x1 && d.pos[1] > OFFICE.z0 && d.pos[1] < OFFICE.z1;
const LIFT_X = -3.55;  // the elevator doors, on both floors
const snap = async (p, fn, arg?) => (await p.page.waitForFunction(fn, arg)).jsonValue();

pageTest('the manager works in his office, goes out through its door and down in the elevator on a round, and comes back up to his desk', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  const boss = () => p.page.evaluate(() => window.run.debug('manager'));
  const start = await boss();
  assert.strictEqual(start.spot, 'boss-desk');
  assert.ok(start.seated, 'he sits at his desk');
  assert.ok(inside(start), 'his desk is in the glass office on the executive floor: ' + JSON.stringify(start));
  assert.strictEqual((await p.page.evaluate(() => window.run.state())).managerHere, false, 'at his desk, he is not out on the floor');
  assert.strictEqual(start.door, 0, 'the door is shut while he sits');

  await p.page.evaluate(() => { window.run.do({ action: 'speed', value: 8 }); window.run.do({ action: 'manager' }); });
  // The door opens for him on his way out, before he reaches it.
  await until(p, (o) => { const d = window.run.debug('manager'); return d.door > 1 && d.floor === 'exec' && d.pos[1] < o; }, OFFICE.z1);
  // He comes out through the door, in the middle of the opening, onto the executive floor.
  const out = await snap(p, (o) => { const d = window.run.debug('manager'); return d.floor === 'exec' && d.pos[1] > o && d; }, OFFICE.z1);
  assert.ok(Math.abs(out.pos[0] - 2.04) < 1, 'he came out by the door, not through a glass wall: ' + out.pos);
  // He goes to the elevator, and rides down to the main floor.
  const down = await snap(p, () => { const d = window.run.debug('manager'); return d.floor === 'main' && d; });
  assert.ok(Math.abs(down.pos[0] - LIFT_X) < 1 && down.pos[1] > BACK_WALL, 'he steps out of the elevator onto the loft floor: ' + down.pos);
  assert.strictEqual((await p.page.evaluate(() => window.run.state())).managerHere, true);
  // He rides up again, and goes back to his desk and sits.
  await until(p, () => !window.run.state().managerHere);
  await until(p, () => { const d = window.run.debug('manager'); return d.seated && d.spot === 'boss-desk' && d.floor === 'exec'; });
  assert.ok(inside(await boss()), 'he sits at his desk in his office');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('the Lead can ride up to the manager\'s office and sit, and nobody else goes up or through a wall', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  await p.page.evaluate(() => window.run.do({ action: 'speed', value: 8 }));
  const r = await p.page.evaluate(() => window.run.do({ action: 'leadVisit' }));
  assert.deepStrictEqual(r, { ok: true });
  await until(p, () => { const d = window.run.debug('lead'); return d.seated && /^boss-guest-/.test(d.spot); });
  assert.ok(inside(await p.page.evaluate(() => window.run.debug('lead'))), 'the guest chair is in the office, on the executive floor');

  // Everyone comes in, then everyone else walks somewhere, and none of them goes past the back wall or up to the executive floor. The
  // board has two spots, so first fill both, as wandering people often do: then the rest go to their desks.
  await p.page.evaluate(() => window.run.cast());
  const others = await p.page.evaluate(() => window.run.roster().filter((w) => w.id !== 'lead').map((w) => w.id));
  const go = (who, what) => p.page.evaluate(([w, d]) => window.run.do({ action: 'idle', who: w, do: d }), [who, what]);
  const held = () => p.page.evaluate((ids) => ids.filter((id) => /^board-/.test((window.run.debug(id) || {}).spot || '')).length, others);
  const atBoard = [];
  for (const id of others) { if ((await held()) >= 2) break; if ((await go(id, 'board')).ok) atBoard.push(id); }
  await until(p, (ids) => ids.filter((id) => /^board-/.test((window.run.debug(id) || {}).spot || '')).length >= 2, others);
  const sent = [...atBoard];
  for (const id of others.filter((x) => !atBoard.includes(x))) {
    const r = (await go(id, 'board')).ok ? { ok: true } : await go(id, 'desk');
    if (r.ok) sent.push(id);
  }
  assert.strictEqual(sent.length, others.length, 'everyone is sent somewhere, to the board or to their desk');
  const seen = await watch(p, ([ids, wall, sentIds]) => {
    const ds = ids.map((id) => window.run.debug(id)).filter(Boolean);
    const bad = ds.filter((d) => d.floor !== 'main' || d.pos[1] <= wall).map((d) => d.floor + ' ' + d.pos[1]);
    if (bad.length) return { bad: 'nobody but the manager and the Lead is up in the office, or behind the back wall: ' + bad };
    const got = (window as any).arrived || ((window as any).arrived = new Set());
    for (const id of sentIds) { const d = window.run.debug(id); if (d && d.step && d.step.t === 'act') got.add(id); }
    return { done: sentIds.every((id) => got.has(id)) };
  }, [others, BACK_WALL, sent], 90000);
  assert.strictEqual(seen.bad, undefined, seen.bad);
  assert.deepStrictEqual(p.errors, []);
});
